"use client";
// Practice mode: a simulator on the pools' real hours. Pick a pool, one of the rules, a practice balance and how far
// back to start, and the engine replays the rule on what the pool really traded: the same range, the same
// rebalances, the fees the pool really paid. It answers as you change anything. A run can be kept, and then it goes
// on with every new hour; kept runs live in this browser only. No wallet, no money.
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { pctBps, price as fmtPrice, usd, usdShort } from "@/lib/format";
import { hourLabel, windowWords } from "@/lib/chart";
import type { Point } from "@/lib/types";
import { RangeChart } from "./RangeChart";
import { Spark } from "./Spark";

export interface PracticePool {
  id: string;
  pair: string;
  base: string;
  quote: string;
  fee: string;
  volume: number;
  /** when the history the engine holds for this pool starts, unix seconds */
  from: number | null;
  /** the rules that can run on it */
  presets: number[];
}

export interface PracticeRule {
  id: number;
  name: string;
  blurb: string;
}

interface Pos {
  key: string;
  pool: string;
  presetId: number;
  pair: string;
  name: string;
  cents: string;
  start: number;
}

interface Result {
  ready: boolean;
  reason?: string;
  error?: string;
  days?: number;
  from?: number;
  to?: number;
  feesBps?: number;
  lossBps?: number;
  netBps?: number;
  inRange?: number;
  rebalances?: number;
  points?: Point[];
}

const KEY = "ripa-practice-v1";
const load = (): Pos[] => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(v) ? v.filter((p) => p && typeof p.pool === "string" && typeof p.start === "number") : [];
  } catch {
    return [];
  }
};
const save = (p: Pos[]) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
    window.dispatchEvent(new Event("ripa-practice"));
  } catch {}
};

const BALANCES = [1000, 10_000, 100_000];
const money = (cents: bigint, bps: number | undefined) => {
  const v = Number((cents * BigInt(Math.round(bps ?? 0))) / 10_000n) / 100;
  return `${v < 0 ? "−" : "+"}${usd(Math.abs(v))}`;
};

