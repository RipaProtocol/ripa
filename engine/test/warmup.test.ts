// The first visitor's rule: on a database with nothing in it, the engine lists the pools that trade straight after
// its first read of the chain, and a pool's strategies appear once eighteen hours of its trading are read, each
// saying how long a window its numbers cover.
import { describe, expect, it } from "vitest";
import type { PublicClient } from "viem";
import { presetById, type HistoryHour } from "ripa-sdk";
import { openDb, getMeta, setMeta } from "../src/db.js";
import { loadConfig } from "../src/config.js";
import { Engine, WARM_HOURS } from "../src/engine.js";
import { Activity, DAY_BLOCKS } from "../src/pools/activity.js";
import { History } from "../src/pools/history.js";
import { BlockTimes } from "../src/chain/time.js";
import { MIN_HOURS, buildStrategy, score } from "../src/strategies/generate.js";
import { reasonFor } from "../src/strategies/reason.js";
import type { PoolRow } from "../src/pools/census.js";
import type { PoolView } from "../src/pools/views.js";

const HEAD = 5_000_000n;
// a node with no swaps on it: every log read is empty, every block has its time
const quietNode = () => {
  const calls = { logs: 0 };
  const client = {
    getBlockNumber: async () => HEAD,
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({ number: blockNumber, timestamp: BigInt(1_797_000_000 + Math.floor(Number(blockNumber - HEAD) / 10)) }),
    request: async () => (calls.logs++, []),
    multicall: async ({ contracts }: { contracts: unknown[] }) => contracts.map(() => ({ status: "failure" })),
    getBalance: async () => 0n,
  } as unknown as PublicClient;
  return { client, calls };
};

const hours = (n: number): HistoryHour[] =>
  Array.from({ length: n }, (_, i) => {
    const tick = -203_000 + Math.round(Math.sin(i / 3) * 60);
    return { t: 1_797_000_000 - (1_797_000_000 % 3600) + i * 3600, openTick: tick, closeTick: tick + 8, highTick: tick + 30, lowTick: tick - 30, fee0: 2e15, fee1: 3e6, liquidity: 4e18 };
  });
const pool: PoolRow = { id: "0xpool", version: 3, token0: "0xweth", token1: "0xusdg", fee: 500, tick_spacing: 10, hooks: "0x0000000000000000000000000000000000000000", created_block: 0 };
const token = (symbol: string, decimals: number) => ({ address: `0x${symbol}`, symbol, name: symbol, decimals });
const view = { pair: "WETH/USDG", base: token("WETH", 18), quote: token("USDG", 6), token0: token("WETH", 18), token1: token("USDG", 6), baseIs0: true, depthUsd: "300000.00" } as unknown as PoolView;

