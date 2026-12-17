// Phase 10: the backtester. It replays a preset on a pool's real history, hour by hour, the way a vault would run it:
// the range from the rules (rules.ts), a rebalance whenever the price leaves it the way the preset reacts to, the
// swap a rebalance needs paid at the pool's fee, and fees earned in proportion to the vault's share of the liquidity
// in range during the hours the price spent inside it.
//
// It reports three numbers against simply holding the tokens deposited: the fees earned, the loss from price moves
// (the position's value against holding, before fees) and the sum of the two. They are rates, in basis points of the
// deposit; the simulation itself runs on numbers, as a model. Amounts a wallet signs are never computed here.
import { presetById, halfWidth, placeRange, outOfPlace, volatilityOfAverages, type Side, AROUND } from "./rules.js";

export interface HistoryHour {
  /** unix seconds at the start of the hour */
  t: number;
  openTick: number;
  closeTick: number;
  highTick: number;
  lowTick: number;
  /** LP fees the pool took this hour, raw units of each token */
  fee0: number;
  fee1: number;
  /** average liquidity in range (raw) */
  liquidity: number;
}

export interface BacktestInput {
  hours: HistoryHour[];
  presetId: number;
  tickSpacing: number;
  /** the pool's LP fee in pips, for the cost of a rebalance swap */
  feePips: number;
  dec0: number;
  dec1: number;
  /** value of the deposit in token1 raw units at the first price */
  deposit1: number;
  /** for one-sided presets: whether the deposit is token0 */
  depositIn0?: boolean;
  /** the hours of warm-up before the test starts (volatility needs 12) */
  warmup?: number;
  /** a range of your own instead of the preset's width: banks this many ticks below and above the price, placed again
   *  the same way whenever the price leaves it */
  fixed?: { below: number; above: number };
  /** hours of test needed after the warm-up (24 by default; practice mode starts with one) */
  minHours?: number;
  /** a point for every hour rather than every day */
  hourly?: boolean;
}

export interface BacktestPoint {
  t: number;
  /** price of token0 in token1, decimals applied */
  price: number;
  lower: number;
  upper: number;
  fees: number;
  loss: number;
  net: number;
}

export interface BacktestResult {
  presetId: number;
  from: number;
  to: number;
  days: number;
  feesBps: number;
  lossBps: number;
  netBps: number;
  inRange: number;
  rebalances: number;
  /** a year at this pace, in basis points */
  netAprBps: number;
  feeAprBps: number;
  points: BacktestPoint[];
  /** the range the rules would place at the end, in ticks */
  last: { lower: number; upper: number; side: Side; half: number; vol: number };
}

const sq = (tick: number) => Math.pow(1.0001, tick / 2);

/** Token amounts of liquidity `L` between two ticks at a tick, in raw units. */
export function amountsAt(L: number, tick: number, lower: number, upper: number): [number, number] {
  const p = sq(tick);
  const a = sq(lower);
  const b = sq(upper);
  if (p <= a) return [L * (1 / a - 1 / b), 0];
  if (p >= b) return [0, L * (b - a)];
  return [L * (1 / p - 1 / b), L * (p - a)];
}

/** Liquidity bought by raw amounts at a tick. */
export function liquidityFor(x0: number, x1: number, tick: number, lower: number, upper: number): number {
  const p = sq(tick);
  const a = sq(lower);
  const b = sq(upper);
  if (p <= a) return x0 / (1 / a - 1 / b);
  if (p >= b) return x1 / (b - a);
  return Math.min(x0 / (1 / p - 1 / b), x1 / (p - a));
}

/** Share of an hour the price spent inside [lower, upper), from its high and low. */
export function hourInRange(h: HistoryHour, lower: number, upper: number): number {
  const lo = Math.min(h.lowTick, h.highTick);
  const hi = Math.max(h.lowTick, h.highTick);
  if (hi === lo) return lo >= lower && lo < upper ? 1 : 0;
  const a = Math.max(lo, lower);
  const b = Math.min(hi, upper);
  return b > a ? (b - a) / (hi - lo) : 0;
}

