import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getContracts, getStrategy, getTicks, getVaults, getVersions } from "@/lib/data";
import { RangeChart } from "@/components/RangeChart";
import { RangeBar } from "@/components/Spark";
import { spanDays, windowWords } from "@/lib/chart";
import { PageHead } from "@/components/PageHead";
import { date, int, pctBps, price, usdShort } from "@/lib/format";
import { MiniRange } from "@/components/MiniRange";
import { Boundary } from "@/components/Boundary";
import { DepositPanel } from "@/components/DepositPanel";
import { Live } from "@/components/Live";

export async function generateMetadata({ params }: { params: Promise<{ pool: string; preset: string }> }): Promise<Metadata> {
  const { pool, preset } = await params;
  const s = (await getStrategy(pool, preset)).body;
  return { title: s ? `${s.pair} ${s.name}` : "Strategy", description: s?.reason };
}

export default async function StrategyPage({ params }: { params: Promise<{ pool: string; preset: string }> }) {
  const { pool, preset } = await params;
  if (!/^0x[0-9a-fA-F]{40}([0-9a-fA-F]{24})?$/.test(pool) || !/^[0-4]$/.test(preset)) notFound();
  const [r, vaults, versions, contracts, ticks] = await Promise.all([getStrategy(pool, preset), getVaults(), getVersions(pool, preset), getContracts(), getTicks([pool])]);
  const s = r.body;
  if (!s) notFound();
  const vault = vaults.vaults.find((v) => v.strategy === s.id) ?? null;
  const windows = (["7", "30", "90", "180"] as const).filter((d) => s.backtests[d]);
  const pv = s.poolView;
  const bt = s.backtests["30"] ?? s.backtests["7"] ?? s.backtests["90"] ?? s.backtests["180"];
  // the chart: the same backtest hour by hour when the engine gives it, its daily points otherwise
  const hourly = s.hourly && s.hourly.length >= 8 ? s.hourly : null;
  return (
    <div className="page" data-crop="c">
      <Live kinds={["strategies", "vault"]} every={30_000} />
      <div className="wrap">
        <PageHead
          crumb={<><Link href="/strategies">Strategies</Link><span>/</span><Link href={`/pools/${s.pool}`}>{s.pair}{pv ? `, ${pv.feeText}` : ""}</Link></>}
          eyebrow={`${s.name}${s.rank ? ` · ranked ${s.rank}` : ""}`}
          title={<>{s.base} <em>/ {s.quote}</em></>}
          note={{ label: "Why this range", text: s.reason }}
        />

        <div className="stats rv">
          <div><div className="lab">Range now</div><div className="v sm">{price(s.range.lowerPrice)}<i>to</i>{price(s.range.upperPrice)}</div><div className="s">{`${s.quote} per ${s.base}, price ${price(s.range.price)}`}</div><div className="stat-bar"><RangeBar lower={Number(s.range.lowerPrice)} upper={Number(s.range.upperPrice)} price={Number(s.range.price)} /></div></div>
          {vault ? (
            <div><div className="lab">In the vault</div><div className="v">{usdShort(vault.tvlUsd)}</div><div className="s">{`${int(vault.rebalances)} rebalances so far`}</div></div>
          ) : bt ? (
            <div><div className="lab">Against holding</div><div className={`v${bt.netBps > 0 ? " pos" : ""}`}>{pctBps(bt.netBps)}</div><div className="s">{`backtest, the last ${windowWords(spanDays(bt))}`}</div></div>
          ) : (
            <div><div className="lab">Vault</div><div className="v sm">Opens with the first deposit</div></div>
          )}
          <div><div className="lab">Pool depth</div><div className="v">{pv ? usdShort(pv.depthUsd) : ""}</div><div className="s">within 2% of the price</div></div>
          <div><div className="lab">Traded today</div><div className="v">{pv ? usdShort(pv.volume24hUsd) : ""}</div><div className="s">{pv ? `${usdShort(pv.fees24hUsd)} paid in fees` : ""}</div></div>
        </div>

        <div className="cols">
          <div>
            <Boundary label="The backtest">
              <div className="panel rv">
                <div className="panel-h"><h2>Backtest on real history</h2><span className="lab">{s.quote} per {s.base}</span></div>
                {hourly ? (
                  <>
                    <RangeChart points={hourly} quote={`${s.quote} per ${s.base}`} tall />
                    <p className="note cap">The band is where the rules had the range at each hour of the test, and each mark above it is a rebalance. A vault opened now starts at {price(s.range.lowerPrice)} to {price(s.range.upperPrice)}.</p>
                  </>
                ) : (
                  <>
                    <div className="chart"><MiniRange points={s.points ?? []} hours={ticks.get(pool)} w={760} h={300} axes /></div>
                    <div className="legend"><span><i></i>Price</span><span className="lb"><i></i>The two banks, moved at each rebalance</span></div>
                  </>
                )}
                <div className="scroll-x" style={{ marginTop: 24 }}>
                  <table className="tbl">
                    <thead>
                      <tr><th>Window</th><th className="n">Fees earned</th><th className="n">Loss from price moves</th><th className="n">Against holding</th><th className="n hide-s">In range</th><th className="n hide-s">Rebalances</th></tr>
                    </thead>
                    <tbody>
                      {windows.map((d) => {
                        const b = s.backtests[d]!;
                        return (
                          <tr key={d}>
                            <td>{windowWords(spanDays(b))}</td>
                            <td className="n pos">{pctBps(b.feesBps)}</td>
                            <td className="n">{pctBps(b.lossBps)}</td>
                            <td className={`n${b.netBps > 0 ? " pos" : ""}`}>{pctBps(b.netBps)}</td>
                            <td className="n hide-s">{Math.round(b.inRange * 100)}%</td>
                            <td className="n hide-s">{b.rebalances}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="note">The backtest runs this strategy&apos;s own on-chain rules on the pool&apos;s hourly history with a $10,000 deposit, the cost of every rebalance swap included. Past results say nothing certain about future ones.</p>
              </div>
            </Boundary>
            <div className="panel rv">
              <div className="panel-h"><h2>Every version</h2><span className="lab">{versions.count || versions.versions.length} kept</span></div>
              <p className="note" style={{ marginTop: 0, marginBottom: 16 }}>A new version is written whenever the data changes what the strategy says. None is ever deleted.</p>
              <div className="versions">
                {versions.versions.map((v) => {
                  const b = v.body.backtests["30"] ?? v.body.backtests["7"];
                  return (
                    <div className="row" key={v.version}>
                      <span className="k">Version {v.version}</span>
                      <span className="when">{date(v.createdAt)}</span>
                      <span className="v">{price(v.body.range.lowerPrice)} to {price(v.body.range.upperPrice)}</span>
                      <span className="v">{b ? pctBps(b.netBps) : ""}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
          <div className="stick">
            <Boundary label="The deposit">
              <DepositPanel strategy={s} vault={vault} factory={contracts?.factory ?? null} />
            </Boundary>
            {vault ? (
              <div className="panel rv">
                <div className="k">The vault</div>
                <p className="addr" style={{ marginTop: 8 }}>{vault.address}</p>
                <div className="row"><span className="k">Rebalance</span><span className="v">{vault.readiness.text}</span></div>
                <div className="row"><span className="k">Fees earned</span><span className="v pos">{usdShort(vault.feesUsd)}</span></div>
                <div className="row"><span className="k">New deposits</span><span className="v">{vault.depositsPaused ? "paused by the guardian" : "open"}</span></div>
                <p className="note">Withdrawals are never paused. Anyone can run a ready rebalance and keep a small tip from the fees it collects.</p>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
