import { describe, expect, it } from "vitest";
import { PRESETS, halfWidth, placeRange, outOfPlace, volatility, volatilityOfAverages, presetById, ABOVE, BELOW, AROUND } from "../src/rules.js";
import { backtest, fillHours, hourInRange, amountsAt, liquidityFor, type HistoryHour } from "../src/backtest.js";
import { formatFixed, parseFixed, value0In1, value1In0, priceString } from "../src/math.js";
import { getSqrtPriceAtTick } from "../src/tickmath.js";
import { lookalikeOf } from "../src/lookalike.js";

describe("rules", () => {
  it("has six presets, five open to anyone", () => {
    expect(PRESETS.map((p) => p.kind)).toEqual(["wide", "tight", "follow", "one-sided", "stable", "fee-funded"]);
    expect(PRESETS.filter((p) => p.swaps).length).toBe(5);
  });
  it("widens with volatility between the bounds, in whole spacings", () => {
    const wide = presetById(0);
    expect(halfWidth(wide, 0, 60)).toBe(420); // 400 rounded up to a spacing
    expect(halfWidth(wide, 100, 60)).toBe(1200);
    expect(halfWidth(wide, 10_000, 60)).toBe(6000);
    expect(halfWidth(presetById(4), 500, 1)).toBe(10);
  });
  it("places around, above and below the price", () => {
    const r = placeRange(presetById(0), 1000, 1000, 60, 600, true);
    expect(r).toEqual({ lower: 360, upper: 1620, side: AROUND });
    const a = placeRange(presetById(3), 1000, 1030, 60, 600, true);
    expect(a.side).toBe(ABOVE);
    expect(a.lower).toBeGreaterThan(1030);
    const b = placeRange(presetById(3), 1000, 970, 60, 600, false);
    expect(b.side).toBe(BELOW);
    expect(b.upper).toBeLessThanOrEqual(970);
  });
  it("knows when a range is out of place", () => {
    const wide = presetById(0);
    expect(outOfPlace(wide, 500, 0, 1000, AROUND)).toBe(false);
    expect(outOfPlace(wide, 1000, 0, 1000, AROUND)).toBe(true);
    const follow = presetById(2);
    expect(outOfPlace(follow, 740, 0, 1000, AROUND)).toBe(false);
    expect(outOfPlace(follow, 760, 0, 1000, AROUND)).toBe(true);
    expect(outOfPlace(presetById(3), 1000, 100, 1000, ABOVE)).toBe(true);
    expect(outOfPlace(presetById(3), 50, 100, 1000, ABOVE)).toBe(false);
  });
  it("measures volatility as the mean hourly move", () => {
    const c = [0n, 3600n * 10n, 3600n * 30n, 3600n * 20n].map((x, i, a) => a.slice(0, i + 1).reduce((s, y) => s + y, 0n));
    expect(volatility(c, 3600)).toBe(15); // averages 10, 30, 20 -> moves 20 and 10
    expect(volatilityOfAverages([10, 30, 20])).toBe(15);
  });
});

describe("backtest", () => {
  const flat = (n: number, tick = 0, fee0 = 1e18): HistoryHour[] => Array.from({ length: n }, (_, i) => ({ t: 3600 * i, openTick: tick, closeTick: tick, highTick: tick + 5, lowTick: tick - 5, fee0, fee1: fee0, liquidity: 1e21 }));

  it("earns fees and loses nothing when the price stands still", () => {
    const r = backtest({ hours: flat(24 * 10), presetId: 0, tickSpacing: 60, feePips: 3000, dec0: 18, dec1: 18, deposit1: 1e22 })!;
    expect(r.feesBps).toBeGreaterThan(0);
    expect(Math.abs(r.lossBps)).toBeLessThanOrEqual(1);
    expect(r.inRange).toBe(1);
    expect(r.rebalances).toBe(0);
  });

  it("loses against holding when the price runs away, and rebalances", () => {
    const hours = flat(24 * 10).map((h, i) => (i > 24 ? { ...h, openTick: (i - 1) * 40, closeTick: i * 40, highTick: i * 40, lowTick: (i - 1) * 40 } : h));
    const r = backtest({ hours, presetId: 1, tickSpacing: 60, feePips: 3000, dec0: 18, dec1: 18, deposit1: 1e22 })!;
    expect(r.lossBps).toBeLessThan(0);
    expect(r.rebalances).toBeGreaterThan(0);
    expect(r.netBps).toBe(r.feesBps + r.lossBps);
  });

  it("fills hours with no trades", () => {
    const f = fillHours([{ ...flat(1)[0]!, t: 0 }, { ...flat(1)[0]!, t: 7200, closeTick: 9 }]);
    expect(f.length).toBe(3);
    expect(f[1]!.fee0).toBe(0);
  });

  it("splits an hour by its high and low", () => {
    expect(hourInRange({ ...flat(1)[0]!, lowTick: 0, highTick: 100 }, 50, 200)).toBe(0.5);
  });

  it("round-trips liquidity and amounts", () => {
    const L = liquidityFor(1e18, 1e18, 0, -600, 600);
    const [a, b] = amountsAt(L, 0, -600, 600);
    expect(Math.min(a, b)).toBeCloseTo(1e18, -10);
  });

  it("needs enough history", () => {
    expect(backtest({ hours: flat(20), presetId: 0, tickSpacing: 60, feePips: 3000, dec0: 18, dec1: 18, deposit1: 1e22 })).toBeNull();
  });
});

describe("money", () => {
  it("parses and formats by the digits", () => {
    expect(parseFixed("0.05", 18)).toBe(50_000_000_000_000_000n);
    expect(parseFixed("1.2345678", 6)).toBe(1_234_567n);
    expect(formatFixed(1_234_567n, 6)).toBe("1.234567");
    expect(formatFixed(-5n, 2)).toBe("-0.05");
    expect(() => parseFixed("1e5", 6)).toThrow();
  });
  it("converts between the tokens at a price", () => {
    const s = getSqrtPriceAtTick(0);
    expect(value0In1(1000n, s)).toBeGreaterThanOrEqual(999n);
    expect(value1In0(1000n, s)).toBeGreaterThanOrEqual(999n);
    expect(priceString(s, 18, 6, 2)).toBe("1000000000000");
  });
  it("finds lookalikes", () => {
    expect(lookalikeOf({ token: "0x1", symbol: "USDG", name: "x" })?.imitates).toBe("USDG");
  });
});
