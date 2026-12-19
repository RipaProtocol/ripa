// Server-side reads from the engine. Never throws: a missing or slow engine gives an empty answer, and the page shows
// an empty state that says why. Twelve seconds: the engine answers from memory, but a chain read can be slow.
import { cache } from "react";
import { connection } from "next/server";
import type { Contracts, History, HourView, PoolView, Position, Preset, RouterView, Status, Strategy, TokenView, VaultView } from "./types";

export const ENGINE_URL = (process.env.ENGINE_URL || "http://127.0.0.1:8790").replace(/\/$/, "");
const TIMEOUT_MS = 12_000;

export async function engineTry<T>(path: string): Promise<{ status: number; body: T | null }> {
  try {
    const r = await fetch(ENGINE_URL + path, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) return { status: r.status, body: null };
    return { status: 200, body: (await r.json()) as T };
  } catch {
    return { status: 0, body: null };
  }
}

async function get<T>(path: string, fallback: T): Promise<T> {
  await connection();
  return (await engineTry<T>(path)).body ?? fallback;
}

// A pool whose fee is under 0.001% pays its liquidity next to nothing; the ones seen trade huge volume against tiny
// depth, which reads as trading with itself. They stay out of every list.
const MIN_FEE_PIPS = 10;
export const getPools = cache(async () => {
  const r = await get<{ pools: PoolView[]; block: number }>("/api/pools", { pools: [], block: 0 });
  return { ...r, pools: r.pools.filter((p) => p.fee >= MIN_FEE_PIPS) };
});
export const getPool = cache((id: string) => engineTry<PoolView>(`/api/pools/${id}`));
export const getPoolHours = cache((id: string, days: number) => get<{ hours: HourView[] }>(`/api/pools/${id}/history?days=${days}`, { hours: [] }));
/** The hourly closes of several pools at once, for the range charts: pool id to its hours, oldest first. */
export async function getTicks(pools: string[], days = 8): Promise<Map<string, { t: number; close: number }[]>> {
  const ids = [...new Set(pools)];
  const all = await Promise.all(ids.map((id) => getPoolHours(id, days)));
  return new Map(ids.map((id, i) => [id, all[i]!.hours.map((h) => ({ t: h.t, close: h.close }))]));
}
/** Every listed pool's price line for the lists, in one request: pool id to its hourly closes (oldest first) and the
 *  same as timed points for the range charts. An engine without the route answers with none, and the lists draw
 *  without lines. */
export interface SparkLine {
  closes: number[];
  ticks: { t: number; close: number }[];
}
export const getSparks = cache(async (hours = 96, points = 48): Promise<Map<string, SparkLine>> => {
  const r = await get<{ sparks?: Record<string, { from: number; at?: number[]; closes: number[] }> }>(`/api/sparks?hours=${hours}&points=${points}`, {});
  const out = new Map<string, SparkLine>();
  for (const [id, s] of Object.entries(r.sparks ?? {})) out.set(id, { closes: s.closes, ticks: s.closes.map((c, i) => ({ t: s.from + (s.at?.[i] ?? i) * 3600, close: c })) });
  return out;
});
export const getPractice = cache((pool: string, preset: number, from: number) => engineTry<{ ready: boolean; days?: number; feesBps?: number; lossBps?: number; netBps?: number; inRange?: number; rebalances?: number; points?: { t: number; price: number; lower: number; upper: number; fees: number; loss: number; net: number }[] }>(`/api/practice?pool=${pool}&preset=${preset}&from=${from}`));
export const getStrategies = cache((q = "") => get<{ count?: number; strategies: Strategy[] }>(`/api/strategies${q}`, { count: 0, strategies: [] }));
export const getStrategy = cache((pool: string, preset: string) => engineTry<Strategy>(`/api/strategies/${pool}/${preset}?hourly=1`));
export const getVersions = cache((pool: string, preset: string) => get<{ count: number; versions: { version: number; createdAt: number; body: Strategy }[] }>(`/api/strategies/${pool}/${preset}/versions?limit=20`, { count: 0, versions: [] }));
export const getPresets = cache(() => get<{ presets: Preset[] }>("/api/presets", { presets: [] }));
export const getVaults = cache(() => get<{ enabled: boolean; vaults: VaultView[] }>("/api/vaults", { enabled: false, vaults: [] }));
export const getVault = cache((a: string) => engineTry<VaultView>(`/api/vaults/${a}`));
export const getWallet = cache((a: string) => get<{ positions: Position[] }>(`/api/wallet/${a}`, { positions: [] }));
export const getFeeFunded = cache(() => get<{ enabled: boolean; routers: RouterView[] }>("/api/feefunded", { enabled: false, routers: [] }));
export const getFeeFundedToken = cache((t: string) => engineTry<RouterView & { events: unknown[] }>(`/api/feefunded/${t}`));
export const getToken = cache(() => get<TokenView>("/api/token", { configured: false }));
export const getContracts = cache(() => get<Contracts | null>("/api/contracts", null));
export const getStatus = cache(() => engineTry<Status>("/api/status"));
/** The track record. An engine without the route (an older one) answers with none, and the page says so. */
export const getHistory = cache(async () => (await get<History | null>("/api/history", null)));
