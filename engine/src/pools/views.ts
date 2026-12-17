// What the API shows of a pool: its pair the way people read it, its price, depth, volume and fees in dollars, and
// its history hour by hour. Every dollar figure goes through the token's Chainlink price; a token without one is
// valued through the pool's own price against the side that has one.
import { NATIVE, USDG, WETH, formatFixed, knownToken, priceNumber, tickToPrice, value0In1, value1In0 } from "ripa-sdk";
import type { DB } from "../db.js";
import { tokenRow, type TokenRow } from "./tokens.js";
import { centsOf, type UsdPrice } from "./prices.js";
import type { PoolRow } from "./census.js";

export interface PoolView {
  id: string;
  version: number;
  pair: string;
  /** the token people price the pair in (USDG, then ETH or WETH, then a stock) */
  quote: TokenRow;
  base: TokenRow;
  baseIs0: boolean;
  token0: TokenRow;
  token1: TokenRow;
  fee: number;
  feeText: string;
  tickSpacing: number;
  hooks: string;
  tick: number;
  /** base priced in quote, decimal string */
  price: string;
  depthUsd: string;
  volume24hUsd: string;
  fees24hUsd: string;
  swaps24h: number;
  /** fees over the last day against the 2% depth, a year at that pace, in basis points (a rough measure of how much
   *  a dollar of liquidity near the price earns) */
  feeYieldBps: number;
  listed: boolean;
  flags: string[];
  checkedAt: number | null;
  history: { from: number | null; to: number | null; complete: boolean };
}

export interface HourView {
  t: number;
  open: number;
  close: number;
  high: number;
  low: number;
  volumeUsd: string;
  feesUsd: string;
  swaps: number;
  liquidity: string;
}

const RANK = (t: string) => (t === USDG.token ? 3 : t === WETH.token || t === NATIVE ? 2 : knownToken(t)?.kind === "stock" ? 1 : 0);

export function feeText(pips: number): string {
  if (pips & 0x800000) return "dynamic";
  return `${+(pips / 10_000).toFixed(4)}%`;
}

const dollars = (cents: bigint) => formatFixed(cents, 2);

/** Cents of raw amounts of each token, valuing a side without a dollar price through the pool's price. */
export function centsOfPair(a0: bigint, a1: bigint, t0: TokenRow, t1: TokenRow, sqrtP: bigint, p0?: UsdPrice, p1?: UsdPrice): bigint {
  if (p0 && p1) return centsOf(a0, t0.decimals, p0.usd8) + centsOf(a1, t1.decimals, p1.usd8);
  if (p0) return centsOf(a0 + value1In0(a1, sqrtP), t0.decimals, p0.usd8);
  if (p1) return centsOf(a1 + value0In1(a0, sqrtP), t1.decimals, p1.usd8);
  return 0n;
}

export class PoolViews {
  constructor(
    private db: DB,
    private prices: () => Map<string, UsdPrice>,
    private coverage: (pool: string) => { from: number | null; to: number | null; complete: boolean },
  ) {}

