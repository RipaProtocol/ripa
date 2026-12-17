// Vault, wallet, fee-funded, token and keeper routes.
import { NATIVE, PRESETS, formatFixed, tickToPrice, value0In1 } from "ripa-sdk";
import type { Engine } from "../engine.js";
import type { VaultBook, VaultState } from "../vaults/book.js";
import { centsOfPair } from "../pools/views.js";
import { tokenRow } from "../pools/tokens.js";
import { HttpError, address, type Route } from "./server.js";
import type { TokenState } from "../token/reader.js";

export const REASONS = ["ready to rebalance", "in place", "rebalanced less than ten minutes ago", "price away from its 30 minute average", "price record still short", "empty"];

export function vaultView(engine: Engine, v: VaultState) {
  const t0 = tokenRow(engine.db, v.token0);
  const t1 = tokenRow(engine.db, v.token1);
  const pool = engine.census.pool(v.pool);
  const pv = pool ? engine.views.view(pool) : null;
  const sqrt = engine.db.prepare("SELECT sqrt_price FROM pool_state WHERE id = ?").get(v.pool) as { sqrt_price: string } | undefined;
  const p0 = engine.prices.get(v.token0);
  const p1 = engine.prices.get(v.token1);
  const tvl = t0 && t1 && sqrt ? centsOfPair(v.total0, v.total1, t0, t1, BigInt(sqrt.sqrt_price), p0, p1) : 0n;
  const fees = t0 && t1 && sqrt ? centsOfPair(v.fees0, v.fees1, t0, t1, BigInt(sqrt.sqrt_price), p0, p1) : 0n;
  const px = (tick: number) => {
    if (!t0 || !t1) return 0;
    const x = tickToPrice(tick, t0.decimals, t1.decimals);
    return pv && !pv.baseIs0 ? 1 / x : x;
  };
  const [lo, hi] = [px(v.lower), px(v.upper)].sort((a, b) => a - b);
  const inRange = v.liquidity > 0n && v.tick >= v.lower && v.tick < v.upper;
  return {
    address: v.address,
    version: v.version,
    pool: v.pool,
    pair: pv?.pair ?? `${t0?.symbol ?? "?"}/${t1?.symbol ?? "?"}`,
    preset: PRESETS[v.presetId],
    strategy: `${v.pool}:${v.presetId}`,
    feeFunded: v.feeFunded,
    token0: t0,
    token1: t1,
    total0: v.total0.toString(),
    total1: v.total1.toString(),
    tvlUsd: formatFixed(tvl, 2),
    feesUsd: formatFixed(fees, 2),
    supply: v.supply.toString(),
    range: { lower: v.lower, upper: v.upper, side: v.side, lowerPrice: lo, upperPrice: hi, inRange, empty: v.liquidity === 0n },
    rebalances: v.rebalances,
    lastRebalance: v.lastRebalance || null,
    depositsPaused: v.paused,
    readiness: { reason: v.reason, text: REASONS[v.reason] ?? "unknown", tick: v.tick, averageTick: v.avgTick },
    readAt: v.readAt,
  };
}

