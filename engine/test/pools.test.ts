import { describe, expect, it } from "vitest";
import { encodeAbiParameters, pad } from "viem";
import { getSqrtPriceAtTick, lookalikeOf, USDG, WETH } from "ripa-sdk";
import { openDb } from "../src/db.js";
import { poolFromLog, QUOTE_TOPICS } from "../src/pools/discover.js";
import { swapPool } from "../src/pools/activity.js";
import { TOPIC } from "../src/pools/events.js";
import { decodeSwap, feeOf, foldSwaps, History, type Swap } from "../src/pools/history.js";
import { depthCents, priceGapBps } from "../src/pools/census.js";
import { interpolate } from "../src/chain/time.js";
import type { RawLog } from "../src/chain/client.js";

const A = "0x1111111111111111111111111111111111111111";
const B = "0x2222222222222222222222222222222222222222";
const PM = "0x8366a39cc670b4001a1121b8f6a443a643e40951";

describe("discovery", () => {
  it("reads a v3 PoolCreated event", () => {
    const log = { topics: [TOPIC.v3PoolCreated, pad(A), pad(B), pad("0x01f4")], data: encodeAbiParameters([{ type: "int24" }, { type: "address" }], [10, "0x3333333333333333333333333333333333333333"]), blockNumber: 5n } as unknown as RawLog;
    expect(poolFromLog("v3", log)).toEqual({ id: "0x3333333333333333333333333333333333333333", version: 3, token0: A, token1: B, fee: 500, tickSpacing: 10, hooks: "0x0000000000000000000000000000000000000000", block: 5 });
  });
  it("reads a v4 Initialize event with its hook", () => {
    const id = "0x" + "ab".repeat(32);
    const log = { topics: [TOPIC.v4Initialize, id, pad("0x0000000000000000000000000000000000000000"), pad(B)], data: encodeAbiParameters([{ type: "uint24" }, { type: "int24" }, { type: "address" }, { type: "uint160" }, { type: "int24" }], [0, 200, "0xe5e702641ea86f4ae6cc3cdaed2b886f976be044", 1n << 96n, 0]), blockNumber: 9n } as unknown as RawLog;
    const r = poolFromLog("v4", log)!;
    expect(r.version).toBe(4);
    expect(r.tickSpacing).toBe(200);
    expect(r.hooks).toBe("0xe5e702641ea86f4ae6cc3cdaed2b886f976be044");
    expect(r.token0).toBe("0x0000000000000000000000000000000000000000");
  });
  it("filters creation events by the tokens with a dollar price, ETH included", () => {
    expect(QUOTE_TOPICS).toContain(pad(USDG.token));
    expect(QUOTE_TOPICS).toContain(pad("0x0000000000000000000000000000000000000000"));
  });
  it("ignores a log of another shape", () => {
    expect(poolFromLog("v3", { topics: [TOPIC.v3Swap], data: "0x", blockNumber: 1n } as unknown as RawLog)).toBeNull();
  });
});

describe("activity", () => {
  it("counts v4 swaps only when the pool manager emitted them", () => {
    const id = "0x" + "cd".repeat(32);
    expect(swapPool({ address: PM, topics: [TOPIC.v4Swap, id] } as never)).toEqual({ pool: id, version: 4 });
    expect(swapPool({ address: A, topics: [TOPIC.v4Swap, id] } as never)).toBeNull();
    expect(swapPool({ address: A, topics: [TOPIC.v3Swap] } as never)).toEqual({ pool: A, version: 3 });
  });
});

