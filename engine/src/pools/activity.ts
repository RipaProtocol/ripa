// Which pools trade. Every Swap event on the chain (Uniswap v2, v3 and the v4 pool manager) is counted per pool and
// hour: first the last day at start, newest first, then every new block as it comes. A request that names no address
// may span at most 30,000 blocks, and is halved whenever it would return more than 10,000 logs.
import type { PublicClient } from "viem";
import { UNISWAP } from "ripa-sdk";
import type { DB } from "../db.js";
import { getMeta, setMeta } from "../db.js";
import { getLogsSplit, rawGetLogs, type RawLog } from "../chain/client.js";
import type { BlockTimes } from "../chain/time.js";
import { TOPIC } from "./events.js";

export const OPEN_SPAN = 29_000n;
export const DAY_BLOCKS = 864_000n;

/** The pool a swap log belongs to and its Uniswap version, or null for a log that is not a Uniswap swap. v3 and v2
 *  swaps come from the pool itself (whose factory is checked later, before the pool is listed); v4 swaps only count
 *  when the pool manager emitted them. */
export function swapPool(l: Pick<RawLog, "address" | "topics">): { pool: string; version: number } | null {
  const t0 = l.topics[0];
  if (t0 === TOPIC.v3Swap) return { pool: l.address.toLowerCase(), version: 3 };
  if (t0 === TOPIC.v2Swap) return { pool: l.address.toLowerCase(), version: 2 };
  if (t0 === TOPIC.v4Swap && l.address.toLowerCase() === UNISWAP.poolManager) return { pool: l.topics[1]!.toLowerCase(), version: 4 };
  return null;
}

export class Activity {
  constructor(
    private db: DB,
    private client: PublicClient,
    private times: BlockTimes,
  ) {}

  private async read(from: bigint, to: bigint): Promise<RawLog[]> {
    return getLogsSplit((a, b) => rawGetLogs(this.client, { fromBlock: a, toBlock: b, topics: [[TOPIC.v3Swap, TOPIC.v4Swap, TOPIC.v2Swap]] }), from, to);
  }

  /** Counts the swaps of [from, to]. */
  async ingest(from: bigint, to: bigint): Promise<number> {
    if (to < from) return 0;
    const logs: RawLog[] = [];
    for (let a = from; a <= to; a += OPEN_SPAN) {
      const b = a + OPEN_SPAN - 1n > to ? to : a + OPEN_SPAN - 1n;
      for (const l of await this.read(a, b)) logs.push(l);
    }
    await this.times.anchor(from, to);
    const time = this.times.mapper(from, to);
    const counts = new Map<string, { version: number; hour: number; n: number }>();
    for (const l of logs) {
      const p = swapPool(l);
      if (!p) continue;
      const hour = Math.floor(time(l.blockNumber) / 3600);
      const k = `${p.pool}|${hour}`;
      const c = counts.get(k);
      if (c) c.n++;
      else counts.set(k, { version: p.version, hour, n: 1 });
    }
    const up = this.db.prepare("INSERT INTO activity (pool, version, hour, swaps) VALUES (?,?,?,?) ON CONFLICT(pool, hour) DO UPDATE SET swaps = swaps + excluded.swaps");
    this.db.transaction(() => {
      for (const [k, c] of counts) up.run(k.split("|")[0]!, c.version, c.hour, c.n);
    })();
    return logs.length;
  }

  /** First the last day, newest first (resumable), then forward from the head. */
  async step(head: bigint, maxSpans = 8): Promise<{ backfilled: boolean }> {
    const hi = getMeta(this.db, "activity:high");
    if (hi === null) {
      // start: everything from here on is read forward; the day before is read backward
      setMeta(this.db, "activity:high", head.toString());
      setMeta(this.db, "activity:low", (head + 1n).toString());
      setMeta(this.db, "activity:floor", (head - DAY_BLOCKS).toString());
    }
    let high = BigInt(getMeta(this.db, "activity:high")!);
    if (head > high) {
      await this.ingest(high + 1n, head);
      high = head;
      setMeta(this.db, "activity:high", high.toString());
    }
    let low = BigInt(getMeta(this.db, "activity:low")!);
    const floor = BigInt(getMeta(this.db, "activity:floor")!);
    for (let n = 0; n < maxSpans && low > floor; n++) {
      const a = low - OPEN_SPAN < floor ? floor : low - OPEN_SPAN;
      await this.ingest(a, low - 1n);
      low = a;
      setMeta(this.db, "activity:low", low.toString());
    }
    // old hours are dropped: a week is all the listing looks at
    this.db.prepare("DELETE FROM activity WHERE hour < ?").run(Math.floor(Date.now() / 3_600_000) - 24 * 8);
    return { backfilled: low <= floor };
  }

  /** How many hours of the chain's swaps have been counted so far (24 once the day before the start is read). */
  hoursCounted(): number {
    const high = Number(getMeta(this.db, "activity:high") || 0);
    const low = Number(getMeta(this.db, "activity:low") || high);
    return Math.max(0, Math.min(24, (high - low) / (Number(DAY_BLOCKS) / 24)));
  }

  /** Pools with at least `min` swaps in the last `hours` hours, busiest first. */
  active(min: number, hours = 24, now = Date.now()): { pool: string; version: number; swaps: number }[] {
    const since = Math.floor(now / 3_600_000) - hours;
    return this.db
      .prepare("SELECT pool, MAX(version) AS version, SUM(swaps) AS swaps FROM activity WHERE hour >= ? GROUP BY pool HAVING swaps >= ? ORDER BY swaps DESC")
      .all(since, min) as { pool: string; version: number; swaps: number }[];
  }
}
