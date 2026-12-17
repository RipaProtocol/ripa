// The strategies stage of the engine loop: rebuilds a pool's strategies when a new hour of its data has closed or it
// was just listed, ranks them all, and tells the live feed.
import { priceNumber } from "ripa-sdk";
import type { Engine, Stage } from "../engine.js";
import { Strategies, buildStrategy, hoursOf, presetsFor } from "./generate.js";

export function usdOfToken(engine: Engine, token: string): number | null {
  const p = engine.prices.get(token.toLowerCase());
  return p ? Number(p.usd8) / 1e8 : null;
}

export function strategyStage(engine: Engine, strategies: Strategies, days = 190): Stage {
  /** how much history each pool's strategies were last built from, in hours, and whether that was all of it */
  const seen = new Map<string, { span: number; complete: boolean }>();
  return {
    name: "strategies",
    async run() {
      const listed = engine.listed().filter((p) => p.version === 3 || p.version === 4);
      strategies.retire(new Set(listed.map((p) => p.id)));
      const now = Math.floor(Date.now() / 1000);
      let built = 0;
      for (const pool of listed) {
        const dataHour = strategies.dataHour(pool.id);
        if (dataHour < 0) continue;
        // rebuilt when a new hour has closed, and also when the history behind it has grown (the engine reads a new
        // pool's past newest first, so its first strategies cover a few hours and are rebuilt as the window fills)
        const first = (engine.db.prepare("SELECT MIN(hour) AS h FROM pool_hours WHERE pool = ?").get(pool.id) as { h: number | null }).h ?? dataHour;
        const was = seen.get(pool.id);
        const span = dataHour - first;
        const grown = !was || span >= was.span + Math.max(6, Math.round(was.span * 0.25)) || (engine.history.coverage(pool.id).complete && !was.complete);
        if (dataHour <= strategies.builtHour(pool.id) && !grown) continue;
        const view = engine.views.view(pool);
        if (!view) continue;
        seen.set(pool.id, { span, complete: engine.history.coverage(pool.id).complete });
        const hours = hoursOf(engine.db, pool.id, now - days * 86_400).filter((h) => h.t < dataHour * 3600 + 3600);
        // token1's dollar price, from its feed or through the pool from token0's
        let usd1 = usdOfToken(engine, pool.token1);
        const usd0 = usdOfToken(engine, pool.token0);
        if (usd1 === null && usd0 !== null) {
          const st = engine.db.prepare("SELECT sqrt_price FROM pool_state WHERE id = ?").get(pool.id) as { sqrt_price: string };
          const px = priceNumber(BigInt(st.sqrt_price), view.token0.decimals, view.token1.decimals);
          usd1 = px > 0 ? usd0 / px : null;
        }
        for (const preset of presetsFor(view, (t) => usdOfToken(engine, t))) {
          const body = buildStrategy(pool, view, preset, hours, now, usd1 ?? 0);
          if (body) {
            strategies.save(body, true);
            built++;
          }
        }
      }
      if (built) {
        strategies.rank();
        engine.feed.publish({ kind: "strategies", data: { built, at: now } });
      }
    },
  };
}
