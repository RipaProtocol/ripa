import type { Metadata } from "next";
import { getPools, getPresets, getSparks, getStrategies } from "@/lib/data";
import { PageHead } from "@/components/PageHead";
import { Practice, type PracticePool } from "@/components/Practice";
import { Warmup } from "@/components/Warmup";

export const metadata: Metadata = { title: "Practice mode", description: "Run any Ripa rule on a real pool's trading with a practice balance. No wallet needed." };

export default async function PracticePage({ searchParams }: { searchParams: Promise<{ strategy?: string }> }) {
  const q = await searchParams;
  const [{ strategies }, { pools }, { presets }, sparks] = await Promise.all([getStrategies("?limit=1000"), getPools(), getPresets(), getSparks()]);
  // the rules a pool can run: those it has a live strategy for, and before its strategies are built, the four that
  // fit any pool
  const byPool = new Map<string, number[]>();
  for (const s of strategies) byPool.set(s.pool, [...(byPool.get(s.pool) ?? []), s.presetId]);
  const any = presets.filter((p) => p.kind !== "fee-funded" && p.kind !== "stable").map((p) => p.id);
  const now = Math.floor(Date.now() / 1000);
  const list: PracticePool[] = pools
    .filter((p) => (p.version === 3 || p.version === 4) && p.history.from !== null && now - (p.history.from ?? now) > 14 * 3600)
    .map((p) => ({ id: p.id, pair: p.pair, base: p.base.symbol, quote: p.quote.symbol, fee: p.feeText, volume: Number(p.volume24hUsd), from: p.history.from, presets: (byPool.get(p.id) ?? any).slice().sort((a, b) => a - b) }))
    .sort((a, b) => b.volume - a.volume);
  // with nothing picked, open on the best ranked strategy that can run here, not on whichever pool traded most
  const ids = new Set(list.map((p) => p.id));
  const top = strategies.find((s) => ids.has(s.pool));
  const [ip, ir] = (q.strategy ?? (top ? `${top.pool}:${top.presetId}` : "")).split(":");
  const rules = presets.filter((p) => p.kind !== "fee-funded").map((p) => ({ id: p.id, name: p.name, blurb: p.blurb }));
  return (
    <div className="page" data-crop="c">
      <div className="wrap">
        <PageHead eyebrow="Practice mode" title={<>Real pools, <em>practice money.</em></>} lead="Any rule, run on a pool's real trading with a practice balance. The same rules a vault runs, the fees the pool really paid, the loss the price really caused. Change anything and it answers straight away. No wallet needed." />
        {list.length && rules.length ? (
          <Practice pools={list} rules={rules} sparks={Object.fromEntries([...sparks].map(([id, s]) => [id, s.closes]))} initial={ip ? { pool: ip, preset: Number(ir ?? 0) } : undefined} now={now} />
        ) : (
          <Warmup want={pools.length ? "strategies" : "pools"} pools={pools.length} />
        )}
      </div>
    </div>
  );
}