export function vaultRoutes(engine: Engine, book: VaultBook, token: () => TokenState | null, keeper: () => unknown): Route[] {
  return [
    {
      method: "GET",
      path: /^\/api\/vaults$/,
      handler: () => ({ enabled: book.enabled, count: book.vaults.size, vaults: [...book.vaults.values()].filter((v) => !v.feeFunded).map((v) => vaultView(engine, v)) }),
    },
    {
      method: "GET",
      path: /^\/api\/vaults\/(0x[0-9a-fA-F]{40})$/,
      handler: (_req, _url, [a]) => {
        const v = book.vaults.get(address(a!));
        if (!v) throw new HttpError(404, "no such vault");
        return { ...vaultView(engine, v), events: book.events(v.address, 100) };
      },
    },
    {
      method: "GET",
      path: /^\/api\/wallet\/(0x[0-9a-fA-F]{40})$/,
      handler: async (_req, _url, [a]) => {
        const w = address(a!);
        const held = await book.balancesOf(w);
        const positions = held.map((h) => {
          const v = book.vaults.get(h.vault);
          if (!v) return null;
          const view = vaultView(engine, v);
          const t0 = view.token0!;
          const t1 = view.token1!;
          const sqrt = engine.db.prepare("SELECT sqrt_price FROM pool_state WHERE id = ?").get(v.pool) as { sqrt_price: string } | undefined;
          const sp = sqrt ? BigInt(sqrt.sqrt_price) : 0n;
          // what was put in and taken out, by this wallet, in raw units; holding is what is still in, at today's price
          const ev = engine.db.prepare("SELECT kind, shares, amount0, amount1 FROM vault_events WHERE vault = ? AND account = ? AND kind IN ('deposit','withdraw') ORDER BY block, log_index").all(h.vault, w) as { kind: string; shares: string; amount0: string; amount1: string }[];
          let in0 = 0n, in1 = 0n, shares = 0n;
          for (const e of ev) {
            if (e.kind === "deposit") {
              in0 += BigInt(e.amount0 || "0");
              in1 += BigInt(e.amount1 || "0");
              shares += BigInt(e.shares || "0");
            } else if (shares > 0n) {
              const s = BigInt(e.shares || "0");
              in0 -= (in0 * s) / shares;
              in1 -= (in1 * s) / shares;
              shares -= s;
            }
          }
          const p0 = engine.prices.get(v.token0);
          const p1 = engine.prices.get(v.token1);
          const value = centsOfPair(h.amount0, h.amount1, t0, t1, sp, p0, p1);
          const hold = centsOfPair(in0 > 0n ? in0 : 0n, in1 > 0n ? in1 : 0n, t0, t1, sp, p0, p1);
          // this wallet's part of the vault's fees, by its share now
          const share = v.supply > 0n ? (h.shares * 1_000_000n) / v.supply : 0n;
          const fees = (centsOfPair(v.fees0, v.fees1, t0, t1, sp, p0, p1) * share) / 1_000_000n;
          return {
            vault: view,
            shares: h.shares.toString(),
            amount0: h.amount0.toString(),
            amount1: h.amount1.toString(),
            valueUsd: formatFixed(value, 2),
            holdUsd: formatFixed(hold, 2),
            resultUsd: formatFixed(value - hold, 2),
            feesUsd: formatFixed(fees, 2),
            tracked: ev.length > 0,
          };
        });
        return { wallet: w, positions: positions.filter(Boolean) };
      },
    },
    {
      method: "GET",
      path: /^\/api\/feefunded$/,
      handler: () => ({ enabled: book.enabled, routers: [...book.routers.values()].map((r) => routerView(engine, book, r)) }),
    },
    {
      method: "GET",
      path: /^\/api\/feefunded\/(0x[0-9a-fA-F]{40})$/,
      handler: (_req, _url, [a]) => {
        const x = address(a!);
        const r = [...book.routers.values()].find((y) => y.token === x || y.router === x);
        if (!r) throw new HttpError(404, "no fee router for this token");
        const v = book.vaults.get(r.vault);
        return { ...routerView(engine, book, r), events: book.events(r.router, 50), vaultEvents: v ? book.events(v.address, 50) : [] };
      },
    },
    {
      method: "GET",
      path: /^\/api\/token$/,
      handler: () => {
        const t = token();
        const router = t?.router ? book.routers.get(t.router) : undefined;
        return { ...(t ?? { configured: false }), liquidity: router ? routerView(engine, book, router) : null };
      },
    },
    { method: "GET", path: /^\/api\/keeper$/, handler: () => keeper() },
  ];
}

export function routerView(engine: Engine, book: VaultBook, r: ReturnType<VaultBook["routers"]["get"]> & object) {
  const v = r.vault ? book.vaults.get(r.vault) : undefined;
  const t = r.token ? tokenRow(engine.db, r.token) : null;
  const eth = engine.prices.get(NATIVE);
  const savedUsd = eth ? formatFixed((r.saved * eth.usd8) / 10n ** 24n, 2) : null;
  // ETH added so far: the side of the vault that is not the token
  const ethSide = v && v.token0 !== r.token ? r.deposited0 : r.deposited1;
  const addedUsd = eth ? formatFixed((ethSide * eth.usd8) / 10n ** 24n, 2) : null;
  void value0In1;
  return {
    router: r.router,
    creator: r.creator,
    token: t ?? (r.token ? { address: r.token } : null),
    stage: ["not bound", "saving on the launch curve", "building liquidity", "no pool"][r.stage] ?? "unknown",
    stageCode: r.stage,
    savedWei: r.saved.toString(),
    savedUsd,
    deposits: r.deposits,
    addedWei: ethSide.toString(),
    addedUsd,
    lastDeposit: r.lastDeposit || null,
    vault: v ? vaultView(engine, v) : null,
  };
}