function useRun(pool: string, preset: number, start: number, tick: number) {
  const [res, setRes] = useState<{ key: string; r: Result } | null>(null);
  const key = `${pool}|${preset}|${start}`;
  useEffect(() => {
    if (!pool) return;
    let live = true;
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/engine/practice?pool=${pool}&preset=${preset}&from=${start}`);
        const j = (await r.json()) as Result;
        if (live) setRes({ key, r: r.ok ? j : { ready: false, reason: j.error ?? "The engine could not run this one." } });
      } catch {
        if (live) setRes({ key, r: { ready: false, reason: "The engine did not answer. Try again in a moment." } });
      }
    }, 160);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [key, pool, preset, start, tick]);
  return { r: res?.r ?? null, fresh: res?.key === key };
}

export function Practice({ pools, rules, sparks, initial, now }: { pools: PracticePool[]; rules: PracticeRule[]; sparks: Record<string, number[]>; initial?: { pool: string; preset: number }; now: number }) {
  const first = pools.find((p) => p.id === initial?.pool) ?? pools[0]!;
  const [poolId, setPoolId] = useState(first.id);
  const pool = pools.find((p) => p.id === poolId) ?? first;
  const [preset, setPreset] = useState(initial && first.presets.includes(initial.preset) ? initial.preset : first.presets[0] ?? 0);
  const [amount, setAmount] = useState("10000");
  // how far back the run starts, in hours; the pool's own history is the limit
  const maxBack = Math.max(1, Math.min(24 * 180, Math.floor((now - (pool.from ?? now - 86_400)) / 3600) - 12));
  const [back, setBack] = useState(Math.min(72, maxBack));
  const [list, setList] = useState<Pos[]>([]);
  const [q, setQ] = useState("");
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => setList(load()), 0);
    const i = setInterval(() => setTick((n) => n + 1), 60_000);
    return () => {
      clearTimeout(t);
      clearInterval(i);
    };
  }, []);

  const hoursBack = Math.min(back, maxBack);
  const start = Math.floor(now / 3600) * 3600 - hoursBack * 3600;
  const rule = pool.presets.includes(preset) ? preset : pool.presets[0] ?? 0;
  const { r, fresh } = useRun(pool.id, rule, start, tick);
  const cents = useMemo(() => {
    const n = Math.round(Number(amount.replace(/,/g, "")) * 100);
    return isFinite(n) && n > 0 && n <= 1_000_000_000 ? BigInt(n) : null;
  }, [amount]);
  const ruleName = rules.find((x) => x.id === rule)?.name ?? "";
  const blurb = rules.find((x) => x.id === rule)?.blurb ?? "";

  const keep = () => {
    if (!cents) return;
    const next = [{ key: `${pool.id}:${rule}:${start}:${Math.random().toString(36).slice(2, 7)}`, pool: pool.id, presetId: rule, pair: pool.pair, name: ruleName, cents: cents.toString(), start }, ...list].slice(0, 12);
    setList(next);
    save(next);
  };
  const remove = (k: string) => {
    const next = list.filter((p) => p.key !== k);
    setList(next);
    save(next);
  };
  const open = (p: Pos) => {
    const target = pools.find((x) => x.id === p.pool);
    if (!target) return;
    setPoolId(p.pool);
    setPreset(p.presetId);
    setAmount(String(Number(p.cents) / 100));
    setBack(Math.max(1, Math.round((now - p.start) / 3600)));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const needle = q.trim().toLowerCase();
  const shownPools = pools.filter((p) => !needle || p.pair.toLowerCase().includes(needle)).slice(0, 60);
  const pts = r?.ready ? r.points ?? [] : [];
  const marks = [1, 24, 72, 168].filter((h) => h < maxBack);

  return (
    <div className="sim">
      <div className="sim-grid">
        <div className="panel sim-set">
          <div className="panel-h"><h2>Set it up</h2><span className="lab">No wallet needed</span></div>
          <div className="field">
            <label htmlFor="pr-q">Pool</label>
            <label className="search wide">
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M7 12.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM11 11l3.5 3.5" /></svg>
              <input id="pr-q" type="search" placeholder="Search a pair" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
            <div className="picklist" role="listbox" aria-label="Pool">
              {shownPools.map((p) => (
                <button type="button" key={p.id} role="option" aria-selected={p.id === pool.id} onClick={() => (setPoolId(p.id), setQ(""))}>
                  <span className="pn">{p.base}<small>/ {p.quote}</small></span>
                  <span className="pf">{p.fee}</span>
                  <Spark closes={sparks[p.id]} w={72} h={22} />
                  <span className="pv">{usdShort(p.volume)}</span>
                </button>
              ))}
              {shownPools.length ? null : <p className="hint">No pool matches that.</p>}
            </div>
          </div>
          <div className="field">
            <label>Rule</label>
            <div className="seg full" role="group" aria-label="Rule">
              {rules.filter((x) => pool.presets.includes(x.id)).map((x) => (
                <button type="button" key={x.id} aria-pressed={rule === x.id} onClick={() => setPreset(x.id)}>{x.name}</button>
              ))}
            </div>
            <p className="hint">{blurb}</p>
          </div>
          <div className="field">
            <label htmlFor="pr-a">Practice balance</label>
            <div className="inp"><span>$</span><input id="pr-a" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={!cents} />
              {BALANCES.map((b) => <button type="button" key={b} onClick={() => setAmount(String(b))}>{usdShort(b).replace("$", "")}</button>)}
            </div>
          </div>
          <div className="field">
            <label htmlFor="pr-b">Start <b>{hoursBack < 48 ? `${hoursBack} hour${hoursBack === 1 ? "" : "s"} ago` : `${(hoursBack / 24).toFixed(hoursBack % 24 ? 1 : 0)} days ago`}</b></label>
            <input id="pr-b" className="slider" type="range" min={1} max={maxBack} step={1} value={hoursBack} onChange={(e) => setBack(Number(e.target.value))} style={{ ["--at" as string]: `${((hoursBack - 1) / Math.max(1, maxBack - 1)) * 100}%` }} />
            <div className="chips">
              {marks.map((h) => <button type="button" key={h} aria-pressed={hoursBack === h} onClick={() => setBack(h)}>{h < 24 ? "An hour" : h === 24 ? "A day" : h === 72 ? "3 days" : "A week"}</button>)}
              <button type="button" aria-pressed={hoursBack === maxBack} onClick={() => setBack(maxBack)}>All of it</button>
            </div>
            <p className="hint">{pool.from ? `The engine holds this pool's trading from ${hourLabel(pool.from)} UTC.` : "The engine has just started reading this pool."}</p>
          </div>
        </div>

        <div className={`panel sim-out${fresh ? "" : " busy"}`}>
          <div className="panel-h">
            <h2>{pool.base} <em>/ {pool.quote}</em></h2>
            <span className="lab">{ruleName} · {pool.fee}</span>
          </div>
          {r?.ready && cents ? (
            <>
              <div className="sim-nums">
                <div><div className="lab">Fees earned</div><div className="v pos">{money(cents, r.feesBps)}</div><div className="s">{pctBps(r.feesBps)} of the balance</div></div>
                <div><div className="lab">{(r.lossBps ?? 0) > 0 ? "Gain from price moves" : "Loss from price moves"}</div><div className="v">{money(cents, r.lossBps)}</div><div className="s">{pctBps(r.lossBps)} against holding</div></div>
                <div className="main"><div className="lab">Result against holding</div><div className={`v${(r.netBps ?? 0) > 0 ? " pos" : ""}`}>{money(cents, r.netBps)}</div><div className="s">{pctBps(r.netBps)}, fees and price moves together</div></div>
              </div>
              <RangeChart points={pts} quote={`${pool.quote} per ${pool.base}`} tall />
              <div className="sim-facts">
                <div><span className="k">Ran for</span><span className="v">{windowWords(r.days ?? 0)}</span></div>
                <div><span className="k">In range</span><span className="v">{Math.round((r.inRange ?? 0) * 100)}%</span></div>
                <div><span className="k">Rebalances</span><span className="v">{r.rebalances}</span></div>
                <div><span className="k">Range now</span><span className="v">{pts.length ? `${fmtPrice(pts[pts.length - 1]!.lower)} to ${fmtPrice(pts[pts.length - 1]!.upper)}` : ""}</span></div>
              </div>
              <div className="sim-act">
                <button type="button" className="btn pri" onClick={keep}>Keep this run going</button>
                <Link className="btn ghost" href={`/strategies/${pool.id}/${rule}`}>See the strategy</Link>
                <p className="note">Kept runs carry on with every new hour of the pool&apos;s trading. Practice balances are not money and nothing is sent anywhere.</p>
              </div>
            </>
          ) : (
            <div className="sim-wait">
              <div className="lab">{!cents ? "The balance" : r ? "Not yet" : "Reading the pool"}</div>
              <p>{!cents ? "Enter a practice balance as a number, like 2500." : r?.reason ?? "Replaying the rule on the pool's hours."}</p>
              {r && cents ? <p className="hint">Start further back to see a run straight away: the pool&apos;s history is already read.</p> : null}
            </div>
          )}
        </div>
      </div>

      {list.length ? (
        <>
          <div className="sub">
            <div className="eyebrow">Kept runs</div>
            <h2>Still running, <em>hour by hour.</em></h2>
          </div>
          <div className="kept">
            {list.map((p) => <Kept key={p.key} p={p} tick={tick} onOpen={() => open(p)} onRemove={() => remove(p.key)} />)}
          </div>
        </>
      ) : null}
    </div>
  );
}

function Kept({ p, tick, onOpen, onRemove }: { p: Pos; tick: number; onOpen: () => void; onRemove: () => void }) {
  const { r } = useRun(p.pool, p.presetId, p.start, tick);
  const cents = BigInt(p.cents);
  const [base, quote] = p.pair.split("/");
  return (
    <article className="card kept-card">
      <div className="card-top">
        <button type="button" className="pair" onClick={onOpen}>{base}<small> / {(quote ?? "").split(" ")[0]}</small></button>
        <div className="kind">{p.name}</div>
      </div>
      {r?.ready ? (
        <>
          <Spark closes={(r.points ?? []).map((x) => x.price)} lower={r.points?.[r.points.length - 1]?.lower} upper={r.points?.[r.points.length - 1]?.upper} w={300} h={56} />
          <div className="fees"><div className="k">Against holding</div><div className={`v${(r.netBps ?? 0) > 0 ? " pos" : ""}`}>{money(cents, r.netBps)}</div></div>
          <div className="row"><span className="k">Fees earned</span><span className="v pos">{money(cents, r.feesBps)}</span></div>
          <div className="row"><span className="k">Price moves</span><span className="v">{money(cents, r.lossBps)}</span></div>
          <div className="row"><span className="k">In range, rebalances</span><span className="v">{Math.round((r.inRange ?? 0) * 100)}%, {r.rebalances}</span></div>
        </>
      ) : (
        <p className="why">{r?.reason ?? "Reading the pool."}</p>
      )}
      <div className="card-foot">
        <div className="tvl"><span>{usd(Number(cents) / 100)} since</span>{hourLabel(p.start)}</div>
        <button type="button" className="dep" onClick={onRemove}>Remove</button>
      </div>
    </article>
  );
}
