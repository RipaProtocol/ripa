// Strategy routes: the ranked list, one strategy with its backtests and reason, every version it has had, and a
// backtest of a range of your own on a pool's real history.
import { backtest, PRESETS } from "ripa-sdk";
import type { Engine } from "../engine.js";
import type { Strategies, StrategyBody } from "../strategies/generate.js";
import type { PoolRow } from "../pools/census.js";
import type { PoolView } from "../pools/views.js";
import { hoursOf } from "../strategies/generate.js";
import { HttpError, intParam, poolId, type Route } from "./server.js";

function strip<T extends { points?: unknown }>(s: T, full: boolean): T {
  if (full) return s;
  const { points, ...rest } = s;
  void points;
  return rest as T;
}

/** A strategy's longest backtest again, on the very hours it was built from, with a point for every hour. */
function hourlyPoints(engine: Engine, p: PoolRow, view: PoolView, s: StrategyBody) {
  const longest = Object.values(s.backtests).reduce<{ days: number; from: number; to: number } | null>((m, b) => (b && (!m || b.days > m.days) ? b : m), null);
  if (!longest) return null;
  const hours = hoursOf(engine.db, p.id, longest.from - 12 * 3600).filter((h) => h.t < s.dataHour * 3600 + 3600);
  const bt = backtest({ hours, presetId: s.presetId, tickSpacing: p.tick_spacing, feePips: p.fee & 0x7fffff, dec0: view.token0.decimals, dec1: view.token1.decimals, deposit1: 10 ** view.token1.decimals * 10_000, depositIn0: !view.baseIs0, minHours: 1, hourly: true });
  if (!bt) return null;
  const flip = !view.baseIs0;
  return bt.points.map((x) => (flip ? { ...x, price: 1 / x.price, lower: 1 / x.upper, upper: 1 / x.lower } : x));
}

