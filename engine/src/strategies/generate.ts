// Phases 11 to 16: strategies. A strategy is a preset on a listed pool: the range the rules place now, the backtest of
// the same rules on the pool's own history (the last 7 and 30 days, and 90 and 180 where the history reaches), a
// score, a rank and a plain reason. They are rebuilt when a pool's data changes (a new hour of swaps closes, or the
// pool is newly listed), never on a fixed timer, and every version is kept forever: the table refuses deletes and
// updates, and a new version is only written when what it says has changed.
import { createHash } from "node:crypto";
import { PRESETS, USER_PRESETS, backtest, nextRange, tickToPrice, type BacktestResult, type HistoryHour, type Preset } from "ripa-sdk";
import type { DB } from "../db.js";
import type { PoolRow } from "../pools/census.js";
import type { PoolView } from "../pools/views.js";
import { reasonFor } from "./reason.js";

export const WINDOWS = [7, 30, 90, 180] as const;
/** The backtests use a $10,000 deposit for the vault's share of the liquidity. */
export const DEPOSIT_USD = 10_000;
/** A strategy needs this much of its pool's history, in hours, to be shown: the twelve hours the rules need to
 *  measure how wild the price is, and six hours of test after them. A pool the engine has just started reading gets
 *  its strategies within minutes, each saying how long a window its numbers cover; the window grows as more history
 *  is read, and the ranking gives a short window little weight (see score). */
export const MIN_HOURS = 18;
const WARMUP_HOURS = 12;

export interface StrategyBody {
  id: string;
  pool: string;
  presetId: number;
  kind: string;
  name: string;
  pair: string;
  base: string;
  quote: string;
  version: number;
  /** last complete hour of data it was built from */
  dataHour: number;
  range: { lower: number; upper: number; side: number; half: number; vol: number; lowerPrice: string; upperPrice: string; price: string };
  backtests: Partial<Record<(typeof WINDOWS)[number], Omit<BacktestResult, "points">>>;
  /** the longest backtest's daily points, for the chart */
  points: BacktestResult["points"];
  score: number;
  reason: string;
  createdAt: number;
}

/** Score: the result against holding a year at the pace of the longest window, weighted by how much history backs it
 *  (full weight from 30 days) and by how deep the pool is (full weight from $250,000 within 2% of the price: a thin
 *  pool's fees would not hold up under real deposits), plus a little for time in range. Higher is better. */
export const FULL_DEPTH_USD = 250_000;
export function score(bt: Omit<BacktestResult, "points">, depthUsd = FULL_DEPTH_USD): number {
  const weight = Math.min(1, bt.days / 30) * Math.min(1, Math.max(0, depthUsd) / FULL_DEPTH_USD);
  return Math.round(bt.netAprBps * weight + 300 * bt.inRange);
}

const fmtPrice = (x: number) => (!isFinite(x) || x <= 0 ? "0" : x >= 1000 ? x.toFixed(0) : x >= 1 ? x.toFixed(2) : x.toPrecision(4));

export function hoursOf(db: DB, pool: string, since: number): HistoryHour[] {
  const rows = db.prepare("SELECT hour, open_tick, close_tick, high_tick, low_tick, fee0, fee1, liq_sum, swaps FROM pool_hours WHERE pool = ? AND hour >= ? ORDER BY hour").all(pool, Math.floor(since / 3600)) as {
    hour: number; open_tick: number; close_tick: number; high_tick: number; low_tick: number; fee0: string; fee1: string; liq_sum: string; swaps: number;
  }[];
  return rows.map((r) => ({ t: r.hour * 3600, openTick: r.open_tick, closeTick: r.close_tick, highTick: r.high_tick, lowTick: r.low_tick, fee0: Number(r.fee0), fee1: Number(r.fee1), liquidity: Number(BigInt(r.liq_sum) / BigInt(Math.max(1, r.swaps))) }));
}

/** The presets that make sense for a pool: the stable one only for two tokens priced alike. */
export function presetsFor(view: PoolView, usdPrice: (token: string) => number | null): Preset[] {
  const a = usdPrice(view.token0.address);
  const b = usdPrice(view.token1.address);
  const alike = a !== null && b !== null && a > 0 && Math.abs(a / b - 1) < 0.02;
  return USER_PRESETS.filter((p) => (p.kind === "stable" ? alike : true));
}

