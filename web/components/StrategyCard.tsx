// One strategy as a card, as the design lays it out: the pair and kind, the range over its backtest, the banks now,
// the fees, the loss from price moves and the result against holding over 30 days (or the longest window read), the
// plain reason, what its vault holds (or what its pool traded today, before a vault is open), and the way in.
import Link from "next/link";
import type { Strategy, VaultView } from "@/lib/types";
import { pctBps, price, usdShort } from "@/lib/format";
import { MiniRange, type Tick } from "./MiniRange";
import { RangeBar } from "./Spark";
import { spanDays, windowWords } from "@/lib/chart";

export function windowOf(s: Strategy) {
  const b = s.backtests;
  return b["30"] ?? b["7"] ?? b["90"] ?? b["180"] ?? null;
}

export function StrategyCard({ s, vault, hours, traded, open = false, place }: { s: Strategy; vault?: VaultView | null; hours?: Tick[]; traded?: string | null; open?: boolean; place?: number }) {
  const bt = windowOf(s);
  const [pool, preset] = s.id.split(":");
  const days = bt ? windowWords(spanDays(bt)) : "backtest";
  return (
    <article className={`card${place ? " placed" : ""}`}>
      {place ? <div className="place"><span>{`0${place}`}</span>Ranked {place} of all live strategies</div> : null}
      <div className="card-top">
        <Link className={`pair${s.pair.length + s.name.length > 22 ? " long" : ""}`} href={`/strategies/${pool}/${preset}`}>
          {s.base}
          <small> / {s.quote}</small>
        </Link>
        <div className="kind">{s.name}</div>
      </div>
      <MiniRange points={s.points ?? []} hours={hours} />
      <div className="rng">
        <span>Range</span>
        <span>
          {price(s.range.lowerPrice)} to {price(s.range.upperPrice)}
        </span>
      </div>
      <div className="rng-bar">
        <RangeBar lower={Number(s.range.lowerPrice)} upper={Number(s.range.upperPrice)} price={Number(s.range.price)} />
        <span>Price {price(s.range.price)}</span>
      </div>
      <div className="fees">
        <div className="k">Fees earned, last {days}</div>
        <div className="v">{bt ? pctBps(bt.feesBps) : ""}</div>
      </div>
      <div className="row">
        <span className="k">{bt && bt.lossBps > 0 ? "Gain from price moves" : "Loss from price moves"}</span>
        <span className="v">{bt ? pctBps(bt.lossBps) : ""}</span>
      </div>
      <div className="row">
        <span className="k">Result against holding</span>
        <span className={`v${bt && bt.netBps > 0 ? " pos" : ""}`}>{bt ? pctBps(bt.netBps) : ""}</span>
      </div>
      <p className="why">{s.reason}</p>
      <div className="card-foot">
        {vault ? (
          <div className="tvl">
            <span>In vault</span>
            {usdShort(vault.tvlUsd)}
          </div>
        ) : traded && Number(traded) > 0 ? (
          <div className="tvl">
            <span>Pool traded today</span>
            {usdShort(traded)}
          </div>
        ) : (
          <div className="tvl">
            <span>Vault</span>
            Opens with the first deposit
          </div>
        )}
        <Link className="dep" href={open ? `/deposit/${pool}/${preset}` : `/strategies/${pool}/${preset}`}>
          {open ? "Deposit" : "View strategy"}
        </Link>
      </div>
    </article>
  );
}
