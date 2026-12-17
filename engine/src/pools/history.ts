// Phases 6 and 7: fees, volume, depth and the price path of every listed pool, hour by hour. Every swap of a listed
// pool is read (newest first back to RIPA_HISTORY_DAYS, then each new block) and folded into its hour: volume and
// fees in each token's raw units, the opening, closing, highest and lowest tick, and the liquidity in range. The order
// of a swap is its block and log index, so an hour read in two parts (backward and forward) still knows which swap
// came first and last. The last 26 hours of swaps are kept one by one for the wash check.
import { decodeAbiParameters, type PublicClient } from "viem";
import { UNISWAP } from "ripa-sdk";
import type { DB } from "../db.js";
import { getLogsSplit, rawGetLogs, type RawLog } from "../chain/client.js";
import type { BlockTimes } from "../chain/time.js";
import { TOPIC } from "./events.js";
import type { PoolRow } from "./census.js";

export const HISTORY_SPAN = 100_000n;
const KEY = 1_000_000;

export interface Swap {
  pool: string;
  block: number;
  logIndex: number;
  time: number;
  /** what went into the pool (positive) or came out (negative), per token, raw units */
  amount0: bigint;
  amount1: bigint;
  sqrtPriceX96: bigint;
  tick: number;
  liquidity: bigint;
  /** the LP fee in pips that applied */
  fee: number;
  recipient: string;
  tx: string;
}

/** A Swap log as the pool saw it. v4 reports the swapper's side, so its signs are flipped to the pool's. Pure. */
export function decodeSwap(l: RawLog, version: number, poolFee: number, time: number): Swap | null {
  if (version === 3 && l.topics[0] === TOPIC.v3Swap) {
    const [a0, a1, sqrtP, liq, tick] = decodeAbiParameters([{ type: "int256" }, { type: "int256" }, { type: "uint160" }, { type: "uint128" }, { type: "int24" }], l.data) as [bigint, bigint, bigint, bigint, number];
    return { pool: l.address.toLowerCase(), block: Number(l.blockNumber), logIndex: l.logIndex, time, amount0: a0, amount1: a1, sqrtPriceX96: sqrtP, tick: Number(tick), liquidity: liq, fee: poolFee, recipient: ("0x" + l.topics[2]!.slice(26)).toLowerCase(), tx: l.transactionHash };
  }
  if (version === 4 && l.topics[0] === TOPIC.v4Swap) {
    const [a0, a1, sqrtP, liq, tick, fee] = decodeAbiParameters([{ type: "int128" }, { type: "int128" }, { type: "uint160" }, { type: "uint128" }, { type: "int24" }, { type: "uint24" }], l.data) as [bigint, bigint, bigint, bigint, number, number];
    return { pool: l.topics[1]!.toLowerCase(), block: Number(l.blockNumber), logIndex: l.logIndex, time, amount0: -a0, amount1: -a1, sqrtPriceX96: sqrtP, tick: Number(tick), liquidity: liq, fee: Number(fee), recipient: ("0x" + l.topics[2]!.slice(26)).toLowerCase(), tx: l.transactionHash };
  }
  return null;
}

/** The LP fee a swap paid, in raw units of the token that went in. */
export function feeOf(s: Swap): { fee0: bigint; fee1: bigint } {
  const f = BigInt(s.fee);
  return { fee0: s.amount0 > 0n ? (s.amount0 * f) / 1_000_000n : 0n, fee1: s.amount1 > 0n ? (s.amount1 * f) / 1_000_000n : 0n };
}

const abs = (x: bigint) => (x < 0n ? -x : x);