export function buildStrategy(pool: PoolRow, view: PoolView, preset: Preset, hours: HistoryHour[], now: number, priceUsd1: number): StrategyBody | null {
  if (!hours.length || (hours[hours.length - 1]!.t - hours[0]!.t) / 3600 + 1 < MIN_HOURS) return null;
  const dec0 = view.token0.decimals;
  const dec1 = view.token1.decimals;
  // a $10,000 deposit in token1 raw units
  const deposit1 = priceUsd1 > 0 ? (DEPOSIT_USD / priceUsd1) * 10 ** dec1 : 10 ** dec1 * DEPOSIT_USD;
  const depositIn0 = !view.baseIs0; // one-sided: the quote token is deposited
  const backtests: StrategyBody["backtests"] = {};
  let longest: BacktestResult | null = null;
  const end = hours[hours.length - 1]!.t;
  for (const d of WINDOWS) {
    const slice = hours.filter((h) => h.t > end - (d * 24 + 12) * 3600);
    // a window is reported only when the history reaches most of it
    if (slice.length < Math.min(d * 24 * 0.8, d * 24) + 12 && d !== 7) continue;
    const bt = backtest({ hours: slice, presetId: preset.id, tickSpacing: pool.tick_spacing, feePips: pool.fee & 0x7fffff, dec0, dec1, deposit1, depositIn0, warmup: WARMUP_HOURS, minHours: d === 7 ? MIN_HOURS - WARMUP_HOURS : 24 });
    if (!bt) continue;
    const { points, ...rest } = bt;
    backtests[d] = rest;
    if (!longest || bt.days > longest.days) longest = bt;
    void points;
  }
  if (!longest) return null;
  const r = nextRange(hours, preset.id, pool.tick_spacing, depositIn0 ? 1 : 0, depositIn0 ? 0 : 1);
  const px = (tick: number) => {
    const x = tickToPrice(tick, dec0, dec1);
    return view.baseIs0 ? x : 1 / x;
  };
  const lo = px(r.lower);
  const hi = px(r.upper);
  const last = hours[hours.length - 1]!;
  const body: StrategyBody = {
    id: `${pool.id}:${preset.id}`,
    pool: pool.id,
    presetId: preset.id,
    kind: preset.kind,
    name: preset.name,
    pair: view.pair,
    base: view.base.symbol,
    quote: view.quote.symbol,
    version: 0,
    dataHour: Math.floor(last.t / 3600),
    range: { lower: r.lower, upper: r.upper, side: r.side, half: r.half, vol: r.vol, lowerPrice: fmtPrice(Math.min(lo, hi)), upperPrice: fmtPrice(Math.max(lo, hi)), price: fmtPrice(px(last.closeTick)) },
    backtests,
    points: longest.points.map((p) => ({ ...p, price: view.baseIs0 ? p.price : 1 / p.price, lower: view.baseIs0 ? p.lower : 1 / p.upper, upper: view.baseIs0 ? p.upper : 1 / p.lower })),
    score: score(longest, Number(view.depthUsd)),
    reason: "",
    createdAt: now,
  };
  // one-sided: below the price in the pair's own terms when the range holds the quote token
  const belowPrice = r.side !== 0 && ((r.side === 2) === view.baseIs0);
  const main = backtests[30] ?? longest;
  body.reason = reasonFor({ preset, base: view.base.symbol, quote: view.quote.symbol, vol: r.vol, half: r.half, lowerPrice: body.range.lowerPrice, upperPrice: body.range.upperPrice, side: r.side, belowPrice, days: (main.to - main.from) / 86_400, inRange: main.inRange, rebalances: main.rebalances, netBps: main.netBps });
  return body;
}

/** What a version says, for deciding whether it is new: the range and the backtest numbers, not the time. */
export function materialHash(b: StrategyBody): string {
  const m = { r: b.range, b: Object.fromEntries(Object.entries(b.backtests).map(([k, v]) => [k, [v!.feesBps, v!.lossBps, v!.netBps, v!.rebalances, Math.round(v!.inRange * 1000)]])) };
  return createHash("sha256").update(JSON.stringify(m)).digest("hex").slice(0, 32);
}

export class Strategies {
  constructor(private db: DB) {}

  /** The last hour each strategy of a pool was built from. */
  builtHour(pool: string): number {
    const r = this.db.prepare("SELECT MAX(json_extract(v.body, '$.dataHour')) AS h FROM strategies s JOIN strategy_versions v ON v.id = s.id AND v.version = s.version WHERE s.pool = ?").get(pool) as { h: number | null };
    return r.h ?? -1;
  }