export function strategyRoutes(engine: Engine, strategies: Strategies): Route[] {
  return [
    {
      method: "GET",
      path: /^\/api\/presets$/,
      handler: () => ({ presets: PRESETS }),
    },
    {
      method: "GET",
      path: /^\/api\/strategies$/,
      handler: (_req, url) => {
        const pool = url.searchParams.get("pool");
        const preset = url.searchParams.get("preset");
        const limit = intParam(url, "limit", 200, 1, 1000);
        const full = url.searchParams.get("points") === "1";
        let list = strategies.list({ pool: pool ? poolId(pool) : undefined });
        if (preset !== null) list = list.filter((s) => String(s.presetId) === preset || s.kind === preset);
        return { at: Math.floor(Date.now() / 1000), count: list.length, strategies: list.slice(0, limit).map((s) => strip(s, full)) };
      },
    },
    {
      method: "GET",
      path: /^\/api\/strategies\/(0x[0-9a-fA-F]+)\/(\d)$/,
      handler: (_req, url, [pool, preset]) => {
        const s = strategies.current(`${poolId(pool!)}:${preset}`);
        if (!s) throw new HttpError(404, "no such strategy");
        const p = engine.census.pool(s.pool);
        const view = p ? engine.views.view(p) : null;
        // ?hourly=1 adds the same backtest hour by hour, for the chart: the stored record keeps a point a day
        let hourly: unknown;
        if (url.searchParams.get("hourly") === "1" && p && view) hourly = hourlyPoints(engine, p, view, s);
        return { ...s, poolView: view, ...(hourly ? { hourly } : {}) };
      },
    },
    {
      method: "GET",
      path: /^\/api\/strategies\/(0x[0-9a-fA-F]+)\/(\d)\/versions$/,
      handler: (_req, url, [pool, preset]) => {
        const all = strategies.versions(`${poolId(pool!)}:${preset}`);
        if (!all.length) throw new HttpError(404, "no such strategy");
        const limit = intParam(url, "limit", 50, 1, 10_000);
        return { id: `${pool!.toLowerCase()}:${preset}`, count: all.length, versions: all.slice(0, limit).map((v) => ({ version: v.version, createdAt: v.createdAt, body: strip(v.body, false) })) };
      },
    },
    {
      method: "GET",
      path: /^\/api\/practice$/,
      handler: (_req, url) => {
        // practice mode: a strategy's own rules on the pool's real hours since the practice position started
        const p = engine.census.pool(poolId(url.searchParams.get("pool") || ""));
        if (!p || (p.version !== 3 && p.version !== 4)) throw new HttpError(404, "no such pool");
        const view = engine.views.view(p);
        if (!view) throw new HttpError(404, "no data for this pool yet");
        const preset = intParam(url, "preset", 0, 0, 4);
        const now = Math.floor(Date.now() / 1000);
        const from = intParam(url, "from", now - 86_400, now - 200 * 86_400, now);
        const hours = hoursOf(engine.db, p.id, from - 12 * 3600);
        const usd1 = engine.prices.get(p.token1);
        const deposit1 = usd1 ? (10_000 / (Number(usd1.usd8) / 1e8)) * 10 ** view.token1.decimals : 10_000 * 10 ** view.token1.decimals;
        const bt = backtest({ hours, presetId: preset, tickSpacing: p.tick_spacing, feePips: p.fee & 0x7fffff, dec0: view.token0.decimals, dec1: view.token1.decimals, deposit1, depositIn0: !view.baseIs0, minHours: 1, hourly: true });
        if (!bt) return { pool: p.id, preset, start: from, ready: false, reason: "The first hour of this practice position has not closed yet." };
        const flip = !view.baseIs0;
        return { pool: p.id, pair: view.pair, preset, start: from, ready: true, ...bt, points: bt.points.map((x) => (flip ? { ...x, price: 1 / x.price, lower: 1 / x.upper, upper: 1 / x.lower } : x)) };
      },
    },
    {
      method: "GET",
      path: /^\/api\/practice$/,
      handler: (_req, url) => {
        // practice mode: a strategy's own rules on the pool's real hours since the practice position started
        const p = engine.census.pool(poolId(url.searchParams.get("pool") || ""));
        if (!p || (p.version !== 3 && p.version !== 4)) throw new HttpError(404, "no such pool");
        const view = engine.views.view(p);
        if (!view) throw new HttpError(404, "no data for this pool yet");
        const preset = intParam(url, "preset", 0, 0, 4);
        const now = Math.floor(Date.now() / 1000);
        const from = intParam(url, "from", now - 86_400, now - 200 * 86_400, now);
        const hours = hoursOf(engine.db, p.id, from - 12 * 3600);
        const usd1 = engine.prices.get(p.token1);
        const deposit1 = usd1 ? (10_000 / (Number(usd1.usd8) / 1e8)) * 10 ** view.token1.decimals : 10_000 * 10 ** view.token1.decimals;
        const bt = backtest({ hours, presetId: preset, tickSpacing: p.tick_spacing, feePips: p.fee & 0x7fffff, dec0: view.token0.decimals, dec1: view.token1.decimals, deposit1, depositIn0: !view.baseIs0, minHours: 1, hourly: true });
        if (!bt) return { pool: p.id, preset, start: from, ready: false, reason: "The first hour of this practice position has not closed yet." };
        const flip = !view.baseIs0;
        return { pool: p.id, pair: view.pair, preset, start: from, ready: true, ...bt, points: bt.points.map((x) => (flip ? { ...x, price: 1 / x.price, lower: 1 / x.upper, upper: 1 / x.lower } : x)) };
      },
    },
    {
      method: "GET",
      path: /^\/api\/backtest$/,
      handler: (_req, url) => {
        const p = engine.census.pool(poolId(url.searchParams.get("pool") || ""));
        if (!p || (p.version !== 3 && p.version !== 4)) throw new HttpError(404, "no such pool");
        const view = engine.views.view(p);
        if (!view) throw new HttpError(404, "no data for this pool yet");
        const days = intParam(url, "days", 30, 2, 180);
        // the banks as basis points below and above the price, in the pair's own terms
        const below = intParam(url, "below", 500, 1, 9000);
        const above = intParam(url, "above", 500, 1, 50_000);
        const preset = intParam(url, "preset", 0, 0, 4);
        const tick = (bps: number) => Math.round(Math.log(1 + bps / 10_000) / Math.log(1.0001));
        const tickBelow = (bps: number) => Math.round(-Math.log(1 - bps / 10_000) / Math.log(1.0001));
        // in token0's terms the banks swap places when the pair is read the other way round
        const fixed = view.baseIs0 ? { below: tickBelow(below), above: tick(above) } : { below: tick(above), above: tickBelow(below) };
        const hours = hoursOf(engine.db, p.id, Math.floor(Date.now() / 1000) - (days * 24 + 12) * 3600);
        const usd1 = engine.prices.get(p.token1);
        const deposit1 = usd1 ? (10_000 / (Number(usd1.usd8) / 1e8)) * 10 ** view.token1.decimals : 10_000 * 10 ** view.token1.decimals;
        const bt = backtest({ hours, presetId: preset, tickSpacing: p.tick_spacing, feePips: p.fee & 0x7fffff, dec0: view.token0.decimals, dec1: view.token1.decimals, deposit1, fixed, minHours: 6 });
        if (!bt) throw new HttpError(409, "not enough history for this pool yet");
        const flip = !view.baseIs0;
        return { pool: p.id, pair: view.pair, below, above, ...bt, window: days, points: bt.points.map((x) => (flip ? { ...x, price: 1 / x.price, lower: 1 / x.upper, upper: 1 / x.lower } : x)) };
      },
    },
  ];
}
