import { describe, expect, it } from "vitest";
import { openDb } from "../src/db.js";
import { Strategies, materialHash, score, type StrategyBody } from "../src/strategies/generate.js";
import { reasonFor } from "../src/strategies/reason.js";
import { presetById } from "ripa-sdk";

const body = (over: Partial<StrategyBody> = {}): StrategyBody => ({
  id: "0xpool:0", pool: "0xpool", presetId: 0, kind: "wide", name: "Wide", pair: "NVDA/USDG", base: "NVDA", quote: "USDG", version: 0, dataHour: 10,
  range: { lower: -600, upper: 600, side: 0, half: 600, vol: 50, lowerPrice: "1", upperPrice: "2", price: "1.5" },
  backtests: { 30: { presetId: 0, from: 0, to: 1, days: 30, feesBps: 100, lossBps: -40, netBps: 60, inRange: 0.9, rebalances: 2, netAprBps: 730, feeAprBps: 1216, last: { lower: -600, upper: 600, side: 0, half: 600, vol: 50 } } },
  points: [], score: 1, reason: "", createdAt: 1000, ...over,
});

describe("strategy records", () => {
  it("writes a new version only when what it says changes", () => {
    const db = openDb(":memory:");
    const s = new Strategies(db);
    expect(s.save(body(), true)).toBe(1);
    expect(s.save(body({ createdAt: 2000, dataHour: 11 }), true)).toBe(1); // same range, same numbers
    expect(s.save(body({ range: { ...body().range, lower: -660 } }), true)).toBe(2);
    expect(s.versions("0xpool:0").map((v) => v.version)).toEqual([2, 1]);
  });
  it("never deletes or changes a version", () => {
    const db = openDb(":memory:");
    new Strategies(db).save(body(), true);
    expect(() => db.prepare("DELETE FROM strategy_versions").run()).toThrow(/kept forever/);
    expect(() => db.prepare("UPDATE strategy_versions SET body = '{}'").run()).toThrow(/kept forever/);
  });
  it("ranks live strategies and retires those of unlisted pools", () => {
    const db = openDb(":memory:");
    const s = new Strategies(db);
    s.save(body({ id: "0xa:0", pool: "0xa", score: 5 }), true);
    s.save(body({ id: "0xb:0", pool: "0xb", score: 9, range: { ...body().range, lower: -1 } }), true);
    s.rank();
    expect(s.list().map((x) => x.id)).toEqual(["0xb:0", "0xa:0"]);
    s.retire(new Set(["0xa"]));
    expect(s.list().map((x) => x.id)).toEqual(["0xa:0"]);
    expect(s.current("0xb:0")?.live).toBe(false);
  });
  it("scores by the result against holding, weighted by history and depth", () => {
    const bt = body().backtests[30]!;
    expect(score(bt, 250_000)).toBeGreaterThan(score(bt, 25_000));
    expect(score({ ...bt, days: 3 }, 250_000)).toBeLessThan(score(bt, 250_000));
  });
  it("hashes the range and the numbers, not the time", () => {
    expect(materialHash(body())).toBe(materialHash(body({ createdAt: 5, dataHour: 99 })));
  });
});

describe("reasons", () => {
  it("say what the rule saw and did, plainly", () => {
    const r = reasonFor({ preset: presetById(0), base: "NVDA", quote: "USDG", vol: 30, half: 400, lowerPrice: "120", upperPrice: "130", side: 0, belowPrice: false, days: 30, inRange: 0.92, rebalances: 3, netBps: 120 });
    expect(r).toMatch(/NVDA moved about 0\.30% in a typical hour/);
    expect(r).toMatch(/narrowest setting/);
    expect(r).toMatch(/came out ahead of simply holding/);
    expect(r.includes(String.fromCharCode(0x2014))).toBe(false);
  });
});
