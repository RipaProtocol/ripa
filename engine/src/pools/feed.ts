// Phase 8: the live pool feed. Every new swap of a listed pool, once stored, goes out to everyone listening on the
// API's event stream as a small message (pool, price tick, amounts, time), and so does each new block the engine has
// read. Listeners that fall behind are dropped rather than buffered without end.
import type { ServerResponse } from "node:http";
import type { Swap } from "./history.js";

export interface FeedEvent {
  kind: "swap" | "block" | "strategies" | "vault" | "keeper";
  data: unknown;
}

export class Feed {
  private clients = new Set<ServerResponse>();
  private seq = 0;
  sent = 0;

  get listeners(): number {
    return this.clients.size;
  }

  attach(res: ServerResponse): void {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
    res.write(": ripa live feed\n\n");
    this.clients.add(res);
    const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
    res.on("close", () => {
      clearInterval(ping);
      this.clients.delete(res);
    });
  }

  publish(e: FeedEvent): void {
    const line = `id: ${++this.seq}\nevent: ${e.kind}\ndata: ${JSON.stringify(e.data, (_k, v) => (typeof v === "bigint" ? v.toString() : v))}\n\n`;
    for (const c of this.clients) {
      // a listener whose socket is backed up is dropped
      if (c.writableLength > 1 << 20) {
        c.destroy();
        this.clients.delete(c);
        continue;
      }
      c.write(line);
      this.sent++;
    }
  }

  swaps(list: Swap[]): void {
    for (const s of list.slice(-200)) {
      this.publish({ kind: "swap", data: { pool: s.pool, block: s.block, time: s.time, tick: s.tick, amount0: s.amount0, amount1: s.amount1 } });
    }
  }
}