describe("fake pool filter", () => {
  it("catches lookalike tokens and leaves the real ones alone", () => {
    expect(lookalikeOf({ token: USDG.token, symbol: "USDG", name: "Global Dollar" })).toBeNull();
    expect(lookalikeOf({ token: A, symbol: "USDG", name: "Global Dollar" })?.imitates).toBe("USDG");
    expect(lookalikeOf({ token: A, symbol: "USDG2", name: "x" })?.imitates).toBe("USDG");
    expect(lookalikeOf({ token: A, symbol: "NVDΑ", name: "x" })?.imitates).toBe("NVDA"); // Greek alpha
    expect(lookalikeOf({ token: A, symbol: "WETH", name: "Wrapped Ether" })?.imitates).toBe("WETH");
    expect(lookalikeOf({ token: A, symbol: "PEPE", name: "Pepe" })).toBeNull();
  });
  it("measures depth within 2% of the price in dollars", () => {
    // a pool of a $1 token and a $1 token at tick 0 with liquidity 1e12: about 2 x 1% x 1e12 units
    const r = { sqrtPriceX96: getSqrtPriceAtTick(0), tick: 0, liquidity: 10n ** 12n };
    const usd = { usd8: 100_000_000n, updatedAt: 0 };
    const cents = depthCents(r, 6, 6, usd, usd);
    expect(Number(cents)).toBeGreaterThan(1_950_000);
    expect(Number(cents)).toBeLessThan(2_000_000);
    // one priced side counts the other at the same value
    expect(depthCents(r, 6, 6, usd, undefined)).toBeGreaterThan(0n);
    expect(depthCents(r, 6, 6, undefined, undefined)).toBe(0n);
  });
  it("finds a pool priced away from the real price", () => {
    const usd = { usd8: 100_000_000n, updatedAt: 0 };
    expect(priceGapBps(getSqrtPriceAtTick(0), 6, 6, usd, usd)).toBe(0);
    const gap = priceGapBps(getSqrtPriceAtTick(1000), 6, 6, usd, usd)!; // about 10.5% above
    expect(gap).toBeGreaterThan(1000);
    expect(gap).toBeLessThan(1100);
  });
});

describe("history", () => {
  const swap = (over: Partial<Swap>): Swap => ({ pool: A, block: 10, logIndex: 0, time: 7200, amount0: 1000n, amount1: -990n, sqrtPriceX96: 1n << 96n, tick: 0, liquidity: 500n, fee: 3000, recipient: B, tx: "0x1", ...over });

  it("flips v4 amounts to the pool's side", () => {
    const id = "0x" + "ee".repeat(32);
    const data = encodeAbiParameters([{ type: "int128" }, { type: "int128" }, { type: "uint160" }, { type: "uint128" }, { type: "int24" }, { type: "uint24" }], [-100n, 99n, 1n << 96n, 7n, 3, 500]);
    const s = decodeSwap({ address: PM, topics: [TOPIC.v4Swap, id, pad(B)], data, blockNumber: 1n, logIndex: 2, transactionHash: "0x9" } as unknown as RawLog, 4, 0, 50)!;
    expect(s.amount0).toBe(100n);
    expect(s.amount1).toBe(-99n);
    expect(s.fee).toBe(500);
    expect(feeOf({ ...s, amount0: 10_000n })).toEqual({ fee0: 5n, fee1: 0n });
  });

  it("charges the fee on the token that went in", () => {
    expect(feeOf(swap({}))).toEqual({ fee0: 3n, fee1: 0n });
    expect(feeOf(swap({ amount0: -5n, amount1: 10_000n }))).toEqual({ fee0: 0n, fee1: 30n });
  });

  it("folds swaps into hours with the first and last in chain order, whatever order they arrive in", () => {
    const db = openDb(":memory:");
    foldSwaps(db, [swap({ block: 20, tick: 5 })]);
    foldSwaps(db, [swap({ block: 10, tick: -3 }), swap({ block: 30, tick: 9, amount0: -1n, amount1: 2000n })]);
    const h = db.prepare("SELECT * FROM pool_hours").get() as Record<string, unknown>;
    expect(h.open_tick).toBe(-3);
    expect(h.close_tick).toBe(9);
    expect(h.high_tick).toBe(9);
    expect(h.low_tick).toBe(-3);
    expect(h.swaps).toBe(3);
    expect(h.vol0).toBe("2001");
    expect(h.fee1).toBe("6");
  });

  it("flags swaps that undo themselves in one transaction", () => {
    const db = openDb(":memory:");
    const h = new History(db, {} as never, {} as never, 1);
    const now = Math.floor(Date.now() / 1000);
    const put = db.prepare("INSERT INTO recent_swaps (pool, block, log_index, time, recipient, tx, zero_for_one, amount_in) VALUES (?,?,?,?,?,?,?,?)");
    for (let i = 0; i < 60; i++) put.run(A, i, 0, now - 10, B, `0x${i >> 1}`, i % 2, "1");
    expect(h.wash(A, 1000n, 10n)).toMatch(/undo themselves/);
    expect(h.wash(B, 1000n, 10n)).toBeNull();
    expect(h.wash(B, 1000n, 300_000n)).toMatch(/200 times/);
  });
});

describe("block times", () => {
  it("interpolates between anchors", () => {
    expect(interpolate({ block: 100, time: 1000 }, { block: 200, time: 1010 }, 150)).toBe(1005);
  });
});

void WETH;
