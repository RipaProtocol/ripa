// A stand-in engine for the smoke tests: real answers captured from the engine (test/fixtures/engine.json), served
// on the routes the site reads. `withVaults` adds a deployed factory, a vault and a launched token. `start` is the
// engine on a new database: "empty" before any pool is listed, "pools" once pools are listed and their strategies are
// still being built; the returned server's `mode` can be changed while it runs.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";

const fx = JSON.parse(readFileSync(new URL("./fixtures/engine.json", import.meta.url), "utf8"));

export function startStub(port, { withVaults = false, start = "" } = {}) {
  const s0 = fx.strategies.strategies[0];
  const vault = {
    address: "0x1111111111111111111111111111111111111111", version: 3, pool: s0.pool, pair: s0.pair, preset: fx.presets.presets[s0.presetId], strategy: s0.id, feeFunded: false,
    token0: fx.strategy.poolView?.token0 ?? null, token1: fx.strategy.poolView?.token1 ?? null, total0: "1000000", total1: "1000000000000000000", tvlUsd: "125000.00", feesUsd: "812.40", supply: "1",
    range: { lower: -100, upper: 100, side: 0, lowerPrice: 1, upperPrice: 2, inRange: true, empty: false }, rebalances: 7, lastRebalance: 1797500000, depositsPaused: false,
    readiness: { reason: 1, text: "in place", tick: 0, averageTick: 0 }, readAt: 1797500000,
  };
  const routes = {
    "/api/pools": fx.pools,
    "/api/strategies": fx.strategies,
    "/api/presets": fx.presets,
    "/api/status": fx.status,
    "/api/contracts": withVaults ? { ...fx.contracts, factory: "0x2222222222222222222222222222222222222222", routerFactory: "0x3333333333333333333333333333333333333333" } : fx.contracts,
    "/api/vaults": withVaults ? { enabled: true, count: 1, vaults: [vault] } : { enabled: false, count: 0, vaults: [] },
    "/api/feefunded": { enabled: withVaults, routers: [] },
    "/api/token": withVaults ? { configured: true, token: "0x4444444444444444444444444444444444444444", burnPot: "0x5555555555555555555555555555555555555555", totalSupply: "999000000000000000000000000", burned: "1000000000000000000000000", burns: 3, ethSpent: "100000000000000000", potEth: "0", nextBurnAt: null, burnReady: false, liquidity: null } : { configured: false, liquidity: null },
  };
  // the price lines and the hour by hour replay, from the same captured answers
  const closes = fx.history.hours.map((h) => h.close);
  routes["/api/sparks"] = { at: 0, hours: 96, sparks: Object.fromEntries(fx.pools.pools.map((p) => [p.id, { from: fx.history.hours[0].t, to: fx.history.hours[closes.length - 1].t, at: closes.map((_c, i) => i), closes }])) };
  const bt = Object.values(fx.strategy.backtests)[0];
  const band = fx.strategy.points;
  const replay = fx.history.hours.map((h, i) => {
    const b = band[Math.min(band.length - 1, Math.floor((i / closes.length) * band.length))];
    const k = (i + 1) / closes.length;
    return { t: h.t, price: h.close, lower: b.lower, upper: b.upper, fees: (bt.feesBps / 10000) * k, loss: (bt.lossBps / 10000) * k, net: (bt.netBps / 10000) * k };
  });
  routes["/api/practice"] = { ready: true, ...bt, points: replay };
  const warm = { hoursCounted: 0.8, tracked: 0, thin: 0, needHours: 18 };
  const starting = {
    empty: { "/api/pools": { pools: [], block: 1 }, "/api/strategies": { count: 0, strategies: [] }, "/api/sparks": { sparks: {} }, "/api/status": { ...fx.status, census: { at: null, listed: 0 }, warmup: warm, strategies: { n: 0, at: null } } },
    pools: { "/api/strategies": { count: 0, strategies: [] }, "/api/status": { ...fx.status, warmup: { ...warm, tracked: fx.pools.pools.length, thin: fx.pools.pools.length - 1 }, strategies: { n: 0, at: null } } },
  };
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const over = starting[server.mode] ?? {};
    let body = over[url.pathname] ?? routes[url.pathname];
    if (server.mode && url.pathname.startsWith("/api/strategies/")) body = null;
    else
    if (!body && url.pathname.startsWith("/api/strategies/") && url.pathname.endsWith("/versions")) body = fx.versions;
    else if (!body && url.pathname.startsWith("/api/strategies/")) body = url.pathname.includes(s0.pool) ? fx.strategy : null;
    else if (!body && url.pathname.endsWith("/history")) body = fx.history;
    else if (!body && url.pathname.startsWith("/api/pools/")) body = url.pathname.includes(fx.pool.id) ? fx.pool : null;
    if (!body) {
      res.writeHead(404, { "content-type": "application/json" });
      return res.end('{"error":"not found"}');
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  });
  server.mode = start;
  server.listen(port, "127.0.0.1");
  return server;
}