/** Folds swaps into the hour table. */
export function foldSwaps(db: DB, swaps: Swap[]): void {
  const get = db.prepare("SELECT * FROM pool_hours WHERE pool = ? AND hour = ?");
  const put = db.prepare(`INSERT OR REPLACE INTO pool_hours (pool, hour, open_key, open_tick, close_key, close_tick, close_sqrt, high_tick, low_tick, vol0, vol1, fee0, fee1, liq_sum, swaps)
    VALUES (@pool, @hour, @open_key, @open_tick, @close_key, @close_tick, @close_sqrt, @high_tick, @low_tick, @vol0, @vol1, @fee0, @fee1, @liq_sum, @swaps)`);
  type H = { pool: string; hour: number; open_key: number; open_tick: number; close_key: number; close_tick: number; close_sqrt: string; high_tick: number; low_tick: number; vol0: string; vol1: string; fee0: string; fee1: string; liq_sum: string; swaps: number };
  const cache = new Map<string, H>();
  for (const s of swaps) {
    const hour = Math.floor(s.time / 3600);
    const k = `${s.pool}|${hour}`;
    let h = cache.get(k) ?? (get.get(s.pool, hour) as H | undefined);
    const key = s.block * KEY + s.logIndex;
    const { fee0, fee1 } = feeOf(s);
    if (!h) {
      h = { pool: s.pool, hour, open_key: key, open_tick: s.tick, close_key: key, close_tick: s.tick, close_sqrt: s.sqrtPriceX96.toString(), high_tick: s.tick, low_tick: s.tick, vol0: "0", vol1: "0", fee0: "0", fee1: "0", liq_sum: "0", swaps: 0 };
    }
    if (key < h.open_key) {
      h.open_key = key;
      h.open_tick = s.tick;
    }
    if (key >= h.close_key) {
      h.close_key = key;
      h.close_tick = s.tick;
      h.close_sqrt = s.sqrtPriceX96.toString();
    }
    h.high_tick = Math.max(h.high_tick, s.tick);
    h.low_tick = Math.min(h.low_tick, s.tick);
    h.vol0 = (BigInt(h.vol0) + abs(s.amount0)).toString();
    h.vol1 = (BigInt(h.vol1) + abs(s.amount1)).toString();
    h.fee0 = (BigInt(h.fee0) + fee0).toString();
    h.fee1 = (BigInt(h.fee1) + fee1).toString();
    h.liq_sum = (BigInt(h.liq_sum) + s.liquidity).toString();
    h.swaps += 1;
    cache.set(k, h);
  }
  db.transaction(() => {
    for (const h of cache.values()) put.run(h);
  })();
}

export interface CursorRow {
  pool: string;
  low: number;
  high: number;
  floor: number;
}

export class History {
  lastError: string | null = null;
  /** called with each pool's new swaps, in order, once they are stored (the live feed) */
  onSwaps: ((swaps: Swap[]) => void) | null = null;

  constructor(
    private db: DB,
    private client: PublicClient,
    private times: BlockTimes,
    private days: number,
  ) {}

  cursors(): CursorRow[] {
    return this.db.prepare("SELECT * FROM swap_cursor").all() as CursorRow[];
  }

  /** Starts reading a pool's swaps: from the head forward, and back to `days` ago. */
  track(pools: PoolRow[], head: bigint): void {
    const put = this.db.prepare("INSERT OR IGNORE INTO swap_cursor (pool, low, high, floor) VALUES (?,?,?,?)");
    const floor = Number(head) - this.days * 864_000;
    for (const p of pools) if (p.version === 3 || p.version === 4) put.run(p.id, Number(head) + 1, Number(head), Math.max(0, floor));
  }

  private async read(pools: PoolRow[], from: bigint, to: bigint): Promise<RawLog[]> {
    const out: RawLog[] = [];
    const v3 = pools.filter((p) => p.version === 3).map((p) => p.id as `0x${string}`);
    const v4 = pools.filter((p) => p.version === 4).map((p) => p.id as `0x${string}`);
    for (let i = 0; i < v3.length; i += 100) {
      const batch = v3.slice(i, i + 100);
      for (const l of await getLogsSplit((a, b) => rawGetLogs(this.client, { address: batch, fromBlock: a, toBlock: b, topics: [TOPIC.v3Swap] }), from, to)) out.push(l);
    }
    for (let i = 0; i < v4.length; i += 100) {
      const batch = v4.slice(i, i + 100);
      for (const l of await getLogsSplit((a, b) => rawGetLogs(this.client, { address: UNISWAP.poolManager, fromBlock: a, toBlock: b, topics: [TOPIC.v4Swap, batch] }), from, to)) out.push(l);
    }
    return out;
  }

  private async apply(pools: Map<string, PoolRow>, logs: RawLog[], from: bigint, to: bigint, keep: (pool: string, block: number) => boolean): Promise<Swap[]> {
    if (!logs.length) return [];
    await this.times.anchor(from, to);
    const time = this.times.mapper(from, to);
    const swaps: Swap[] = [];
    for (const l of logs) {
      const id = l.topics[0] === TOPIC.v4Swap ? l.topics[1]!.toLowerCase() : l.address.toLowerCase();
      const p = pools.get(id);
      if (!p || !keep(id, Number(l.blockNumber))) continue;
      const s = decodeSwap(l, p.version, p.fee, time(l.blockNumber));
      if (s) swaps.push(s);
    }
    swaps.sort((a, b) => a.block - b.block || a.logIndex - b.logIndex);
    foldSwaps(this.db, swaps);
    const recent = this.db.prepare("INSERT OR IGNORE INTO recent_swaps (pool, block, log_index, time, recipient, tx, zero_for_one, amount_in) VALUES (?,?,?,?,?,?,?,?)");
    const cut = Math.floor(Date.now() / 1000) - 26 * 3600;
    this.db.transaction(() => {
      for (const s of swaps) if (s.time >= cut) recent.run(s.pool, s.block, s.logIndex, s.time, s.recipient, s.tx, s.amount0 > 0n ? 1 : 0, (s.amount0 > 0n ? s.amount0 : s.amount1).toString());
    })();
    return swaps;
  }