  view(p: PoolRow, now = Math.floor(Date.now() / 1000)): PoolView | null {
    const t0 = tokenRow(this.db, p.token0);
    const t1 = tokenRow(this.db, p.token1);
    const st = this.db.prepare("SELECT * FROM pool_state WHERE id = ?").get(p.id) as { sqrt_price: string; tick: number; liquidity: string; depth_cents: string } | undefined;
    const ck = this.db.prepare("SELECT * FROM pool_checks WHERE id = ?").get(p.id) as { listed: number; flags: string; checked_at: number } | undefined;
    if (!t0 || !t1 || !st) return null;
    const baseIs0 = RANK(p.token0) <= RANK(p.token1);
    const base = baseIs0 ? t0 : t1;
    const quote = baseIs0 ? t1 : t0;
    const sqrtP = BigInt(st.sqrt_price);
    const px = priceNumber(sqrtP, t0.decimals, t1.decimals);
    const price = baseIs0 ? px : px > 0 ? 1 / px : 0;
    const hour = Math.floor(now / 3600);
    const rows = this.db.prepare("SELECT vol0, vol1, fee0, fee1, swaps FROM pool_hours WHERE pool = ? AND hour > ? AND hour <= ?").all(p.id, hour - 24, hour) as { vol0: string; vol1: string; fee0: string; fee1: string; swaps: number }[];
    const prices = this.prices();
    const p0 = prices.get(p.token0);
    const p1 = prices.get(p.token1);
    let vol = 0n;
    let fees = 0n;
    let swaps = 0;
    for (const r of rows) {
      // volume on one side only: each swap moves both, and counting both would double it
      vol += p0 ? centsOf(BigInt(r.vol0), t0.decimals, p0.usd8) : centsOfPair(0n, BigInt(r.vol1), t0, t1, sqrtP, p0, p1);
      fees += centsOfPair(BigInt(r.fee0), BigInt(r.fee1), t0, t1, sqrtP, p0, p1);
      swaps += r.swaps;
    }
    if (!rows.length) {
      const a = this.db.prepare("SELECT SUM(swaps) AS n FROM activity WHERE pool = ? AND hour > ?").get(p.id, hour - 24) as { n: number | null };
      swaps = a.n ?? 0;
    }
    const depth = BigInt(st.depth_cents);
    return {
      id: p.id,
      version: p.version,
      pair: `${base.symbol}/${quote.symbol}`,
      quote,
      base,
      baseIs0,
      token0: t0,
      token1: t1,
      fee: p.fee,
      feeText: feeText(p.fee),
      tickSpacing: p.tick_spacing,
      hooks: p.hooks,
      tick: st.tick,
      price: price >= 1 ? price.toFixed(4) : price.toPrecision(6),
      depthUsd: dollars(depth),
      volume24hUsd: dollars(vol),
      fees24hUsd: dollars(fees),
      swaps24h: swaps,
      feeYieldBps: depth > 0n ? Number((fees * 365n * 10_000n) / depth) : 0,
      listed: ck?.listed === 1,
      flags: ck ? (JSON.parse(ck.flags) as string[]) : [],
      checkedAt: ck?.checked_at ?? null,
      history: this.coverage(p.id),
    };
  }

  /** Only the closing price of each hour from `since`, base in quote: the cheap read behind the small price lines. */
  closes(p: PoolRow, since: number): { t: number; close: number }[] {
    const t0 = tokenRow(this.db, p.token0);
    const t1 = tokenRow(this.db, p.token1);
    if (!t0 || !t1) return [];
    const baseIs0 = RANK(p.token0) <= RANK(p.token1);
    const rows = this.db.prepare("SELECT hour, close_tick FROM pool_hours WHERE pool = ? AND hour >= ? ORDER BY hour").all(p.id, Math.floor(since / 3600)) as { hour: number; close_tick: number }[];
    return rows.map((r) => {
      const x = tickToPrice(r.close_tick, t0.decimals, t1.decimals);
      return { t: r.hour * 3600, close: baseIs0 ? x : 1 / x };
    });
  }

  /** Hour rows from `since`, prices as base in quote. */
  hours(p: PoolRow, since: number): HourView[] {
    const v = this.view(p);
    if (!v) return [];
    const t0 = v.token0;
    const t1 = v.token1;
    const prices = this.prices();
    const p0 = prices.get(p.token0);
    const p1 = prices.get(p.token1);
    const rows = this.db.prepare("SELECT * FROM pool_hours WHERE pool = ? AND hour >= ? ORDER BY hour").all(p.id, Math.floor(since / 3600)) as {
      hour: number; open_tick: number; close_tick: number; high_tick: number; low_tick: number; close_sqrt: string; vol0: string; vol1: string; fee0: string; fee1: string; liq_sum: string; swaps: number;
    }[];
    const px = (tick: number) => {
      const x = tickToPrice(tick, t0.decimals, t1.decimals);
      return v.baseIs0 ? x : 1 / x;
    };
    return rows.map((r) => {
      const sqrtP = BigInt(r.close_sqrt);
      const hi = px(r.high_tick);
      const lo = px(r.low_tick);
      return {
        t: r.hour * 3600,
        open: px(r.open_tick),
        close: px(r.close_tick),
        high: Math.max(hi, lo),
        low: Math.min(hi, lo),
        volumeUsd: dollars(p0 ? centsOf(BigInt(r.vol0), t0.decimals, p0.usd8) : centsOfPair(0n, BigInt(r.vol1), t0, t1, sqrtP, p0, p1)),
        feesUsd: dollars(centsOfPair(BigInt(r.fee0), BigInt(r.fee1), t0, t1, sqrtP, p0, p1)),
        swaps: r.swaps,
        liquidity: (BigInt(r.liq_sum) / BigInt(Math.max(1, r.swaps))).toString(),
      };
    });
  }
}
