import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getContracts, getPool, getPoolHours, getStrategies, getVaults } from "@/lib/data";
import { date, int, pctBps, price, shortAddr, usdShort } from "@/lib/format";
import { PriceChart } from "@/components/PriceChart";
import { StrategyCard } from "@/components/StrategyCard";
import { Boundary } from "@/components/Boundary";
import { Live } from "@/components/Live";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const p = (await getPool((await params).id)).body;
  return { title: p ? `${p.pair} pool` : "Pool" };
}

export default async function PoolPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^0x[0-9a-fA-F]{40}([0-9a-fA-F]{24})?$/.test(id)) notFound();
  const [r, hours, strategies, vaults, contracts] = await Promise.all([getPool(id), getPoolHours(id, 8), getStrategies(`?pool=${id}&points=1`), getVaults(), getContracts()]);
  const p = r.body;
  if (!p) notFound();
  const byStrategy = new Map(vaults.vaults.map((v) => [v.strategy, v]));
  const ticks = hours.hours.map((h) => ({ t: h.t, close: h.close }));
  const open = Boolean(contracts?.factory);
  return (
    <div className="page" data-crop="e">
      <Live kinds={["swap", "strategies"]} every={30_000} />
      <div className="wrap">
        <div className="ph">
          <div className="rv">
            <div className="crumb"><Link href="/pools">Pools</Link><span>/</span><span>Uniswap v{p.version} · {p.feeText}</span></div>
            <div className="eyebrow" style={{ marginTop: 18 }}>{p.listed ? "Listed pool" : "Not listed"}</div>
            <h1>{p.base.symbol} <em>/ {p.quote.symbol}</em></h1>
          </div>
          <p className="rv" style={{ ["--d" as string]: ".1s" }}>
            {p.listed ? "This pool passed every check: the factory's own contract, real tokens, enough depth near the price, a price in line with the real one and no wash volume." : `This pool is not listed: ${p.flags.join("; ")}.`}
          </p>
        </div>
        <div className="stats rv">
          <div><div className="lab">Price</div><div className="v">{price(p.price)}</div><div className="s">{p.quote.symbol} per {p.base.symbol}</div></div>
          <div><div className="lab">Depth, 2%</div><div className="v">{usdShort(p.depthUsd)}</div><div className="s">within 2% of the price</div></div>
          <div><div className="lab">Volume, 24 h</div><div className="v">{usdShort(p.volume24hUsd)}</div><div className="s">{int(p.swaps24h)} swaps</div></div>
          <div><div className="lab">Fees, 24 h</div><div className="v">{usdShort(p.fees24hUsd)}</div><div className="s">fee yield {pctBps(p.feeYieldBps, 1)} a year</div></div>
        </div>
        <Boundary label="The chart">
          <div className="panel rv chart">
            <div className="panel-h"><h2>The last seven days</h2><span className="lab">{p.quote.symbol} per {p.base.symbol}</span></div>
            <PriceChart hours={hours.hours} />
            <div className="legend"><span><i></i>Price, hourly close</span><span className="ll"><i></i>Volume per hour, below</span></div>
            <p className="note">History read from {p.history.from ? date(p.history.from) : "now"}{p.history.complete ? "" : ", and still reading further back"}. Pool {shortAddr(p.id)}.</p>
          </div>
        </Boundary>
        <div className="sub rv">
          <div className="eyebrow">Strategies</div>
          <h2>Ranges on <em>this pool.</em></h2>
        </div>
        {strategies.strategies.length ? (
          <div className="grid-cards">{strategies.strategies.map((s) => <StrategyCard key={s.id} s={s} vault={byStrategy.get(s.id)} hours={ticks} traded={p.volume24hUsd} open={open} />)}</div>
        ) : (
          <div className="empty slim"><p>{p.listed ? "Strategies for this pool appear once 18 hours of its trading have been read, usually within minutes of it being listed." : "Strategies are only built for listed pools."}</p></div>
        )}
      </div>
    </div>
  );
}
