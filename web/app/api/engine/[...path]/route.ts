// The browser's way to the engine: GET only, /api/* only, passed through (the event stream included). The engine
// itself never needs a public address.
import { ENGINE_URL } from "@/lib/data";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  // the SDK adds /api to the address it is given, so /api/engine/api/x and /api/engine/x both reach the engine's /api/x
  const p = path.join("/").replace(/^api\//, "");
  if (!/^[a-zA-Z0-9/_:.-]+$/.test(p) || p.includes("..")) return Response.json({ error: "bad path" }, { status: 400 });
  const url = `${ENGINE_URL}/api/${p}${new URL(req.url).search}`;
  try {
    const r = await fetch(url, { cache: "no-store", signal: p === "stream" ? req.signal : AbortSignal.timeout(15_000) });
    if (p === "stream") return new Response(r.body, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" } });
    return new Response(await r.text(), { status: r.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "the engine did not answer" }, { status: 502 });
  }
}
