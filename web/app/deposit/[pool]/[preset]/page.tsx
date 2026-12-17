import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getContracts, getStrategy, getTicks, getVaults } from "@/lib/data";
import { PageHead } from "@/components/PageHead";
import { pctBps, price } from "@/lib/format";
import { DepositPanel } from "@/components/DepositPanel";
import { spanDays, windowWords } from "@/lib/chart";
import { RangeChart } from "@/components/RangeChart";
import { MiniRange } from "@/components/MiniRange";
import { Boundary } from "@/components/Boundary";

export const metadata: Metadata = { title: "Deposit" };

export default async function DepositPage({ params }: { params: Promise<{ pool: string; preset: string }> }) {
  const { pool, preset } = await params;
  if (!/^0x[0-9a-fA-F]{40}([0-9a-fA-F]{24})?$/.test(pool) || !/^[0-4]$/.test(preset)) notFound();
  const [r, vaults, contracts, ticks] = await Promise.all([getStrategy(pool, preset), getVaults(), getContracts(), getTicks([pool])]);
  const s = r.body;
  if (!s) notFound();
  const vault = vaults.vaults.find((v) => v.strategy === s.id) ?? null;
  const bt = s.backtests["30"] ?? s.backtests["7"];
  return (
    <div className="page" data-crop="d">
      <div className="wrap">
        <PageHead
          crumb={<><Link href="/strategies">Strategies</Link><span>/</span><Link href={`/strategies/${pool}/${preset}`}>{s.pair} · {s.name}</Link></>}
          eyebrow="Deposit"
          title={<>{s.base} <em>/ {s.quote}</em></>}
          note={{ label: "Why this range", text: s.reason }}
        />
        <div className="cols">
          <div className="panel rv">
            <div className="panel-h"><h2>Where your deposit will sit</h2><span className="lab">{s.name}</span></div>
            {s.hourly && s.hourly.length >= 8 ? <div style={{ marginBottom: 22 }}><RangeChart points={s.hourly} quote={`${s.quote} per ${s.base}`} results={false} tall /></div> : <div className="chart" style={{ marginBottom: 22 }}><MiniRange points={s.points ?? []} hours={ticks.get(pool)} w={760} h={300} axes /></div>}
            <div className="row"><span className="k">Range now</span><span className="v">{price(s.range.lowerPrice)} to {price(s.range.upperPrice)} {s.quote}</span></div>
            <div className="row"><span className="k">Price now</span><span className="v">{price(s.range.price)} {s.quote}</span></div>
            {bt ? (
              <>
                <div className="row"><span className="k">Fees earned, last {windowWords(spanDays(bt))}</span><span className="v pos">{pctBps(bt.feesBps)}</span></div>
                <div className="row"><span className="k">{bt.lossBps > 0 ? "Gain" : "Loss"} from price moves</span><span className="v">{pctBps(bt.lossBps)}</span></div>
                <div className="row"><span className="k">Against holding</span><span className={`v${bt.netBps > 0 ? " pos" : ""}`}>{pctBps(bt.netBps)}</span></div>
              </>
            ) : null}
            <p className="note">Withdraw any time, in both tokens or one. Nobody can pause a withdrawal or move your deposit.</p>
          </div>
          <Boundary label="The deposit">
            <DepositPanel strategy={s} vault={vault} factory={contracts?.factory ?? null} />
          </Boundary>
        </div>
      </div>
    </div>
  );
}
