import type { Metadata } from "next";
import { getPools, getSparks, getStrategies } from "@/lib/data";
import { int, usdShort } from "@/lib/format";
import { PageHead } from "@/components/PageHead";
import { PoolBrowser } from "@/components/PoolBrowser";
import { Warmup } from "@/components/Warmup";
import { Live } from "@/components/Live";
import { poolRows } from "@/lib/rows";

export const metadata: Metadata = { title: "Pools", description: "The real Uniswap pools on Robinhood Chain that trade, with their depth, volume and fees, checked for fakes." };

const CHECKS = [
  ["The factory's own contract", "Anyone can deploy a contract that looks like a pool. Only pools the Uniswap factory made are read."],
  ["No lookalike tokens", "A token that copies the name or symbol of USDG, WETH or a stock token is turned away."],
  ["Enough depth", "At least $10,000 within 2% of the price, so a deposit has real trading to sit in."],
  ["A price that agrees", "Where both tokens have a price feed, the pool must be within 5% of it."],
  ["No wash volume", "Swaps that undo themselves in the same transaction, or volume far beyond the depth, do not count."],
];

export default async function Pools() {
  const [{ pools }, { strategies }, sparks] = await Promise.all([getPools(), getStrategies("?limit=1000"), getSparks(168, 56)]);
  const sum = (f: (p: (typeof pools)[number]) => number) => pools.reduce((s, p) => s + f(p), 0);
  const lines = Object.fromEntries([...sparks].map(([id, s]) => [id, s.closes]));
  return (
    <div className="page" data-crop="b">
      <Live kinds={["swap"]} every={30_000} />
      <div className="wrap">
        <PageHead
          eyebrow="Pools"
          title={<>Real pools, <em>read from the chain.</em></>}
          lead="Every Uniswap pool on Robinhood Chain that trades and has a side with a dollar price, checked: the factory's own contract, no lookalike tokens, enough depth, a price that agrees with the real one, no wash volume."
        />
        {pools.length ? (
          <>
            <div className="stats rv">
              <div><div className="lab">Pools listed</div><div className="v">{int(pools.length)}</div><div className="s">every one passed the checks</div></div>
              <div><div className="lab">Traded, 24 h</div><div className="v">{usdShort(sum((p) => Number(p.volume24hUsd)))}</div><div className="s">{int(sum((p) => p.swaps24h))} swaps</div></div>
              <div><div className="lab">Fees paid, 24 h</div><div className="v pos">{usdShort(sum((p) => Number(p.fees24hUsd)))}</div><div className="s">to the liquidity in these pools</div></div>
              <div><div className="lab">Depth near the price</div><div className="v">{usdShort(sum((p) => Number(p.depthUsd)))}</div><div className="s">within 2%, all pools together</div></div>
            </div>
            <div className="rv">
              <PoolBrowser rows={poolRows(pools, strategies)} sparks={lines} />
            </div>
            <p className="note wide-note">Fee yield: a day of fees against the depth near the price, a year at that pace. It says how hard liquidity near the price works, not what a deposit will earn. The price line is each pool&apos;s hourly close over the last seven days, or as much as has been read.</p>
            <div className="sub rv">
              <div className="eyebrow">The checks</div>
              <h2>What a pool passes <em>to be listed.</em></h2>
            </div>
            <ol className="checks5 rv">
              {CHECKS.map(([h, p], i) => (
                <li key={h}><span className="n">{`0${i + 1}`}</span><h3>{h}</h3><p>{p}</p></li>
              ))}
            </ol>
          </>
        ) : (
          <Warmup want="pools" pools={0} />
        )}
      </div>
    </div>
  );
}
