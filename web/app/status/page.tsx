import type { Metadata } from "next";
import type { History, WorkKind } from "@/lib/types";
import { getHistory, getStatus } from "@/lib/data";
import { ago, int, shortAddr, units } from "@/lib/format";
import { dayLabel, hourLabel } from "@/lib/chart";
import { EXPLORER_ADDRESS, EXPLORER_TX } from "@/lib/chain";
import { PageHead } from "@/components/PageHead";
import { Live } from "@/components/Live";
import { Tips, Windows } from "@/components/ChartFx";
import { DayBars, Lines, UptimeBars, daySlots, short, upPct, type LineSeries } from "@/components/StatusCharts";

export const metadata: Metadata = { title: "Status", description: "Whether Ripa's engine is reading the chain, and its record: uptime per part, speed, the keeper's on-chain work and the chain covered." };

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
const LABELS = Object.fromEntries(STAGES);
// pools are checked every ten minutes; everything else runs every few seconds
const FRESH: Record<string, number> = { census: 1500 };

const WORK: { key: WorkKind; label: string; one: string; what: string }[] = [
  { key: "rebalance", label: "Rebalances", one: "Rebalance", what: "A vault's range moved by its rules" },
  { key: "compound", label: "Compounds", one: "Compound", what: "A vault's fees added back to its position" },
  { key: "record", label: "Price records", one: "Price record", what: "A v4 vault's reading of its pool's price" },
  { key: "sweep", label: "Fee sweeps", one: "Fee sweep", what: "Fees passed on to the pot and the router" },
  { key: "burn", label: "Burns", one: "Burn", what: "$RIPA bought back and burned" },
];
const ONE = Object.fromEntries(WORK.map((w) => [w.key, w.one]));

const DAY = 86_400;
const stamp = (t: number) => `${hourLabel(t).replace(/:00$/, "")}:${String(new Date(t * 1000).getUTCMinutes()).padStart(2, "0")} UTC`;

const RESPONSE: LineSeries[] = [
  { key: "p50", label: "Typical (half of requests)", cls: "a", at: (h) => h.p50 },
  { key: "p95", label: "Slow (95 in 100 are faster)", cls: "b", at: (h) => h.p95 },
];
const LAG: LineSeries[] = [
  { key: "lag", label: "Average", cls: "a", at: (h) => h.lag },
  { key: "max", label: "Longest in the hour", cls: "b", at: (h) => h.lagMax },
];

function Speed({ hours, since }: { hours: History["speed"]["hours"]; since: number | null }) {
  const timed = hours.filter((h) => h.p50 !== null);
  const lagged = hours.filter((h) => h.lag !== null);
  const lastT = timed[timed.length - 1];
  const lastL = lagged[lagged.length - 1];
  const wait = since ? `Collecting since ${stamp(since)}.` : "Collecting from the engine's next minute.";
  return (
    <div className="lc-grid">
      <div>
        <div className="lc-h">
          <span className="lab">API response time</span>
          <div className="lg">
            <span><i className="sw a"></i>Typical{lastT ? <b>{lastT.p50!.toFixed(lastT.p50! < 10 ? 1 : 0)} ms</b> : null}</span>
            <span><i className="sw b"></i>Slow{lastT ? <b>{lastT.p95!.toFixed(lastT.p95! < 10 ? 1 : 0)} ms</b> : null}</span>
          </div>
        </div>
        {timed.length ? <Lines hours={hours} series={RESPONSE} unit="ms" name="API response time" /> : <p className="note wait">{wait} The first requests draw the line.</p>}
        <p className="note">How long the engine takes to answer one request, measured on every request and kept by the hour. Typical is the middle request; slow is the one 95 in 100 are faster than.</p>
      </div>
      <div>
        <div className="lc-h">
          <span className="lab">Behind the chain</span>
          <div className="lg">
            <span><i className="sw a"></i>Average{lastL ? <b>{lastL.lag!.toFixed(1)} s</b> : null}</span>
            <span><i className="sw b"></i>Longest{lastL ? <b>{int(lastL.lagMax)} s</b> : null}</span>
          </div>
        </div>
        {lagged.length ? <Lines hours={hours} series={LAG} unit="s" digits={0} name="Seconds behind the chain" /> : <p className="note wait">{wait}</p>}
        <p className="note">The age of the engine&apos;s latest reading of the chain&apos;s head, noted once a minute. It reads the head every few seconds, so a few seconds is normal.</p>
      </div>
    </div>
  );
}

