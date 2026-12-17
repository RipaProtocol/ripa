import type { Metadata } from "next";
import Link from "next/link";
import { getContracts, getFeeFunded, getPoolHours, getPools } from "@/lib/data";
import { shortAddr, usdShort } from "@/lib/format";
import { PageHead } from "@/components/PageHead";
import { FeeSetup } from "@/components/FeeSetup";
import { DepthFigure } from "@/components/DepthFigure";
import { Boundary } from "@/components/Boundary";

export const metadata: Metadata = { title: "Fee-funded liquidity", description: "Any token can point its creator fees into a Ripa fee router that keeps liquidity around its price, for good." };

export default async function FeeFunded() {
  const [ff, contracts, { pools }] = await Promise.all([getFeeFunded(), getContracts(), getPools()]);
  // the figure is drawn on a real pool's hours: the busiest pool priced in ETH, as a launched token's pool is
  const pool = pools.filter((p) => p.quote.symbol === "WETH" || p.quote.symbol === "ETH").sort((a, b) => Number(b.volume24hUsd) - Number(a.volume24hUsd))[0] ?? pools[0];
  const hours = pool ? (await getPoolHours(pool.id, 4)).hours.map((h) => ({ t: h.t, close: h.close, volumeUsd: Number(h.volumeUsd) })) : [];
  const live = ff.routers.filter((r) => r.stageCode > 0);
  return (
    <div className="page" data-crop="g">
      <div className="wrap">
        <PageHead eyebrow="Fee-funded liquidity" title={<>Any token can fund <em>its own depth.</em></>} lead="A token's creator fees go to a fee router. While the token is on its launch curve the router saves; once it has a pool, the router keeps a range of liquidity around its price, and every new fee adds to it. Nobody can take that liquidity out." />
        <div className="cols even">
          <div className="panel rv">
            <div className="panel-h"><h2>How it works</h2><span className="lab">Fixed on chain</span></div>
            <div className="row"><span className="k">On the launch curve</span><span className="v">fees are saved in the router</span></div>
            <div className="row"><span className="k">After graduation</span><span className="v">the router opens its vault in the token&apos;s pool</span></div>
            <div className="row"><span className="k">Each step</span><span className="v">at most every 30 minutes</span></div>
            <div className="row"><span className="k">Each step&apos;s size</span><span className="v">up to a tenth of the pool&apos;s ETH depth</span></div>
            <div className="row"><span className="k">The range</span><span className="v">bids under the price, then both sides</span></div>
            <div className="row"><span className="k">Running a step</span><span className="v">anyone can, the keeper does on a schedule</span></div>
            <div className="row"><span className="k">Taking it out</span><span className="v">not possible, for anyone</span></div>
            <p className="note">The vault never swaps: ETH on its own sits as bids just under the price, and once the vault holds the token too it places both around the price. It follows the same on-chain checks as every Ripa vault, so a pushed price cannot place it.</p>
          </div>
          <FeeSetup routerFactory={contracts?.routerFactory ?? null} />
        </div>
        {live.length ? (
          <>
            <div className="sub rv">
              <div className="eyebrow">Live</div>
              <h2>Tokens <em>using it.</em></h2>
            </div>
            <div className="panel tblp rv">
              <div className="scroll-x">
                <table className="tbl">
                  <thead><tr><th>Token</th><th>Stage</th><th className="n">Liquidity added</th><th className="n hide-s">Saved</th></tr></thead>
                  <tbody>
                    {live.map((r) => {
                      const t = r.token as { address: string; symbol?: string } | null;
                      return (
                        <tr key={r.router}>
                          <td><Link href={`/fee-funded/${t?.address ?? r.router}`} className="pairc">{t?.symbol ?? shortAddr(t?.address)}</Link></td>
                          <td>{r.stage}</td>
                          <td className="n">{usdShort(r.addedUsd ?? 0)}</td>
                          <td className="n hide-s">{usdShort(r.savedUsd ?? 0)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        ) : null}
        <div className="sub rv">
          <div className="eyebrow">The idea</div>
          <h2>Depth that grows <em>with every trade.</em></h2>
        </div>
        <div className="ff wide">
          <div className="ff-fig rv">
            <Boundary label="The figure">
              {pool && hours.length >= 12 ? <DepthFigure pair={pool.pair} quote={`${pool.quote.symbol} per ${pool.base.symbol}`} hours={hours} /> : <div className="fig-wait"><span className="lab">Reading the pool</span><p>The figure is drawn on a real pool&apos;s hours, and appears here once the engine has read half a day of them.</p></div>}
            </Boundary>
          </div>
          <div className="ff-list rv" style={{ marginTop: 0, ["--d" as string]: ".08s" }}>
            <div className="ff-item"><h3>Point the fees once</h3><p>Name the router as the place creator fees go. While the token is on its launch curve, the router saves.</p></div>
            <div className="ff-item"><h3>Liquidity follows price</h3><p>Once the token has its pool, the savings and every new fee go into a vault that keeps a range around the price.</p></div>
            <div className="ff-item"><h3>It stays in the pool</h3><p>The router has no withdraw function and no owner over the money, so the depth stays where traders need it.</p></div>
            <div className="ff-item"><h3>$RIPA uses it first</h3><p>The token&apos;s own liquidity runs through a fee router, the same one any other token can create.</p></div>
          </div>
        </div>
      </div>
    </div>
  );
}