describe("a pool the engine has just started reading", () => {
  it("has no strategy under eighteen hours of history, and one from eighteen", () => {
    expect(MIN_HOURS).toBe(18);
    expect(WARM_HOURS).toBe(MIN_HOURS);
    expect(buildStrategy(pool, view, presetById(0), hours(MIN_HOURS - 1), 1, 1)).toBeNull();
    const s = buildStrategy(pool, view, presetById(0), hours(MIN_HOURS), 1, 1)!;
    expect(s).not.toBeNull();
    expect(Object.keys(s.backtests)).toEqual(["7"]);
    // twelve hours measure how wild the price is; the test itself is the six after them
    expect(s.backtests[7]!.days).toBeCloseTo(0.3, 1);
    expect(s.reason).toMatch(/Run on the last 6 hours of this pool/);
    expect(Number(s.range.lowerPrice)).toBeLessThan(Number(s.range.upperPrice));
  });
  it("counts hours across the hours a quiet pool did not trade in", () => {
    const sparse = hours(30).filter((_h, i) => i % 3 === 0 || i === 29);
    expect(sparse.length).toBeLessThan(MIN_HOURS);
    expect(buildStrategy(pool, view, presetById(1), sparse, 1, 1)).not.toBeNull();
  });
  it("covers a longer window as more history is read, and ranks a short window low", () => {
    const short = buildStrategy(pool, view, presetById(0), hours(20), 1, 1)!;
    const long = buildStrategy(pool, view, presetById(0), hours(110), 1, 1)!;
    expect(long.backtests[7]!.days).toBeGreaterThan(short.backtests[7]!.days * 5);
    const bt = long.backtests[7]!;
    expect(score({ ...bt, netAprBps: 1000, days: 0.3 }, 300_000)).toBeLessThan(score({ ...bt, netAprBps: 1000, days: 30 }, 300_000));
  });
  it("says hours for a short window and days for a long one", () => {
    const base = { preset: presetById(0), base: "NVDA", quote: "USDG", vol: 30, half: 400, lowerPrice: "120", upperPrice: "130", side: 0 as const, belowPrice: false, inRange: 0.9, rebalances: 0, netBps: 10 };
    expect(reasonFor({ ...base, days: 0.25 })).toMatch(/the last 6 hours of this pool/);
    expect(reasonFor({ ...base, days: 1.5 })).toMatch(/the last 36 hours of this pool/);
    expect(reasonFor({ ...base, days: 4.1 })).toMatch(/the last 4 days of this pool/);
  });
});

describe("starting on an empty database", () => {
  it("counts swaps on the very first turn instead of waiting for the next", async () => {
    const db = openDb(":memory:");
    const { client, calls } = quietNode();
    const a = new Activity(db, client, new BlockTimes(db, client));
    expect(a.hoursCounted()).toBe(0);
    await a.step(HEAD, 1);
    expect(calls.logs).toBeGreaterThan(0);
    expect(a.hoursCounted()).toBeGreaterThan(0.5);
    expect(a.hoursCounted()).toBeLessThan(1.5);
    setMeta(db, "activity:low", (HEAD - DAY_BLOCKS).toString());
    expect(a.hoursCounted()).toBe(24);
  });
  it("checks the pools on the first turn, and again every turn until one is listed", async () => {
    const db = openDb(":memory:");
    const { client } = quietNode();
    const engine = new Engine(db, client, loadConfig({ RIPA_DISCOVER: "0" } as NodeJS.ProcessEnv));
    await engine.tick();
    expect(engine.errors.size).toBe(0);
    const first = engine.lastCensus;
    expect(first).toBeGreaterThan(0);
    expect(getMeta(db, "census:at")).not.toBeNull();
    await new Promise((r) => setTimeout(r, 5));
    await engine.tick();
    expect(engine.lastCensus).toBeGreaterThan(first);
    const st = engine.status();
    expect(st.warmup.needHours).toBe(18);
    expect(st.warmup.hoursCounted).toBeGreaterThan(0);
  });
  it("knows which pools still have too little history for a strategy", () => {
    const db = openDb(":memory:");
    const { client } = quietNode();
    const h = new History(db, client, new BlockTimes(db, client), 4);
    const put = db.prepare("INSERT INTO swap_cursor (pool, low, high, floor) VALUES (?,?,?,?)");
    put.run("0xnew", 1_000_001, 1_000_000, 0); // just listed
    put.run("0xpart", 1_000_000 - 10 * 36_000, 1_000_000, 0); // ten hours read
    put.run("0xread", 1_000_000 - 20 * 36_000, 1_000_000, 0); // twenty hours read
    put.run("0xdone", 999_000, 1_000_000, 999_000); // all of a short history read
    expect(h.thin(18)).toBe(2);
    expect(h.thin(18, new Set(["0xpart", "0xread"]))).toBe(1);
    // none, ten, eighteen (of twenty) and eighteen (all there is): 46 hours over four pools
    expect(h.hoursRead(18, new Set(["0xnew", "0xpart", "0xread", "0xdone"]))).toBeCloseTo(11.5, 5);
  });
});
