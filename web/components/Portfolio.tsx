"use client";
// Phases 31 and 32: the portfolio and the withdrawal. Each vault the wallet holds shares in, with its value now, what
// holding the deposited tokens would be worth now, the difference, and its part of the fees; and a withdrawal in both
// tokens or one, any part, any time.
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { getSqrtPriceAtTick, lessBps, prepareWithdraw, prepareWithdrawOne, value0In1, value1In0, type Tx } from "ripa-sdk";
import { usd, units, price } from "@/lib/format";
import type { Position } from "@/lib/types";
import { TxRun } from "./TxRun";
import { useWallet } from "./Wallet";
import { Spark } from "./Spark";
import { pctBps } from "@/lib/format";
import type { StrategyRow } from "./StrategyBrowser";

interface Kept {
  key: string;
  pool: string;
  presetId: number;
  pair: string;
  name: string;
  cents: string;
  start: number;
}

/** The kept practice runs of this browser, with what each has done since it started. */
function usePracticeRuns() {
  const [runs, setRuns] = useState<(Kept & { netBps?: number; feesBps?: number; ready?: boolean })[] | null>(null);
  useEffect(() => {
    let live = true;
    const read = async () => {
      let list: Kept[] = [];
      try {
        const v = JSON.parse(localStorage.getItem("ripa-practice-v1") || "[]");
        if (Array.isArray(v)) list = v.filter((p) => p && typeof p.pool === "string" && typeof p.start === "number").slice(0, 6);
      } catch {}
      const out = await Promise.all(
        list.map(async (p) => {
          try {
            const r = await fetch(`/api/engine/practice?pool=${p.pool}&preset=${p.presetId}&from=${p.start}`);
            const j = (await r.json()) as { ready?: boolean; netBps?: number; feesBps?: number };
            return { ...p, ready: Boolean(r.ok && j.ready), netBps: j.netBps, feesBps: j.feesBps };
          } catch {
            return { ...p, ready: false };
          }
        }),
      );
      if (live) setRuns(out);
    };
    const t = setTimeout(read, 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, []);
  return runs;
}

/** Before a wallet is connected: the way in, what the page will show, the practice runs kept in this browser, and
 *  the best live strategies right now. */
function Idle({ top, sparks, title, text, label }: { top: StrategyRow[]; sparks: Record<string, number[]>; title: string; text: string; label: string }) {
  const w = useWallet();
  const runs = usePracticeRuns();
  const money = (cents: string, bps: number | undefined) => {
    const v = Number((BigInt(cents) * BigInt(Math.round(bps ?? 0))) / 10_000n) / 100;
    return `${v < 0 ? "−" : "+"}${usd(Math.abs(v))}`;
  };
  return (
    <div className="idle">
      <div className="panel idle-main rv in">
        <span className="lab acc">{label}</span>
        <h2>{title}</h2>
        <p className="lead">{text}</p>
        <div className="cta">
          {w.address ? <Link className="btn pri" href="/strategies">See strategies</Link> : <button className="btn pri" onClick={() => w.connect()} disabled={w.busy}>{w.busy ? "Connecting" : "Connect a wallet"}</button>}
          <Link className="btn ghost" href="/practice">Open practice mode</Link>
        </div>
        {w.error ? <p className="msg err">{w.error}</p> : null}
        <dl className="idle-what">
          <div><dt>Value now</dt><dd>What each position is worth at the pool&apos;s price, in both tokens and in dollars.</dd></div>
          <div><dt>Against holding</dt><dd>The same tokens simply held, next to the position: fees and price moves together.</dd></div>
          <div><dt>Fees earned</dt><dd>Your share of what the vault has collected and added back.</dd></div>
          <div><dt>Withdraw</dt><dd>Any part, any time, in both tokens or one. Withdrawals are never paused.</dd></div>
        </dl>
      </div>
      <div className="idle-side">
        <div className="panel rv in">
          <div className="panel-h"><h2>Practice runs</h2><span className="lab">Kept in this browser</span></div>
          {runs === null ? (
            <p className="note" style={{ marginTop: 0 }}>Looking for kept runs.</p>
          ) : runs.length ? (
            <div className="runs">
              {runs.map((r) => (
                <Link className="run" key={r.key} href={`/practice?strategy=${r.pool}:${r.presetId}`}>
                  <span className="rn"><b>{r.pair}</b><small>{r.name} · {usd(Number(r.cents) / 100).replace(/\.00$/, "")}</small></span>
                  <span className={`rv2${(r.netBps ?? 0) > 0 ? " pos" : ""}`}>{r.ready ? money(r.cents, r.netBps) : "starting"}<small>against holding</small></span>
                </Link>
              ))}
            </div>
          ) : (
            <p className="note" style={{ marginTop: 0 }}>None kept yet. Practice mode replays any rule on a real pool with a practice balance, and a run you keep goes on with every new hour.</p>
          )}
        </div>
        {top.length ? (
          <div className="panel rv in">
            <div className="panel-h"><h2>Ranked highest now</h2><Link className="lab link" href="/strategies">All strategies</Link></div>
            <div className="runs">
              {top.map((r) => (
                <Link className="run three" key={r.id} href={`/strategies/${r.pool}/${r.presetId}`}>
                  <span className="rn"><b>{r.pair}</b><small>{r.name} · {r.window}</small></span>
                  <Spark closes={sparks[r.pool]} lower={r.lower} upper={r.upper} w={96} h={30} />
                  <span className={`rv2${r.netBps > 0 ? " pos" : ""}`}>{pctBps(r.netBps)}<small>against holding</small></span>
                </Link>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function Portfolio({ top = [], sparks = {} }: { top?: StrategyRow[]; sparks?: Record<string, number[]> }) {
  const w = useWallet();
  const [data, setData] = useState<{ who: string; positions: Position[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async (who: string) => {
    try {
      const r = await fetch(`/api/engine/wallet/${who}`);
      if (!r.ok) throw new Error();
      const j = (await r.json()) as { positions: Position[] };
      setData({ who, positions: j.positions });
      setErr(null);
    } catch {
      setErr("The engine did not answer. Your positions are safe on chain; try again in a moment.");
    }
  }, []);

  useEffect(() => {
    if (!w.address) return;
    const who = w.address;
    const t = setTimeout(() => load(who), 0);
    const i = setInterval(() => load(who), 30_000);
    return () => {
      clearTimeout(t);
      clearInterval(i);
    };
  }, [w.address, load]);

  if (!w.address) return <Idle top={top} sparks={sparks} label="Your wallet" title="Connect a wallet to see your positions." text="They are read from the chain for the wallet you connect. Nothing is signed until you send something yourself." />;
  if (err) return <div className="empty slim"><p>{err}</p></div>;
  if (!data || data.who !== w.address) return <div className="empty slim"><p>Reading your positions from the chain.</p></div>;
  if (!data.positions.length) return <Idle top={top} sparks={sparks} label="Nothing deposited" title="This wallet has no positions yet." text="It holds no shares in any Ripa vault. Pick a strategy, or try one first in practice mode." />;
  const total = data.positions.reduce((s, p) => s + Number(p.valueUsd), 0);
  const result = data.positions.reduce((s, p) => s + Number(p.resultUsd), 0);
  const fees = data.positions.reduce((s, p) => s + Number(p.feesUsd), 0);
  return (
    <>
      <div className="stats rv in">
        <div><div className="lab">Value now</div><div className="v">{usd(total)}</div></div>
        <div><div className="lab">Against holding</div><div className={`v${result > 0 ? " pos" : ""}`}>{usd(result)}</div><div className="s">fees and price moves together</div></div>
        <div><div className="lab">Fees earned</div><div className="v pos">{usd(fees)}</div><div className="s">your share of each vault&apos;s fees</div></div>
        <div><div className="lab">Positions</div><div className="v">{data.positions.length}</div></div>
      </div>
      {data.positions.map((p) => (
        <PositionPanel key={p.vault.address} p={p} onDone={() => load(w.address!)} />
      ))}
    </>
  );
}

function PositionPanel({ p, onDone }: { p: Position; onDone: () => void }) {
  const w = useWallet();
  const [part, setPart] = useState(100);
  const [mode, setMode] = useState<"both" | "0" | "1">("both");
  const v = p.vault;
  const t0 = v.token0!;
  const t1 = v.token1!;
  const shares = (BigInt(p.shares) * BigInt(part)) / 100n;
  const a0 = (BigInt(p.amount0) * BigInt(part)) / 100n;
  const a1 = (BigInt(p.amount1) * BigInt(part)) / 100n;
  const build = async (): Promise<Tx[]> => {
    if (!w.address) throw new Error("Connect a wallet first.");
    const vault = v.address as `0x${string}`;
    if (mode === "both") return [prepareWithdraw({ vault, shares, min0: lessBps(a0, 100), min1: lessBps(a1, 100), receiver: w.address })];
    // one token: the other side is sold in the pool; at least its value at the price now, less 3% for the swap
    const sqrt = getSqrtPriceAtTick(v.readiness.tick);
    const want0 = mode === "0";
    const est = want0 ? a0 + value1In0(a1, sqrt) : a1 + value0In1(a0, sqrt);
    return [prepareWithdrawOne({ vault, shares, want0, minOut: lessBps(est, 300), receiver: w.address })];
  };
  return (
    <div className="panel rv in">
      <div className="cols" style={{ gap: 40 }}>
        <div>
          <div className="crumb"><Link href={`/strategies/${v.pool}/${v.preset.id}`}>{v.pair} · {v.preset.name}</Link></div>
          <div className="big">{usd(p.valueUsd)}</div>
          <div className="row" style={{ marginTop: 18 }}><span className="k">Holding the same tokens</span><span className="v">{usd(p.holdUsd)}</span></div>
          <div className="row"><span className="k">Against holding</span><span className={`v${Number(p.resultUsd) > 0 ? " pos" : ""}`}>{usd(p.resultUsd)}</span></div>
          <div className="row"><span className="k">Fees earned</span><span className="v pos">{usd(p.feesUsd)}</span></div>
          <div className="row"><span className="k">In the position</span><span className="v">{units(p.amount0, t0.decimals)} {t0.symbol} + {units(p.amount1, t1.decimals)} {t1.symbol}</span></div>
          <div className="row"><span className="k">Range</span><span className="v">{price(v.range.lowerPrice)} to {price(v.range.upperPrice)} {v.range.inRange ? "· in range" : "· out of range"}</span></div>
          {!p.tracked ? <p className="note">These shares came from another wallet, so what holding would be worth is not known for them.</p> : null}
        </div>
        <div>
          <div className="k lab">Withdraw</div>
          <div className="seg" role="group" aria-label="How much" style={{ margin: "12px 0 14px" }}>
            {[25, 50, 100].map((x) => <button key={x} aria-pressed={part === x} onClick={() => setPart(x)}>{x}%</button>)}
          </div>
          <div className="seg" role="group" aria-label="In which token" style={{ marginBottom: 18 }}>
            <button aria-pressed={mode === "both"} onClick={() => setMode("both")}>Both</button>
            <button aria-pressed={mode === "0"} onClick={() => setMode("0")}>{t0.symbol}</button>
            <button aria-pressed={mode === "1"} onClick={() => setMode("1")}>{t1.symbol}</button>
          </div>
          <TxRun label={`Withdraw ${part}%`} build={build} onDone={onDone} />
          <p className="note">Withdrawals are never paused and never wait. In one token, the other side is sold in the pool at the price then.</p>
        </div>
      </div>
    </div>
  );
}
