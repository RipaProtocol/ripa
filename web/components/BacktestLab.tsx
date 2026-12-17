"use client";
// The backtest section: pick a pool and a period, drag the two banks, and the fees, the loss from price moves and the
// result against holding are worked out again on the pool's real hourly history (the engine runs the same backtester
// the strategies use). The chart and its handles follow the design's own drawing.
import { useCallback, useEffect, useRef, useState } from "react";
import { pctBps, price as fmtPrice } from "@/lib/format";
import type { Point } from "@/lib/types";
import { windowWords } from "@/lib/chart";

export interface LabPool {
  id: string;
  pair: string;
  /** banks to start from, in basis points below and above */
  below: number;
  above: number;
  days: number[];
}

interface Result {
  points: Point[];
  feesBps: number;
  lossBps: number;
  netBps: number;
  inRange: number;
  rebalances: number;
  days: number;
}

const fmtPct = (bps: number, d = 1) => `${bps < 0 ? "−" : "+"}${Math.abs(bps / 100).toFixed(d)}%`;

export function BacktestLab({ pools, practiceHref = "/practice" }: { pools: LabPool[]; practiceHref?: string }) {
  const [pool, setPool] = useState(pools[0]!);
  const [days, setDays] = useState(Math.max(...pools[0]!.days.filter((d) => d <= 90)));
  const [banks, setBanks] = useState({ below: pools[0]!.below, above: pools[0]!.above });
  const [res, setRes] = useState<{ key: string; r: Result | null; err?: string } | null>(null);
  // the pool's own hourly closes, for the price line (the backtest's points are a day apart)
  const [ticks, setTicks] = useState<{ key: string; hours: { t: number; close: number }[] } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(900);
  const drag = useRef<null | "up" | "lo">(null);
  const geom = useRef<{ inv: (y: number) => number; p0: number } | null>(null);

  const key = `${pool.id}|${days}|${banks.below}|${banks.above}`;
  useEffect(() => {
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/engine/backtest?pool=${pool.id}&days=${days}&below=${banks.below}&above=${banks.above}`);
        const j = await r.json();
        setRes({ key, r: r.ok ? (j as Result) : null, err: r.ok ? undefined : j.error });
      } catch {
        setRes({ key, r: null, err: "The engine did not answer." });
      }
    }, 220);
    return () => clearTimeout(t);
  }, [key, pool.id, days, banks.below, banks.above]);

  const tkey = `${pool.id}|${days}`;
  useEffect(() => {
    let live = true;
    fetch(`/api/engine/pools/${pool.id}/history?days=${Math.min(days + 1, 31)}`)
      .then((r) => (r.ok ? r.json() : { hours: [] }))
      .then((j: { hours?: { t: number; close: number }[] }) => live && setTicks({ key: tkey, hours: (j.hours ?? []).map((h) => ({ t: h.t, close: h.close })) }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [tkey, pool.id, days]);

  useEffect(() => {
    const el = box.current;
    if (!el || !("ResizeObserver" in window)) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const r = res?.r ?? null;
  const W = Math.max(280, width);
  const small = W < 520;
  const H = small ? 250 : Math.round(Math.min(400, Math.max(300, W * 0.42)));
  const mr = small ? 46 : 60;
  const mb = 22;
  const pw = W - mr;
  const ph = H - mb;

  const setFromY = useCallback((which: "up" | "lo", clientY: number) => {
    const g = geom.current;
    const s = svg.current;
    if (!g || !s) return;
    const y = clientY - s.getBoundingClientRect().top;
    const v = g.inv(y) / g.p0 - 1;
    if (which === "up") setBanks((b) => ({ ...b, above: Math.round(Math.min(4500, Math.max(60, v * 10_000))) }));
    else setBanks((b) => ({ ...b, below: Math.round(Math.min(4500, Math.max(60, -v * 10_000))) }));
  }, []);

  let main = "";
  let sub = "";
  const SH = small ? 120 : 150;
  if (r && r.points.length > 1) {
    const n = r.points.length;
    const ta = r.points[0]!.t;
    const tb = Math.max(r.points[n - 1]!.t, ta + 1);
    const p0 = r.points[0]!.price;
    const own = (ticks?.key === tkey ? ticks.hours : []).filter((h) => h.t >= ta && h.t <= tb && h.close > 0);
    const dense = own.length >= n * 2 && own[0]!.t - ta < (tb - ta) * 0.2 && tb - own[own.length - 1]!.t < (tb - ta) * 0.2;
    const every = Math.max(1, Math.ceil(own.length / 360));
    const path = dense ? own.filter((_, i) => i % every === 0 || i === own.length - 1).map((h) => ({ t: h.t, v: h.close })) : r.points.map((p) => ({ t: p.t, v: p.price }));
    const px = path.map((p) => p.v);
    let lo = Math.min(...px, ...r.points.map((p) => p.lower), p0 * (1 - banks.below / 10_000));
    let hi = Math.max(...px, ...r.points.map((p) => p.upper), p0 * (1 + banks.above / 10_000));
    const pad = (hi - lo) * 0.1;
    lo -= pad;
    hi += pad;
    const XT = (t: number) => ((t - ta) / (tb - ta)) * pw;
    const X = (i: number) => XT(r.points[i]!.t);
    const Y = (v: number) => ((hi - v) / (hi - lo)) * ph;
    geom.current = { inv: (y) => hi - (y / ph) * (hi - lo), p0 };
    main += `<defs><clipPath id="cp"><rect x="0" y="0" width="${pw}" height="${ph}"/></clipPath></defs>`;
    for (let i = 0; i < 5; i++) {
      const t = lo + ((hi - lo) * (i + 0.5)) / 5;
      main += `<path class="gl" d="M0 ${Y(t).toFixed(1)}H${pw}"/><text class="ax" x="${W}" y="${(Y(t) + 3.5).toFixed(1)}" text-anchor="end">${fmtPrice(t)}</text>`;
    }
    for (let i = 0; i < 4; i++) {
      const di = Math.round(((n - 1) * i) / 3);
      const dt = new Date(r.points[di]!.t * 1000);
      main += `<text class="ax" x="${X(di).toFixed(1)}" y="${H - 4}" text-anchor="${i === 0 ? "start" : i === 3 ? "end" : "middle"}">${dt.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}</text>`;
    }
    let g = `<g clip-path="url(#cp)">`;
    let bank = "";
    const segs: { i: number; a: number; b: number }[] = [];
    r.points.forEach((p, i) => {
      const s = segs[segs.length - 1];
      if (!s || s.a !== p.lower || s.b !== p.upper) segs.push({ i, a: p.lower, b: p.upper });
    });
    segs.forEach((s, k) => {
      const x0 = X(s.i);
      const x1 = X(k + 1 < segs.length ? segs[k + 1]!.i : n - 1);
      const ya = Y(s.b);
      const yb = Y(s.a);
      g += `<rect class="c-fill" x="${x0.toFixed(1)}" y="${ya.toFixed(1)}" width="${Math.max(0, x1 - x0).toFixed(1)}" height="${(yb - ya).toFixed(1)}"/>`;
      bank += `M${x0.toFixed(1)} ${ya.toFixed(1)}H${x1.toFixed(1)}M${x0.toFixed(1)} ${yb.toFixed(1)}H${x1.toFixed(1)}`;
      if (k) g += `<path class="c-reb" d="M${x0.toFixed(1)} 0V${ph}"/>`;
    });
    g += `<path class="c-bank" d="${bank}"/><path class="c-price" d="${path.map((q, i) => `${i ? "L" : "M"}${XT(q.t).toFixed(1)} ${Y(q.v).toFixed(1)}`).join("")}"/></g>`;
    main += g;
    for (const [w, v, label] of [["up", p0 * (1 + banks.above / 10_000), "Upper bank"], ["lo", p0 * (1 - banks.below / 10_000), "Lower bank"]] as const) {
      const y = Math.min(ph - 11, Math.max(11, Y(v)));
      const tw = Math.max(62, fmtPrice(v).length * 6.9 + 28);
      main += `<g class="hd" data-h="${w}" tabindex="0" role="slider" aria-label="${label}" aria-valuenow="${v.toFixed(2)}" transform="translate(0,${y.toFixed(1)})"><rect class="grab" x="-6" y="-22" width="${tw + 40}" height="44"/><rect class="tab" x="0" y="-11" width="${tw}" height="22" rx="3"/><path d="M7 -3h6M7 3h6"/><text x="${tw - 6}" y="4" text-anchor="end">${fmtPrice(v)}</text></g>`;
    }
    const cf = r.points.map((p) => p.fees);
    const cl = r.points.map((p) => p.loss);
    const cn = r.points.map((p) => p.net);
    const all = [...cf, ...cl, ...cn];
    let mn = Math.min(...all);
    let mx = Math.max(...all);
    const sp = Math.max(mx - mn, 0.004);
    mn -= sp * 0.12;
    mx += sp * 0.12;
    const Y2 = (v: number) => ((mx - v) / (mx - mn)) * (SH - mb);
    const line = (a: number[]) => a.map((v, i) => `${i ? "L" : "M"}${X(i).toFixed(1)} ${Y2(v).toFixed(1)}`).join("");
    sub = `<path class="c-zero" d="M0 ${Y2(0).toFixed(1)}H${pw}"/><text class="ax" x="${W}" y="${(Y2(0) + 3.5).toFixed(1)}" text-anchor="end">0%</text>`;
    for (const q of [mx - sp * 0.12, mn + sp * 0.12]) if (Math.abs(Y2(q) - Y2(0)) > 16) sub += `<text class="ax" x="${W}" y="${(Y2(q) + 3.5).toFixed(1)}" text-anchor="end">${fmtPct(q * 10_000)}</text>`;
    sub += `<path class="c-loss" d="${line(cl)}"/><path class="c-fee" d="${line(cf)}"/><path class="c-net" d="${line(cn)}"/>`;
  }

  const bm = r ? Math.max(r.feesBps, Math.abs(r.lossBps), Math.abs(r.netBps), 1) : 1;
  const usdOn = r ? Math.abs((r.netBps / 10_000) * 10_000) : 0;
  return (
    <div className="bt rv">
      <div className="bt-main">
        <div className="bt-bar">
          <div className="pills" role="group" aria-label="Pool">
            {pools.map((p) => (
              <button key={p.id} className="pill" aria-pressed={p.id === pool.id} onClick={() => {
                setPool(p);
                setBanks({ below: p.below, above: p.above });
                if (!p.days.includes(days)) setDays(Math.max(...p.days.filter((d) => d <= 90)));
              }}>
                {p.pair}
              </button>
            ))}
          </div>
          <div className="pills" role="group" aria-label="Period">
            {[7, 30, 90, 180].filter((d) => pool.days.includes(d)).map((d) => (
              <button key={d} className="pill" aria-pressed={d === days} onClick={() => setDays(d)}>
                {d} d
              </button>
            ))}
          </div>
        </div>
        <div className="bt-chart" ref={box}>
          <svg
            ref={svg}
            role="img"
            aria-label="Price history with the chosen range"
            viewBox={`0 0 ${W} ${H}`}
            height={H}
            dangerouslySetInnerHTML={{ __html: main }}
            onPointerDown={(e) => {
              const h = (e.target as Element).closest?.(".hd");
              if (!h) return;
              drag.current = h.getAttribute("data-h") as "up" | "lo";
              e.preventDefault();
              try {
                (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
              } catch {}
            }}
            onPointerMove={(e) => {
              if (drag.current) {
                e.preventDefault();
                setFromY(drag.current, e.clientY);
              }
            }}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
            onKeyDown={(e) => {
              const h = (e.target as Element).closest?.(".hd");
              if (!h) return;
              const d = e.key === "ArrowUp" ? 50 : e.key === "ArrowDown" ? -50 : 0;
              if (!d) return;
              e.preventDefault();
              if (h.getAttribute("data-h") === "up") setBanks((b) => ({ ...b, above: Math.min(4500, Math.max(60, b.above + d)) }));
              else setBanks((b) => ({ ...b, below: Math.min(4500, Math.max(60, b.below - d)) }));
            }}
          />
        </div>
        <div className="bt-hint">
          <svg viewBox="0 0 14 14"><path d="M7 1.5v11M4 4l3-2.5L10 4M4 10l3 2.5 3-2.5" /></svg>
          <span>{res?.err ? res.err : "Drag the mint tabs to move a bank. The range follows the same rule after every rebalance."}</span>
        </div>
        <div className="bt-leg">
          <span><i></i>Result against holding</span>
          <span className="lf"><i></i>Fees earned</span>
          <span className="ll"><i></i>Loss from price moves</span>
        </div>
        <div className="bt-chart">
          <svg role="img" aria-label="Fees, loss and result over time" viewBox={`0 0 ${W} ${SH}`} height={SH} dangerouslySetInnerHTML={{ __html: sub }} />
        </div>
      </div>
      <aside className="bt-side" aria-live="polite">
        <div className="k">Result against holding</div>
        <div className={`bt-big${r && r.netBps > 0 ? " pos" : ""}`}>{r ? pctBps(r.netBps) : "\u00A0"}</div>
        <div className="bt-on">{r ? `On a $10,000 deposit over ${windowWords(r.days)}, that is $${usdOn.toLocaleString("en-US", { maximumFractionDigits: 0 })} ${r.netBps >= 0 ? "ahead of" : "behind"} simply holding the two tokens.` : "Reading the pool's history."}</div>
        <div className="bt-bars" aria-hidden="true">
          <div className="bb"><span>Fees</span><i style={{ width: r ? `${((r.feesBps / bm) * 100).toFixed(1)}%` : 0 }}></i></div>
          <div className="bb l"><span>Loss</span><i style={{ width: r ? `${((Math.abs(r.lossBps) / bm) * 100).toFixed(1)}%` : 0 }}></i></div>
          <div className={`bb n${r && r.netBps < 0 ? " neg" : ""}`}><span>Net</span><i style={{ width: r ? `${Math.min(100, (Math.abs(r.netBps) / bm) * 100).toFixed(1)}%` : 0 }}></i></div>
        </div>
        <div className="bt-rows">
          <div className="row"><span className="k">Range</span><span className="v">{fmtPct(-banks.below)} / {fmtPct(banks.above)}</span></div>
          <div className="row"><span className="k">Fees earned</span><span className="v pos">{r ? pctBps(r.feesBps) : ""}</span></div>
          <div className="row"><span className="k">Loss from price moves</span><span className="v">{r ? pctBps(r.lossBps) : ""}</span></div>
          <div className="row"><span className="k">Time in range</span><span className="v">{r ? `${Math.round(r.inRange * 100)}%` : ""}</span></div>
          <div className="row"><span className="k">Rebalances</span><span className="v">{r ? r.rebalances : ""}</span></div>
        </div>
        <p className="bt-note">
          Past results say nothing certain about future ones. A tighter range earns more per trade and rebalances more often. <a href={practiceHref} className="pos">Try it in practice mode.</a>
        </p>
      </aside>
    </div>
  );
}
