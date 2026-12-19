// Phase 9: the JSON API. Plain node:http, read-only, answered from the database and memory so a page view never
// waits on the chain. CORS is open (the data is public); every answer is JSON except the event stream.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Engine } from "../engine.js";

export type Handler = (req: IncomingMessage, url: URL, params: string[]) => unknown | Promise<unknown>;
export interface Route {
  method: "GET" | "POST";
  path: RegExp;
  handler: Handler;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const POOL_ID = /^0x[0-9a-fA-F]{40}$|^0x[0-9a-fA-F]{64}$/;

export function poolId(s: string): string {
  if (!POOL_ID.test(s)) throw new HttpError(400, "not a pool address or v4 pool id");
  return s.toLowerCase();
}
export function address(s: string): string {
  if (!ADDRESS.test(s)) throw new HttpError(400, "not an address");
  return s.toLowerCase();
}
export function intParam(url: URL, name: string, dflt: number, min: number, max: number): number {
  const v = url.searchParams.get(name);
  if (v === null || v === "") return dflt;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${name} must be a whole number from ${min} to ${max}`);
  return n;
}

export function poolRoutes(engine: Engine): Route[] {
  // the price lines of every listed pool, worked out at most once a minute
  let sparks: { at: number; key: string; body: unknown } | null = null;
  return [
    {
      method: "GET",
      path: /^\/api\/sparks$/,
      handler: (_req, url) => {
        // each listed pool's hourly closes over the last `hours` hours, thinned to at most `points` values, oldest
        // first: enough to draw a small price line beside every row of a list in one request
        const hours = intParam(url, "hours", 96, 6, 24 * 30);
        const points = intParam(url, "points", 48, 8, 200);
        const key = `${hours}|${points}`;
        if (sparks && sparks.key === key && Date.now() - sparks.at < 60_000) return sparks.body;
        const now = Math.floor(Date.now() / 1000);
        const out: Record<string, { from: number; to: number; at: number[]; closes: number[] }> = {};
        for (const p of engine.listed()) {
          if (p.version !== 3 && p.version !== 4) continue;
          const rows = engine.views.closes(p, now - hours * 3600);
          if (rows.length < 2) continue;
          const every = Math.max(1, Math.ceil(rows.length / points));
          const kept = rows.filter((_r, i) => i % every === 0 || i === rows.length - 1);
          // `at` is each value's hour, counted from `from`: a quiet pool skips hours, and a chart needs to know which
          out[p.id] = { from: kept[0]!.t, to: kept[kept.length - 1]!.t, at: kept.map((r) => (r.t - kept[0]!.t) / 3600), closes: kept.map((r) => Number(r.close.toPrecision(6))) };
        }
        const body = { at: now, hours, sparks: out };
        sparks = { at: Date.now(), key, body };
        return body;
      },
    },
    {
      method: "GET",
      path: /^\/api\/pools$/,
      handler: (_req, url) => {
        const all = url.searchParams.get("all") === "1";
        const rows = all
          ? (engine.db.prepare("SELECT p.* FROM pools p JOIN pool_checks c ON c.id = p.id ORDER BY c.listed DESC").all() as never[])
          : engine.listed();
        const pools = rows.map((p) => engine.views.view(p)).filter(Boolean);
        return { at: Math.floor(Date.now() / 1000), block: Number(engine.head), count: pools.length, pools };
      },
    },
    {
      method: "GET",
      path: /^\/api\/pools\/(0x[0-9a-fA-F]+)$/,
      handler: (_req, _url, [id]) => {
        const p = engine.census.pool(poolId(id!));
        const v = p && engine.views.view(p);
        if (!v) throw new HttpError(404, "no such pool");
        return v;
      },
    },
    {
      method: "GET",
      path: /^\/api\/pools\/(0x[0-9a-fA-F]+)\/history$/,
      handler: (_req, url, [id]) => {
        const p = engine.census.pool(poolId(id!));
        if (!p) throw new HttpError(404, "no such pool");
        const days = intParam(url, "days", 30, 1, 365);
        return { pool: p.id, days, hours: engine.views.hours(p, Math.floor(Date.now() / 1000) - days * 86_400) };
      },
    },
    {
      method: "GET",
      path: /^\/api\/census$/,
      handler: () => ({ status: engine.status().discovery, active24h: engine.activity.active(1).length, busy24h: engine.activity.active(24).length }),
    },
  ];
}

/** `timed` is told how long each answered API request took, in milliseconds (the event stream and the health check
 *  are left out: one never ends and the other is not a page's read). */
export function serve(engine: Engine, routes: Route[], port: number, host: string, timed?: (ms: number) => void) {
  const server = createServer(async (req, res: ServerResponse) => {
    const began = performance.now();
    if (timed && req.method !== "OPTIONS" && req.url && req.url.startsWith("/api/") && !req.url.startsWith("/api/stream")) res.once("finish", () => timed(performance.now() - began));
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("x-content-type-options", "nosniff");
    const url = new URL(req.url || "/", "http://localhost");
    if (req.method === "OPTIONS") {
      res.writeHead(204, { "access-control-allow-methods": "GET, POST", "access-control-allow-headers": "content-type" });
      return res.end();
    }
    if (url.pathname === "/healthz") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(json({ ok: true, head: Number(engine.head) }));
    }
    if (url.pathname === "/api/stream") return engine.feed.attach(res);
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = url.pathname.match(r.path);
      if (!m) continue;
      try {
        const out = await r.handler(req, url, m.slice(1));
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        return res.end(json(out));
      } catch (e) {
        const status = e instanceof HttpError ? e.status : 500;
        if (status === 500) console.error(`[api] ${url.pathname}: ${(e as Error).message}`);
        res.writeHead(status, { "content-type": "application/json" });
        return res.end(json({ error: e instanceof HttpError ? e.message : "internal error" }));
      }
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(json({ error: "not found" }));
  });
  server.listen(port, host);
  return server;
}