  /** The newest complete hour of a pool's data. */
  dataHour(pool: string, now = Date.now()): number {
    const r = this.db.prepare("SELECT MAX(hour) AS h FROM pool_hours WHERE pool = ? AND hour < ?").get(pool, Math.floor(now / 3_600_000)) as { h: number | null };
    return r.h ?? -1;
  }

  /** Writes a strategy; a new version only when what it says changed. Returns the version now current. */
  save(b: StrategyBody, live: boolean): number {
    const hash = materialHash(b);
    const cur = this.db.prepare("SELECT version FROM strategies WHERE id = ?").get(b.id) as { version: number } | undefined;
    const last = cur ? (this.db.prepare("SELECT data_hash FROM strategy_versions WHERE id = ? AND version = ?").get(b.id, cur.version) as { data_hash: string }) : null;
    let version = cur?.version ?? 0;
    if (!last || last.data_hash !== hash) {
      version += 1;
      b.version = version;
      this.db.prepare("INSERT INTO strategy_versions (id, version, created_at, data_hash, body) VALUES (?,?,?,?,?)").run(b.id, version, b.createdAt, hash, JSON.stringify(b));
    }
    this.db
      .prepare("INSERT INTO strategies (id, pool, preset, version, score, rank, live, updated_at) VALUES (?,?,?,?,?,NULL,?,?) ON CONFLICT(id) DO UPDATE SET version = excluded.version, score = excluded.score, live = excluded.live, updated_at = excluded.updated_at")
      .run(b.id, b.pool, b.presetId, version, b.score, live ? 1 : 0, b.createdAt);
    return version;
  }

  /** Ranks every live strategy by score. */
  rank(): void {
    const rows = this.db.prepare("SELECT id FROM strategies WHERE live = 1 ORDER BY score DESC").all() as { id: string }[];
    const set = this.db.prepare("UPDATE strategies SET rank = ? WHERE id = ?");
    this.db.transaction(() => {
      this.db.prepare("UPDATE strategies SET rank = NULL WHERE live = 0").run();
      rows.forEach((r, i) => set.run(i + 1, r.id));
    })();
  }

  /** Strategies of pools that are no longer listed stop being live (their records stay). */
  retire(listed: Set<string>): void {
    const rows = this.db.prepare("SELECT id, pool FROM strategies WHERE live = 1").all() as { id: string; pool: string }[];
    for (const r of rows) if (!listed.has(r.pool)) this.db.prepare("UPDATE strategies SET live = 0 WHERE id = ?").run(r.id);
  }

  current(id: string): (StrategyBody & { rank: number | null; live: boolean }) | null {
    const r = this.db.prepare("SELECT s.rank, s.live, v.body FROM strategies s JOIN strategy_versions v ON v.id = s.id AND v.version = s.version WHERE s.id = ?").get(id) as { rank: number | null; live: number; body: string } | undefined;
    if (!r) return null;
    return { ...(JSON.parse(r.body) as StrategyBody), rank: r.rank, live: r.live === 1 };
  }

  list(opts: { pool?: string; live?: boolean } = {}): (StrategyBody & { rank: number | null; live: boolean })[] {
    const rows = this.db
      .prepare(`SELECT s.rank, s.live, v.body FROM strategies s JOIN strategy_versions v ON v.id = s.id AND v.version = s.version WHERE (? IS NULL OR s.pool = ?) AND (? = 0 OR s.live = 1) ORDER BY s.rank IS NULL, s.rank, s.score DESC`)
      .all(opts.pool ?? null, opts.pool ?? null, opts.live === false ? 0 : 1) as { rank: number | null; live: number; body: string }[];
    return rows.map((r) => ({ ...(JSON.parse(r.body) as StrategyBody), rank: r.rank, live: r.live === 1 }));
  }

  versions(id: string): { version: number; createdAt: number; body: StrategyBody }[] {
    const rows = this.db.prepare("SELECT version, created_at, body FROM strategy_versions WHERE id = ? ORDER BY version DESC").all(id) as { version: number; created_at: number; body: string }[];
    return rows.map((r) => ({ version: r.version, createdAt: r.created_at, body: JSON.parse(r.body) as StrategyBody }));
  }
}

export { PRESETS };