  /** New blocks for every tracked pool, then up to `maxSpans` spans of history backward. */
  async step(head: bigint, poolRows: PoolRow[], maxSpans = 3): Promise<{ forward: number; backward: number }> {
    const pools = new Map(poolRows.map((p) => [p.id, p]));
    const cur = this.cursors().filter((c) => pools.has(c.pool));
    let forward = 0;
    let backward = 0;
    // forward: everything after the lowest high, applied to each pool past its own high
    const behind = cur.filter((c) => c.high < Number(head));
    if (behind.length) {
      const from = BigInt(Math.min(...behind.map((c) => c.high)) + 1);
      for (let a = from; a <= head; a += HISTORY_SPAN) {
        const b = a + HISTORY_SPAN - 1n > head ? head : a + HISTORY_SPAN - 1n;
        const highs = new Map(behind.map((c) => [c.pool, c.high]));
        const logs = await this.read(behind.map((c) => pools.get(c.pool)!), a, b);
        const swaps = await this.apply(pools, logs, a, b, (id, blk) => blk > (highs.get(id) ?? Infinity));
        forward += swaps.length;
        this.db.prepare(`UPDATE swap_cursor SET high = ? WHERE pool IN (${behind.map(() => "?").join(",")}) AND high < ?`).run(Number(b), ...behind.map((c) => c.pool), Number(b));
        if (swaps.length) this.onSwaps?.(swaps);
      }
    }
    // backward: the newest unfinished history first
    for (let n = 0; n < maxSpans; n++) {
      const open = this.cursors().filter((c) => pools.has(c.pool) && c.low > c.floor);
      if (!open.length) break;
      const top = Math.max(...open.map((c) => c.low));
      const group = open.filter((c) => c.low === top);
      const floor = Math.min(...group.map((c) => c.floor));
      const b = BigInt(top - 1);
      const a = b - HISTORY_SPAN + 1n < BigInt(floor) ? BigInt(floor) : b - HISTORY_SPAN + 1n;
      const logs = await this.read(group.map((c) => pools.get(c.pool)!), a, b);
      const swaps = await this.apply(pools, logs, a, b, () => true);
      backward += swaps.length;
      this.db.prepare(`UPDATE swap_cursor SET low = MAX(floor, ?) WHERE pool IN (${group.map(() => "?").join(",")})`).run(Number(a), ...group.map((c) => c.pool));
    }
    this.db.prepare("DELETE FROM recent_swaps WHERE time < ?").run(Math.floor(Date.now() / 1000) - 26 * 3600);
    return { forward, backward };
  }

  /** How many tracked pools have fewer than `hours` hours of history read and more still to read. */
  thin(hours: number, only?: Set<string>): number {
    const need = hours * 36_000;
    return this.cursors().filter((c) => (!only || only.has(c.pool)) && c.low > c.floor && c.high - c.low < need).length;
  }

  /** Hours of history read so far, averaged over the given pools and counted up to `cap` each. */
  hoursRead(cap: number, only: Set<string>): number {
    const cur = this.cursors().filter((c) => only.has(c.pool));
    if (!cur.length) return 0;
    return cur.reduce((s, c) => s + (c.low <= c.floor ? cap : Math.min(cap, Math.max(0, c.high - c.low) / 36_000)), 0) / cur.length;
  }

  /** How much of each pool's history is read, as time. */
  coverage(pool: string): { from: number | null; to: number | null; complete: boolean } {
    const c = this.db.prepare("SELECT * FROM swap_cursor WHERE pool = ?").get(pool) as CursorRow | undefined;
    if (!c) return { from: null, to: null, complete: false };
    return { from: this.times.timeOf(c.low), to: this.times.timeOf(c.high), complete: c.low <= c.floor };
  }

  /** Wash check over the last day: round trips through the pool inside one transaction, or volume far beyond the
   *  depth (more than 200 times the 2% depth in a day). Returns the reason, or null. */
  wash(pool: string, depthCents: bigint, volumeCents24h: bigint): string | null {
    const since = Math.floor(Date.now() / 1000) - 86_400;
    const rows = this.db.prepare("SELECT tx, zero_for_one FROM recent_swaps WHERE pool = ? AND time >= ?").all(pool, since) as { tx: string; zero_for_one: number }[];
    if (rows.length >= 50) {
      const dirs = new Map<string, Set<number>>();
      for (const r of rows) (dirs.get(r.tx) ?? dirs.set(r.tx, new Set()).get(r.tx)!).add(r.zero_for_one);
      let both = 0;
      for (const r of rows) if (dirs.get(r.tx)!.size === 2) both++;
      if (both * 2 > rows.length) return "wash volume: most swaps undo themselves in the same transaction";
    }
    if (depthCents > 0n && volumeCents24h > depthCents * 200n) return "wash volume: a day's volume is over 200 times the depth";
    return null;
  }
}