/** Fills hours with no swaps from the hour before (same price, no fees). */
export function fillHours(rows: HistoryHour[]): HistoryHour[] {
  if (!rows.length) return [];
  const out: HistoryHour[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (out.length) {
      const prev = out[out.length - 1]!;
      for (let t = prev.t + 3600; t < r.t; t += 3600) out.push({ t, openTick: prev.closeTick, closeTick: prev.closeTick, highTick: prev.closeTick, lowTick: prev.closeTick, fee0: 0, fee1: 0, liquidity: prev.liquidity });
    }
    out.push(r);
  }
  return out;
}

export function backtest(input: BacktestInput): BacktestResult | null {
  const hours = fillHours(input.hours);
  const warm = input.warmup ?? 12;
  if (hours.length < warm + (input.minHours ?? 24)) return null;
  const p = presetById(input.presetId);
  const s = input.tickSpacing;
  const avg = (h: HistoryHour) => Math.round((h.openTick + h.closeTick) / 2);
  const volAt = (i: number) => volatilityOfAverages(hours.slice(Math.max(0, i - 12), i).map(avg));
  const priceOf = (tick: number) => Math.pow(1.0001, tick) * 10 ** (input.dec0 - input.dec1);

  // the deposit at the start, split the way the range wants it
  const start = hours[warm - 1]!;
  let tick = start.closeTick;
  const px0 = Math.pow(1.0001, tick);
  const V0 = input.deposit1;
  let vol = volAt(warm);
  let half = halfWidth(p, vol, s);
  const one = !input.fixed && (p.kind === "one-sided" || p.kind === "fee-funded");
  const more0 = one ? !!input.depositIn0 : true;
  const fixedRange = (center: number) => {
    const f = input.fixed!;
    const lower = Math.floor((center - Math.max(s, f.below)) / s) * s;
    let upper = Math.ceil((center + Math.max(s, f.above)) / s) * s;
    if (upper <= lower) upper = lower + s;
    return { lower, upper, side: AROUND as Side };
  };
  let r = input.fixed ? fixedRange(tick) : placeRange(p, tick, tick, s, half, more0);
  let x0: number;
  let x1: number;
  if (one) {
    x0 = more0 ? V0 / px0 : 0;
    x1 = more0 ? 0 : V0;
  } else {
    const [u0, u1] = amountsAt(1, tick, r.lower, r.upper);
    const w0 = u0 * px0;
    const f1 = w0 + u1 > 0 ? u1 / (w0 + u1) : 1;
    x1 = V0 * f1;
    x0 = (V0 - x1) / px0;
  }
  const hold0 = x0;
  const hold1 = x1;
  let L = liquidityFor(x0, x1, tick, r.lower, r.upper);
  let [i0, i1] = amountsAt(L, tick, r.lower, r.upper);
  let idle0 = Math.max(0, x0 - i0);
  let idle1 = Math.max(0, x1 - i1);
  let fees = 0;
  let inRangeSum = 0;
  let rebalances = 0;
  const points: BacktestPoint[] = [];
  const valueAt = (t: number) => {
    const [a0, a1] = amountsAt(L, t, r.lower, r.upper);
    return (a0 + idle0) * Math.pow(1.0001, t) + a1 + idle1;
  };
  let lastDay = -1;

  for (let i = warm; i < hours.length; i++) {
    const h = hours[i]!;
    const inR = L > 0 ? hourInRange(h, r.lower, r.upper) : 0;
    inRangeSum += inR;
    if (inR > 0 && h.liquidity > 0) {
      const share = L / (h.liquidity + L);
      const px = Math.pow(1.0001, h.closeTick);
      fees += (h.fee0 * px + h.fee1) * share * inR;
    }
    tick = h.closeTick;
    if (input.fixed ? tick < r.lower || tick >= r.upper : outOfPlace(p, tick, r.lower, r.upper, r.side)) {
      // rebalance at the close, around the hour's average, with the half width from the last 12 hours
      const center = avg(h);
      vol = volAt(i + 1);
      half = halfWidth(p, vol, s);
      const [a0, a1] = amountsAt(L, tick, r.lower, r.upper);
      let h0 = a0 + idle0;
      let h1 = a1 + idle1;
      const px = Math.pow(1.0001, tick);
      const m0 = p.kind === "fee-funded" ? h1 * 10 < h0 * px + h1 : h0 * px >= h1;
      r = input.fixed ? fixedRange(center) : placeRange(p, center, tick, s, half, m0);
      if (p.swaps) {
        const V = h0 * px + h1;
        const [u0, u1] = amountsAt(1, tick, r.lower, r.upper);
        const w0 = u0 * px;
        const want1 = w0 + u1 > 0 ? (V * u1) / (w0 + u1) : V;
        const moved = Math.abs(want1 - h1);
        const cost = moved * (input.feePips / 1_000_000);
        h1 = Math.max(0, want1 - (want1 > h1 ? cost : 0));
        h0 = Math.max(0, (V - want1 - (want1 > h1 ? 0 : cost)) / px);
      }
      L = liquidityFor(h0, h1, tick, r.lower, r.upper);
      [i0, i1] = amountsAt(L, tick, r.lower, r.upper);
      idle0 = Math.max(0, h0 - i0);
      idle1 = Math.max(0, h1 - i1);
      rebalances++;
    }
    const day = input.hourly ? h.t : Math.floor(h.t / 86_400);
    if (day !== lastDay || i === hours.length - 1) {
      lastDay = day;
      const hold = hold0 * Math.pow(1.0001, tick) + hold1;
      const loss = valueAt(tick) - hold;
      points.push({ t: h.t, price: priceOf(tick), lower: priceOf(r.lower), upper: priceOf(r.upper), fees: fees / V0, loss: loss / V0, net: (fees + loss) / V0 });
    }
  }
  const n = hours.length - warm;
  const days = n / 24;
  const hold = hold0 * Math.pow(1.0001, tick) + hold1;
  const loss = valueAt(tick) - hold;
  const bps = (x: number) => Math.round((x / V0) * 10_000);
  const end = hours[hours.length - 1]!;
  return {
    presetId: input.presetId,
    from: hours[warm]!.t,
    to: end.t + 3600,
    days: Math.round(days * 10) / 10,
    feesBps: bps(fees),
    lossBps: bps(loss),
    netBps: bps(fees + loss),
    inRange: n ? inRangeSum / n : 0,
    rebalances,
    netAprBps: days > 0 ? Math.round((bps(fees + loss) * 365) / days) : 0,
    feeAprBps: days > 0 ? Math.round((bps(fees) * 365) / days) : 0,
    points,
    last: { ...nextRange(hours, input.presetId, s, idle0 + amountsAt(L, tick, r.lower, r.upper)[0], idle1 + amountsAt(L, tick, r.lower, r.upper)[1]), side: r.side === AROUND ? r.side : r.side },
  };
}

/** The range the rules place now from the last hours: centered on the last hour's average, the half width from the
 *  last 12 hourly averages. */
export function nextRange(hours: HistoryHour[], presetId: number, spacing: number, held0 = 1, held1 = 1): { lower: number; upper: number; side: Side; half: number; vol: number } {
  const p = presetById(presetId);
  const filled = fillHours(hours);
  const last = filled[filled.length - 1]!;
  const avgs = filled.slice(-12).map((h) => Math.round((h.openTick + h.closeTick) / 2));
  const vol = volatilityOfAverages(avgs);
  const half = halfWidth(p, vol, spacing);
  const center = Math.round((last.openTick + last.closeTick) / 2);
  const px = Math.pow(1.0001, last.closeTick);
  const more0 = p.kind === "fee-funded" ? held1 * 10 < held0 * px + held1 : held0 * px >= held1;
  return { ...placeRange(p, center, last.closeTick, spacing, half, more0), half, vol };
}
