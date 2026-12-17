import type { Metadata } from "next";
import { getContracts, getPools, getPresets, getSparks, getStrategies, getVaults } from "@/lib/data";
import { PageHead } from "@/components/PageHead";
import { StrategyCard } from "@/components/StrategyCard";
import { StrategyBrowser } from "@/components/StrategyBrowser";
import { PoolBrowser } from "@/components/PoolBrowser";
import { Warmup } from "@/components/Warmup";
import { Boundary } from "@/components/Boundary";
import { Live } from "@/components/Live";
import { poolRows, strategyRows } from "@/lib/rows";
import { int, usdShort } from "@/lib/format";
import { windowWords } from "@/lib/chart";

export const metadata: Metadata = { title: "Strategies", description: "Every live liquidity strategy on Robinhood Chain's real pools, ranked by its backtest against holding." };

export default async function Strategies({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const q = await searchParams;
  const [{ strategies }, vaults, { presets }, pools, contracts, sparks] = await Promise.all([getStrategies("?points=1&limit=400"), getVaults(), getPresets(), getPools(), getContracts(), getSparks()]);
  const byStrategy = new Map(vaults.vaults.map((v) => [v.strategy, v]));
  const traded = new Map(pools.pools.map((p) => [p.id, p.volume24hUsd]));
  const open = Boolean(contracts?.factory);
  const rows = strategyRows(strategies, pools.pools, vaults.vaults);
  const lines = Object.fromEntries([...sparks].map(([id, s]) => [id, s.closes]));
  // only the rules that have a live strategy get a filter
  const kinds = presets.filter((p) => p.kind !== "fee-funded" && strategies.some((s) => s.kind === p.kind)).map((p) => ({ kind: p.kind, name: p.name }));
  // the three best, one per pair
  const top: typeof strategies = [];
  for (const s of strategies) if (top.length < 3 && !top.some((t) => t.pair === s.pair)) top.push(s);
  const longest = rows.reduce((m, r) => Math.max(m, r.days), 0);
  const shortest = rows.reduce((m, r) => Math.min(m, r.days), Infinity);
  const ahead = rows.filter((r) => r.netBps > 0).length;
  return (
    <div className="page" data-crop="a">
      <Live kinds={["strategies", "vault"]} every={30_000} />
      <div className="wrap">
        <PageHead
          eyebrow="Live strategies"
          title={<>Every range, <em>ranked.</em></>}
          lead="Each strategy is one of five fixed rules on one real pool. They are rebuilt whenever a pool's data changes, backtested on the pool's own history, and ranked by the result against simply holding the two tokens."
        />
        <Boundary label="The strategies">
          {rows.length ? (
            <>
              <div className="stats rv">
                <div><div className="lab">Live strategies</div><div className="v">{int(rows.length)}</div><div className="s">on {int(new Set(rows.map((r) => r.pool)).size)} pools</div></div>
                <div><div className="lab">Ahead of holding</div><div className="v pos">{int(ahead)}</div><div className="s">of {int(rows.length)}, over the window read</div></div>
                <div><div className="lab">History behind them</div><div className="v">{windowWords(longest)}</div><div className="s">{shortest < longest - 0.5 ? `the newest pool has ${windowWords(shortest)} so far` : "of each pool's own trading"}</div></div>
                <div><div className="lab">Their pools traded, 24 h</div><div className="v">{usdShort(pools.pools.reduce((s, p) => s + Number(p.volume24hUsd), 0))}</div><div className="s">{usdShort(pools.pools.reduce((s, p) => s + Number(p.fees24hUsd), 0))} paid in fees</div></div>
              </div>
              <div className="podium">
                {top.map((s, i) => (
                  <div className="rv" key={s.id} style={{ ["--d" as string]: `${i * 0.08}s` }}>
                    <StrategyCard s={s} vault={byStrategy.get(s.id)} hours={sparks.get(s.pool)?.ticks} traded={traded.get(s.pool)} open={open} place={i + 1} />
                  </div>
                ))}
              </div>
              <div className="sub rv">
                <div className="eyebrow">The whole list</div>
                <h2>Sort it <em>your way.</em></h2>
              </div>
              <div className="rv">
                <StrategyBrowser rows={rows} sparks={lines} kinds={kinds} open={open} initialKind={q.kind} />
              </div>
              <p className="note wide-note">Fees earned, the gain or loss from price moves and the result against holding come from running each strategy&apos;s own on-chain rules on its pool&apos;s real hours with a $10,000 deposit, rebalance costs included. Each row says how long a window its numbers cover: a pool the engine has only just started reading has a short one, and it grows. Past results say nothing certain about future ones.</p>
            </>
          ) : (
            <Warmup want="strategies" pools={pools.pools.length}>
              {pools.pools.length ? (
                <div className="warm-more">
                  <div className="lab">Listed so far, deepest first</div>
                  <PoolBrowser rows={poolRows(pools.pools, [])} sparks={lines} limit={6} />
                </div>
              ) : null}
            </Warmup>
          )}
        </Boundary>
      </div>
    </div>
  );
}
