// Phase 4: every Uniswap pool on Robinhood Chain that can be measured in dollars. Each factory's creation events are
// read from its first block to the head (v2 PairCreated, v3 PoolCreated, v4 Initialize from the PoolManager), in the
// widest span the node allows with an address filter, halved whenever the node refuses. A cursor per factory makes
// the sweep resumable, and once it has caught up every poll reads the new blocks only.
//
// The chain has millions of pools, almost all of them empty pairs of two unknown tokens. Only a pool with one side
// whose dollar price is known (USDG, ETH, WETH or a Robinhood stock token) can have its volume and depth measured, so
// the creation events are filtered by those tokens on the node itself: a pool of two unknown tokens is never read.
import { decodeAbiParameters, type PublicClient } from "viem";
import { KNOWN_TOKENS, NATIVE, UNISWAP } from "ripa-sdk";
import type { DB } from "../db.js";
import { getMeta, setMeta } from "../db.js";
import { getLogsSplit, rawGetLogs, type RawLog } from "../chain/client.js";
import { TOPIC } from "./events.js";

/** The node takes at most this many blocks per request that names an address. */
export const MAX_SPAN = 9_000_000n;

export interface Source {
  key: "v2" | "v3" | "v4";
  address: `0x${string}`;
  topic: `0x${string}`;
}

export const SOURCES: Source[] = [
  { key: "v3", address: UNISWAP.v3Factory, topic: TOPIC.v3PoolCreated },
  { key: "v4", address: UNISWAP.poolManager, topic: TOPIC.v4Initialize },
  { key: "v2", address: UNISWAP.v2Factory, topic: TOPIC.v2PairCreated },
];

/** The tokens a listed pool must hold on one side, as topics. */
export const QUOTE_TOPICS: `0x${string}`[] = [...KNOWN_TOKENS.map((t) => t.token), NATIVE].map((a) => `0x${a.slice(2).padStart(64, "0")}` as `0x${string}`);

const addr = (topic: string) => ("0x" + topic.slice(26)).toLowerCase();

/** A creation event as a pool row, or null for a log that is not one. Pure, for tests. */
export function poolFromLog(key: Source["key"], log: Pick<RawLog, "topics" | "data" | "blockNumber">): { id: string; version: number; token0: string; token1: string; fee: number; tickSpacing: number; hooks: string; block: number } | null {
  const t = log.topics;
  if (key === "v3" && t[0] === TOPIC.v3PoolCreated && t.length === 4) {
    const [tickSpacing, pool] = decodeAbiParameters([{ type: "int24" }, { type: "address" }], log.data);
    return { id: (pool as string).toLowerCase(), version: 3, token0: addr(t[1]!), token1: addr(t[2]!), fee: Number(BigInt(t[3]!)), tickSpacing: Number(tickSpacing), hooks: "0x0000000000000000000000000000000000000000", block: Number(log.blockNumber) };
  }
  if (key === "v4" && t[0] === TOPIC.v4Initialize && t.length === 4) {
    const [fee, tickSpacing, hooks] = decodeAbiParameters([{ type: "uint24" }, { type: "int24" }, { type: "address" }, { type: "uint160" }, { type: "int24" }], log.data);
    return { id: t[1]!.toLowerCase(), version: 4, token0: addr(t[2]!), token1: addr(t[3]!), fee: Number(fee), tickSpacing: Number(tickSpacing), hooks: (hooks as string).toLowerCase(), block: Number(log.blockNumber) };
  }
  if (key === "v2" && t[0] === TOPIC.v2PairCreated && t.length === 3) {
    const [pair] = decodeAbiParameters([{ type: "address" }, { type: "uint256" }], log.data);
    return { id: (pair as string).toLowerCase(), version: 2, token0: addr(t[1]!), token1: addr(t[2]!), fee: 3000, tickSpacing: 0, hooks: "0x0000000000000000000000000000000000000000", block: Number(log.blockNumber) };
  }
  return null;
}

export class Discovery {
  lastError: string | null = null;
  constructor(
    private db: DB,
    private client: PublicClient,
    private from: bigint = 0n,
    private sources: Source[] = SOURCES,
  ) {}

  cursor(key: string): bigint | null {
    const v = getMeta(this.db, `discover:${key}`);
    return v === null ? null : BigInt(v);
  }

  /** How far each factory has been read, and how many pools it has. */
  /** The block every factory's events are read up to (the least of them), or null before the first read. */
  readTo(): number | null {
    let least: number | null = null;
    for (const s of this.sources) {
      const c = this.cursor(s.key);
      if (c === null) return null;
      least = least === null ? Number(c) : Math.min(least, Number(c));
    }
    return least;
  }

  progress(head: bigint) {
    return this.sources.map((s) => {
      const c = this.cursor(s.key);
      const n = (this.db.prepare("SELECT COUNT(*) AS n FROM pools WHERE version = ?").get(Number(s.key.slice(1))) as { n: number }).n;
      return { source: s.key, readTo: c === null ? null : Number(c), behind: c === null ? null : Number(head - c), pools: n };
    });
  }

  /** Reads up to `maxSpans` spans per factory. Returns the number of new pools. */
  async step(head: bigint, maxSpans = 4): Promise<number> {
    const insert = this.db.prepare("INSERT OR IGNORE INTO pools (id, version, token0, token1, fee, tick_spacing, hooks, created_block) VALUES (?,?,?,?,?,?,?,?)");
    let added = 0;
    for (const s of this.sources) {
      let from = (this.cursor(s.key) ?? this.from - 1n) + 1n;
      for (let n = 0; n < maxSpans && from <= head; n++) {
        const to = from + MAX_SPAN - 1n > head ? head : from + MAX_SPAN - 1n;
        // one side known: token0 in the list, or token1 in the list (v4: the currencies are topics 2 and 3)
        const sides = s.key === "v4" ? [[s.topic, null, QUOTE_TOPICS], [s.topic, null, null, QUOTE_TOPICS]] : [[s.topic, QUOTE_TOPICS], [s.topic, null, QUOTE_TOPICS]];
        const logs: RawLog[] = [];
        for (const topics of sides) for (const l of await getLogsSplit((a, b) => rawGetLogs(this.client, { address: s.address, fromBlock: a, toBlock: b, topics }), from, to)) logs.push(l);
        const rows = logs.map((l) => poolFromLog(s.key, l)).filter((r): r is NonNullable<typeof r> => !!r);
        this.db.transaction(() => {
          for (const r of rows) added += insert.run(r.id, r.version, r.token0, r.token1, r.fee, r.tickSpacing, r.hooks, r.block).changes;
          setMeta(this.db, `discover:${s.key}`, to.toString());
        })();
        from = to + 1n;
      }
    }
    return added;
  }

  caughtUp(head: bigint, slack = 2_000n): boolean {
    return this.sources.every((s) => (this.cursor(s.key) ?? -1n) >= head - slack);
  }
}
