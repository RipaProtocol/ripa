import type { Metadata } from "next";
import { getStatus } from "@/lib/data";
import { ago, int, units } from "@/lib/format";
import { PageHead } from "@/components/PageHead";
import { Live } from "@/components/Live";

export const metadata: Metadata = { title: "Status", description: "Whether Ripa's engine is reading the chain, its keeper, and any alert." };

const STAGES: [string, string][] = [
  ["head", "Reading new blocks"],
  ["prices", "Dollar prices"],
  ["activity", "Counting swaps"],
  ["census", "Checking pools"],
  ["history", "Pool history"],
  ["strategies", "Strategies"],
  ["vaults", "Vaults"],
  ["keeper", "Keeper"],
  ["token", "Token"],
];

export default async function Status() {
  const { status, body: s } = await getStatus();
  return (
    <div className="page" data-crop="e">
      <Live kinds={["block"]} every={15_000} />
      <div className="wrap">
        <PageHead eyebrow="Status" title={<>Is it <em>running?</em></>} lead="What the engine is doing right now: reading the chain, checking pools, building strategies, and the keeper that runs rebalances." />
        {!s ? (
          <div className="empty"><span className="lab">No answer</span><h3>The engine is not answering.</h3><p>{status === 0 ? "The site cannot reach the engine just now. Vaults keep working on chain without it: deposits, withdrawals and rebalances do not need it." : `The engine answered with an error (${status}).`}</p></div>
        ) : (
          <>
            <div className="stats rv">
              <div><div className="lab">Latest block</div><div className="v">{int(s.head)}</div><div className="s">read {ago(s.headAgeSeconds)}</div></div>
              <div><div className="lab">Pools listed</div><div className="v">{int(s.census.listed)}</div><div className="s">checked {s.census.at ? ago(Math.floor(Date.now() / 1000) - s.census.at) : "not yet"}</div></div>
              <div><div className="lab">Live strategies</div><div className="v">{int(s.strategies.n)}</div><div className="s">{int(s.strategyVersions)} versions kept</div></div>
              <div><div className="lab">Vaults</div><div className={s.vaults.enabled ? "v" : "v sm"}>{s.vaults.enabled ? int(s.vaults.count) : "Open with the contracts"}</div><div className="s">{s.vaults.enabled ? `${int(s.vaults.routers)} fee routers` : "not live on Robinhood Chain yet"}</div></div>
            </div>
            <div className="cols">
              <div className="panel rv">
                <div className="panel-h"><h2>The engine</h2><span className="lab">Version {s.version}</span></div>
                {STAGES.map(([k, label]) => {
                  const e = s.errors[k];
                  const at = s.stages[k];
                  return (
                    <div className="row" key={k}>
                      <span className="k"><span className={`dot ${e ? "err" : at !== undefined && at < 300 ? "ok" : "warn"}`}></span>{label}</span>
                      <span className="v">{e ? e.message.slice(0, 80) : at !== undefined ? ago(at) : "not run yet"}</span>
                    </div>
                  );
                })}
                <p className="note">Up {ago(s.uptimeSeconds).replace(" ago", "")}. Vaults keep working on chain without the engine: deposits, withdrawals and rebalances do not need it.</p>
              </div>
              <div>
                <div className="panel rv" style={{ ["--d" as string]: ".08s" }}>
                  <h2>Keeper</h2>
                  <div className="row"><span className="k">Mode</span><span className="v">{s.keeper.mode}</span></div>
                  <p className="note" style={{ color: "var(--ink-2)", fontSize: 14.5 }}>{s.keeper.why}</p>
                  {s.keeper.balanceWei ? <div className="row"><span className="k">Gas</span><span className="v">{units(s.keeper.balanceWei, 18)} ETH</span></div> : null}
                  <p className="note">Anyone can run a vault&apos;s rebalance once its rules say it is due, and keep a small tip: the keeper is a convenience, not a dependency.</p>
                </div>
                <div className="panel rv" style={{ ["--d" as string]: ".14s" }}>
                  <h2>Alerts</h2>
                  {s.alerts.length ? s.alerts.map((a) => (
                    <div className="row" key={a.key}><span className="k"><span className={`dot ${a.level === "error" ? "err" : "warn"}`}></span>{a.level}</span><span className="v" style={{ textAlign: "right" }}>{a.message}</span></div>
                  )) : <p className="msg"><span className="dot ok"></span>None. Everything is running.</p>}
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
