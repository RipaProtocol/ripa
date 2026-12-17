// The lists' rows, built once from the engine's answers.
import type { Strategy, PoolView, VaultView } from "./types";
import { spanDays, windowWords } from "./chart";
import type { StrategyRow } from "@/components/StrategyBrowser";
import type { PoolRowView } from "@/components/PoolBrowser";

/** The backtest a strategy's headline numbers come from: 30 days when the history reaches, else the longest read. */
export function mainWindow(s: Strategy) {
  const b = s.backtests;
  return b["30"] ?? b["7"] ?? b["90"] ?? b["180"] ?? null;
}

export function strategyRows(strategies: Strategy[], pools: PoolView[], vaults: VaultView[]): StrategyRow[] {
  const pool = new Map(pools.map((p) => [p.id, p]));
  const vault = new Map(vaults.map((v) => [v.strategy, v]));
  const out: StrategyRow[] = [];
  for (const s of strategies) {
    const bt = mainWindow(s);
    if (!bt) continue;
    const p = pool.get(s.pool);
    const v = vault.get(s.id);
    out.push({
      id: s.id, pool: s.pool, presetId: s.presetId, pair: s.pair, base: s.base, quote: s.quote, name: s.name, kind: s.kind, rank: s.rank,
      fee: p?.feeText ?? "", lower: Number(s.range.lowerPrice), upper: Number(s.range.upperPrice), price: Number(p?.price ?? s.range.price),
      days: spanDays(bt), window: windowWords(spanDays(bt)), feesBps: bt.feesBps, lossBps: bt.lossBps, netBps: bt.netBps, inRange: bt.inRange, rebalances: bt.rebalances,
      traded: Number(p?.volume24hUsd ?? 0), vault: v ? Number(v.tvlUsd) : null,
    });
  }
  return out;
}

export function poolRows(pools: PoolView[], strategies: Strategy[]): PoolRowView[] {
  const n = new Map<string, number>();
  for (const s of strategies) n.set(s.pool, (n.get(s.pool) ?? 0) + 1);
  return pools.map((p) => ({ id: p.id, pair: p.pair, base: p.base.symbol, quote: p.quote.symbol, version: p.version, fee: p.feeText, price: Number(p.price), depth: Number(p.depthUsd), volume: Number(p.volume24hUsd), fees: Number(p.fees24hUsd), yieldBps: p.feeYieldBps, swaps: p.swaps24h, strategies: n.get(p.id) ?? 0 }));
}
