"use client";
// Every live strategy in one ranked table: the pool's own price line with the range drawn on it, where the price
// stands between the banks, and the backtest's three numbers, with the window each row's numbers cover. The columns
// sort, the rules filter, and a pair can be searched. On a phone each row becomes a small card.
import Link from "next/link";
import { useMemo, useState } from "react";
import { pctBps, price, usdShort } from "@/lib/format";
import { Spark, RangeBar } from "./Spark";

export interface StrategyRow {
  id: string;
  pool: string;
  presetId: number;
  pair: string;
  base: string;
  quote: string;
  name: string;
  kind: string;
  rank: number | null;
  fee: string;
  lower: number;
  upper: number;
  price: number;
  days: number;
  window: string;
  feesBps: number;
  lossBps: number;
  netBps: number;
  inRange: number;
  rebalances: number;
  traded: number;
  vault: number | null;
}

type Key = "rank" | "feesBps" | "lossBps" | "netBps" | "inRange" | "traded";
const COLS: { key: Key; label: string; short?: string; hide?: boolean }[] = [
  { key: "feesBps", label: "Fees earned", short: "Fees" },
  { key: "lossBps", label: "Price moves", hide: true },
  { key: "netBps", label: "Against holding", short: "Vs holding" },
  { key: "inRange", label: "In range", hide: true },
  { key: "traded", label: "Traded, 24 h", hide: true },
];

export function StrategyBrowser({ rows, sparks, kinds, open, initialKind }: { rows: StrategyRow[]; sparks: Record<string, number[]>; kinds: { kind: string; name: string }[]; open: boolean; initialKind?: string }) {
  const [kind, setKind] = useState(initialKind && kinds.some((k) => k.kind === initialKind) ? initialKind : "");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ key: Key; dir: 1 | -1 }>({ key: "rank", dir: 1 });
  const [shown, setShown] = useState(40);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const f = rows.filter((r) => (!kind || r.kind === kind) && (!needle || r.pair.toLowerCase().includes(needle) || r.name.toLowerCase().includes(needle)));
    const v = (r: StrategyRow) => (sort.key === "rank" ? r.rank ?? 1e9 : r[sort.key]);
    return f.sort((a, b) => (v(a) - v(b)) * sort.dir || (a.rank ?? 1e9) - (b.rank ?? 1e9));
  }, [rows, kind, q, sort]);

  const by = (key: Key) => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === "rank" ? 1 : -1 }));
  const aria = (key: Key) => (sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none");
  const head = (c: { key: Key; label: string; short?: string; hide?: boolean }) => (
    <th key={c.key} className={`n${c.hide ? " hide-m" : ""}`} aria-sort={aria(c.key)}>
      <button type="button" className="sortb" onClick={() => by(c.key)}>
        {c.short ? <><span className="lg">{c.label}</span><span className="sm" aria-hidden="true">{c.short}</span></> : c.label}
        <i aria-hidden="true"></i>
      </button>
    </th>
  );

  return (
    <div className="browser">
      <div className="tools">
        <div className="pills" role="group" aria-label="Rule">
          <button type="button" className="pill" aria-pressed={!kind} onClick={() => setKind("")}>All rules</button>
          {kinds.map((k) => (
            <button type="button" key={k.kind} className="pill" aria-pressed={kind === k.kind} onClick={() => setKind(kind === k.kind ? "" : k.kind)}>
              {k.name}
            </button>
          ))}
        </div>
        <div className="tools-r">
          <label className="search">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M7 12.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM11 11l3.5 3.5" /></svg>
            <input type="search" placeholder="Search a pair" value={q} onChange={(e) => (setQ(e.target.value), setShown(40))} aria-label="Search a pair" />
          </label>
          <span className="count">{list.length} {list.length === 1 ? "strategy" : "strategies"}</span>
        </div>
      </div>
      {list.length ? (
        <div className="panel tblp lst">
          <table className="tbl rank">
            <thead>
              <tr>
                <th className="c-rank" aria-sort={aria("rank")}>
                  <button type="button" className="sortb" onClick={() => by("rank")} aria-label="Rank"><span className="lg">Rank</span><span className="sm" aria-hidden="true">No.</span><i aria-hidden="true"></i></button>
                </th>
                <th>Strategy</th>
                <th className="hide-s">Price and range</th>
                <th className="hide-m">Between the banks</th>
                {COLS.map(head)}
                <th className="c-go"><span className="vh">Open</span></th>
              </tr>
            </thead>
            <tbody>
              {list.slice(0, shown).map((r) => {
                const href = `/strategies/${r.pool}/${r.presetId}`;
                return (
                  <tr key={r.id}>
                    <td className="c-rank"><span className={`rk${r.rank && r.rank <= 3 ? " first" : ""}`}>{r.rank ?? ""}</span></td>
                    <td className="c-name">
                      <Link href={href} className="pairc">
                        {r.base}<small>/ {r.quote}</small>
                      </Link>
                      <span className="sub2"><b>{r.name}</b> · {r.fee} · {r.window}</span>
                    </td>
                    <td className="c-spark hide-s"><Spark closes={sparks[r.pool]} lower={r.lower} upper={r.upper} w={128} h={40} /></td>
                    <td className="c-range hide-m">
                      <RangeBar lower={r.lower} upper={r.upper} price={r.price} />
                      <span className="rtxt">{price(r.lower)} to {price(r.upper)}</span>
                    </td>
                    <td className="n pos" data-l="Fees">{pctBps(r.feesBps)}</td>
                    <td className="n hide-m" data-l="Price moves">{pctBps(r.lossBps)}</td>
                    <td className={`n strong${r.netBps > 0 ? " pos" : ""}`} data-l="Against holding">{pctBps(r.netBps)}</td>
                    <td className="n hide-m" data-l="In range">{Math.round(r.inRange * 100)}%<span className="reb">{r.rebalances} reb.</span></td>
                    <td className="n hide-m" data-l="Traded">{r.vault !== null ? <>{usdShort(r.vault)}<span className="reb">in vault</span></> : usdShort(r.traded)}</td>
                    <td className="c-go"><Link href={open ? `/deposit/${r.pool}/${r.presetId}` : href} className="go" aria-label={`${r.pair} ${r.name}`}>{open ? "Deposit" : "View"}</Link></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {list.length > shown ? (
            <div className="more">
              <button type="button" className="btn ghost" onClick={() => setShown((n) => n + 60)}>Show more of the {list.length}</button>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="empty slim"><p>No strategy matches that. Clear the search or pick another rule.</p></div>
      )}
    </div>
  );
}