export default async function Status() {
  const [{ status, body: s }, h] = await Promise.all([getStatus(), getHistory()]);
  const now = h?.at ?? Math.floor(Date.now() / 1000);
  const today = Math.floor(now / DAY) * DAY;
  const hours = h?.speed.hours ?? [];
  // the keeper's days: nothing before its first send, a zero on a day it sent nothing
  const workFrom = h?.work.since ? Math.floor(h.work.since / DAY) * DAY : null;
  const workSlots = workFrom === null ? 7 : Math.max(7, Math.min(30, (today - workFrom) / DAY + 1));
  const workBy = new Map((h?.work.days ?? []).map((d) => [d.day, d]));
  const workRows = (k: WorkKind) => {
    const rows: { day: number; v: number }[] = [];
    if (workFrom !== null) for (let d = workFrom; d <= today; d += DAY) rows.push({ day: d, v: workBy.get(d)?.[k] ?? 0 });
    return daySlots(rows, today, workSlots, (r) => r.v);
  };
  const cover = h?.coverage.days ?? [];
  const sum = (pick: (c: History["coverage"]["days"][number]) => number | null) => cover.reduce((a, c) => a + (pick(c) ?? 0), 0);
  const COVER: { label: string; name: string; pick: (c: History["coverage"]["days"][number]) => number | null; note: string }[] = [
    { label: "Blocks read", name: "Blocks", pick: (c) => c.blocks, note: "Every block of the day, read for new pools and swaps." },
    { label: "Swaps counted", name: "Swaps", pick: (c) => c.swaps, note: "Across every Uniswap pool on the chain, to see which pools trade." },
    { label: "New pools found", name: "New pools", pick: (c) => c.pools, note: "Pools opened that day. Each is checked before it can be listed." },
  ];
  return (
    <div className="page" data-crop="e">
      <Live kinds={["block"]} every={15_000} />
      <div className="wrap">
        <PageHead eyebrow="Status" title={<>Is it <em>running?</em></>} lead="What the engine is doing right now, and its record: how much of the time each part ran, how fast it answers, what the keeper sent on chain and how much of the chain it has read." />
        {!s ? (
          <div className="empty"><span className="lab">No answer</span><h3>The engine is not answering.</h3><p>{status === 0 ? "The site cannot reach the engine just now. Vaults keep working on chain without it: deposits, withdrawals and rebalances do not need it." : `The engine answered with an error (${status}).`}</p></div>
        ) : (
          <Tips>
            <div className="stats rv">
              <div><div className="lab">Uptime, {h?.days ?? 30} days</div><div className={h?.uptime.overall != null ? "v" : "v sm"}>{h?.uptime.overall != null ? upPct(h.uptime.overall) : "Starts with the record"}</div><div className="s">{h?.since ? `all parts, noted every minute since ${dayLabel(h.since)}` : "noted every minute from now on"}</div></div>
              <div><div className="lab">Latest block</div><div className="v">{int(s.head)}</div><div className="s">read {ago(s.headAgeSeconds)}</div></div>
              <div><div className="lab">Pools listed</div><div className="v">{int(s.census.listed)}</div><div className="s">checked {s.census.at ? ago(Math.floor(Date.now() / 1000) - s.census.at) : "not yet"}</div></div>
              <div><div className="lab">Live strategies</div><div className="v">{int(s.strategies.n)}</div><div className="s">{int(s.strategyVersions)} versions kept</div></div>
            </div>

            <div className="panel rv" id="uptime">
              <div className="panel-h"><h2>Uptime</h2><span className="lab">{h?.since ? `Since ${stamp(h.since)}` : "Last 30 days"}</span></div>
              {h ? (
                <>
                  <UptimeBars parts={h.uptime.parts} labels={LABELS} />
                  <p className="note">A part is on time in a minute when its last good run is recent. A day is green with at most 7 minutes not on time, which is 99.5% of a whole day, and amber up to 72. {h.since ? `The record began ${stamp(h.since)}; the days before it are shown as no data.` : "The record begins with the engine's next minute; until then every day is shown as no data."}</p>
                </>
              ) : (
                <p className="msg">This engine does not serve a record yet. What it is doing right now is below.</p>
              )}
            </div>

            <div className="cols st-now">
              <div className="panel rv">
                <div className="panel-h"><h2>Right now</h2><span className="lab">Version {s.version}</span></div>
                {STAGES.map(([k, label]) => {
                  const e = s.errors[k];
                  const at = s.stages[k];
                  return (
                    <div className="row" key={k}>
                      <span className="k"><span className={`dot ${e ? "err" : at !== undefined && at < (FRESH[k] ?? 300) ? "ok" : "warn"}`}></span>{label}</span>
                      <span className="v">{e ? e.message.slice(0, 80) : at !== undefined ? ago(at) : "not run yet"}</span>
                    </div>
                  );
                })}
                <p className="note">Up {ago(s.uptimeSeconds).replace(" ago", "")} since its last start. Vaults keep working on chain without the engine: deposits, withdrawals and rebalances do not need it.</p>
              </div>
              <div>
                <div className="panel rv" style={{ ["--d" as string]: ".08s" }}>
                  <h2>Keeper</h2>
                  <div className="row"><span className="k">Mode</span><span className="v">{s.keeper.mode}</span></div>
                  {s.keeper.balanceWei ? <div className="row"><span className="k">Gas</span><span className="v">{units(s.keeper.balanceWei, 18)} ETH</span></div> : null}
                  <div className="row"><span className="k">Vaults</span><span className="v">{s.vaults.enabled ? `${int(s.vaults.count)}, ${int(s.vaults.routers)} fee ${s.vaults.routers === 1 ? "router" : "routers"}` : "open with the contracts"}</span></div>
                  <p className="note" style={{ color: "var(--ink-2)", fontSize: 14.5 }}>{s.keeper.why}</p>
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

            {h ? (
              <>
                <div className="panel rv" id="speed">
                  <Windows labels={["24 hours", "7 days"]} head={<h2>Speed</h2>} first={<Speed hours={hours.slice(-24)} since={h.since} />} second={<Speed hours={hours} since={h.since} />} />
                </div>

                <div className="panel rv" id="work">
                  <div className="panel-h"><h2>On-chain work</h2><span className="lab">{h.work.since ? `Sent by the keeper since ${dayLabel(h.work.since)}` : "Sent by the keeper"}</span></div>
                  <div className="wk">
                    {WORK.map((w) => (
                      <div key={w.key}>
                        <div className="lab">{w.label}</div>
                        <div className="wk-v">{int(h.work.totals[w.key])}</div>
                        <DayBars days={workRows(w.key)} unit="" name={w.label} />
                        <p className="wk-s">{w.what}</p>
                      </div>
                    ))}
                  </div>
                  {h.work.recent.length ? (
                    <>
                      <div className="sub-h"><span className="lab">Latest transactions</span>{h.work.totals.failed ? <span className="lab">{int(h.work.totals.failed)} of {int(h.work.totals.failed + WORK.reduce((a, w) => a + h.work.totals[w.key], 0))} sends reverted</span> : null}</div>
                      <div className="scroll-x">
                        <table className="tbl txs">
                          <thead><tr><th className="hide-s">When (UTC)</th><th>Work</th><th className="hide-s">Contract</th><th>Result</th><th className="n"><span className="hide-s">Transaction</span><span className="show-s">Link</span></th></tr></thead>
                          <tbody>
                            {h.work.recent.map((r, i) => (
                              <tr key={`${r.at}-${i}`}>
                                <td className="mono hide-s">{stamp(r.at).replace(" UTC", "")}</td>
                                <td>{ONE[r.kind] ?? r.job}<span className="show-s when">{stamp(r.at)}</span></td>
                                <td className="hide-s"><a className="addr" href={EXPLORER_ADDRESS + r.target} target="_blank" rel="noopener">{shortAddr(r.target)}</a></td>
                                <td><span className={`dot ${r.outcome === "sent" ? "ok" : "err"}`}></span>{r.outcome === "sent" ? "Confirmed" : "Reverted"}</td>
                                <td className="n">{r.tx ? <a className="pos" href={EXPLORER_TX + r.tx} target="_blank" rel="noopener"><span className="hide-s">{shortAddr(r.tx)}</span><span className="show-s">View</span> ↗</a> : "none"}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  ) : (
                    <p className="note wait">The keeper has not sent a transaction yet. Each one is listed here with its link as soon as it is confirmed.</p>
                  )}
                </div>

                <div className="panel rv" id="coverage">
                  <div className="panel-h"><h2>Chain coverage</h2><span className="lab">Per day, last {cover.length || 14} days</span></div>
                  {cover.length ? (
                    <div className="cv">
                      {COVER.map((c) => (
                        <div key={c.label}>
                          <div className="lab">{c.label}</div>
                          <div className="wk-v">{short(sum(c.pick))}</div>
                          <DayBars days={daySlots(cover, today, 14, c.pick)} unit="" name={c.name} tall />
                          <p className="wk-s">{c.note}</p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="note wait">The first day is being counted. It is drawn here within ten minutes of the engine&apos;s start.</p>
                  )}
                  <p className="note">By the day the blocks were produced (UTC). Today&apos;s bar is the day so far. A day the swap count only partly reaches has no swap figure.</p>
                </div>
              </>
            ) : null}
          </Tips>
        )}
      </div>
    </div>
  );
}
