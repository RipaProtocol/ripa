"use client";
// The listed pools as a table that sorts: each pool's price line, its depth near the price, what it traded and paid
// in fees today, and how many strategies run on it. A bar behind the depth and the volume shows each pool against the
// largest in the list.
import Link from "next/link";
import { useMemo, useState } from "react";
import { int, pctBps, price, usdShort } from "@/lib/format";
import { Spark } from "./Spark";

export interface PoolRowView {
  id: string;
  pair: string;
  base: string;
  quote: string;
  version: number;
  fee: string;
  price: number;
  depth: number;
  volume: number;
  fees: number;
  yieldBps: number;
  swaps: number;
  strategies: number;
}

type Key = "depth" | "volume" | "fees" | "yieldBps" | "swaps";

export function PoolBrowser({ rows, sparks, limit }: { rows: PoolRowView[]; sparks: Record<string, number[]>; limit?: number }) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ key: Key; dir: 1 | -1 }>({ key: "depth", dir: -1 });
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => !needle || r.pair.toLowerCase().includes(needle)).sort((a, b) => (a[sort.key] - b[sort.key]) * sort.dir);
  }, [rows, q, sort]);
  const maxDepth = Math.max(...rows.map((r) => r.depth), 1);
  const maxVol = Math.max(...rows.map((r) => r.volume), 1);
  const by = (key: Key) => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: -1 }));
  const th = (key: Key, label: string, hide = "", short = "") => (
    <th className={`n ${hide}`} aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button type="button" className="sortb" onClick={() => by(key)}>{short ? <><span className="lg">{label}</span><span className="sm" aria-hidden="true">{short}</span></> : label}<i aria-hidden="true"></i></button>
    </th>
  );
  const shown = limit ? list.slice(0, limit) : list;
  return (
    <div className="browser">
      {limit ? null : (
        <div className="tools">
          <span className="count">{list.length} {list.length === 1 ? "pool" : "pools"}, every one checked</span>
          <div className="tools-r">
            <label className="search">
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M7 12.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM11 11l3.5 3.5" /></svg>
              <input type="search" placeholder="Search a pair" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search a pair" />
            </label>
          </div>
        </div>
      )}
      {shown.length ? (
        <div className="panel tblp lst">
          <table className="tbl rank pools">
            <thead>
              <tr>
                <th>Pool</th>
                <th className="hide-s">Price, hourly</th>
                <th className="n">Price</th>
                {th("depth", "Depth, 2%", "", "Depth")}
                {th("volume", "Volume, 24 h", "", "Volume")}
                {th("fees", "Fees, 24 h", "hide-m")}
                {th("yieldBps", "Fee yield", "hide-m")}
                {th("swaps", "Swaps", "hide-m")}
                <th className="n hide-m">Strategies</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id}>
                  <td className="c-name">
                    <Link href={`/pools/${r.id}`} className="pairc">{r.base}<small>/ {r.quote}</small></Link>
                    <span className="sub2">Uniswap v{r.version} · {r.fee}</span>
                  </td>
                  <td className="c-spark hide-s"><Spark closes={sparks[r.id]} w={148} h={40} /></td>
                  <td className="n" data-l="Price">{price(r.price)}</td>
                  <td className="n meter" data-l="Depth, 2%"><i style={{ width: `${Math.max(2, (r.depth / maxDepth) * 100).toFixed(1)}%` }}></i><span>{usdShort(r.depth)}</span></td>
                  <td className="n meter" data-l="Volume, 24 h"><i style={{ width: `${Math.max(2, (r.volume / maxVol) * 100).toFixed(1)}%` }}></i><span>{usdShort(r.volume)}</span></td>
                  <td className="n pos hide-m">{usdShort(r.fees)}</td>
                  <td className="n hide-m">{pctBps(r.yieldBps, 1)}</td>
                  <td className="n hide-m">{int(r.swaps)}</td>
                  <td className="n hide-m">{r.strategies ? <Link className="go" href={`/pools/${r.id}`}>{r.strategies}</Link> : <span className="dim">reading</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="empty slim"><p>No pool matches that search.</p></div>
      )}
    </div>
  );
}
