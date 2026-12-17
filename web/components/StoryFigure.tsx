"use client";
// How it works, shown on a real pool: one strategy replayed hour by hour on the pool's own trading. The price is the
// pool's, the banks are where the strategy's rules put them, the bars are the fees a $10,000 deposit earned each hour
// and the markers are the rebalances the rules ran. The four steps beside it light up as the replay reaches them.
// Every figure comes from the engine's replay; with reduced motion the whole replay is simply shown.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { axisPrice, hourLabel, linePath, niceTicks, rangeSegments, timeTicks, windowWords } from "@/lib/chart";
import { price as fmtPrice, usd } from "@/lib/format";

export interface StoryPoint {
  t: number;
  price: number;
  lower: number;
  upper: number;
  /** fees earned so far, as a share of the deposit */
  fees: number;
}

export interface StoryData {
  pair: string;
  base: string;
  quote: string;
  rule: string;
  href: string;
  days: number;
  rebalances: number;
  inRange: number;
  points: StoryPoint[];
}

const DEPOSIT = 10_000;
const STEPS = [
  { h: "Deposit", p: "Pick a strategy and deposit into its vault. The vault has no owner over the money, and you can withdraw at any time." },
  { h: "The range", p: "Your deposit sits between two prices, the banks. Every range comes with a plain reason and a backtest on real history." },
  { h: "Fees flow in", p: "Every trade that passes through the range pays a fee. Fees are added back to your position." },
  { h: "Rebalance", p: "When price reaches a bank, fixed rules move the range. Anyone can run a ready rebalance and collect a tip for it." },
];

export function StoryFigure({ data }: { data: StoryData }) {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(880);
  const [active, setActive] = useState(-1);
  const [focus, setFocus] = useState(-1);
  const [run, setRun] = useState(0);
  const clip = useRef<SVGRectElement>(null);
  const cursor = useRef<SVGGElement>(null);
  const tag = useRef<SVGTextElement>(null);
  const tagBox = useRef<SVGRectElement>(null);
  const feeOut = useRef<HTMLSpanElement>(null);
  const rebOut = useRef<HTMLSpanElement>(null);
  const clipId = `sf${useId().replace(/[^a-zA-Z0-9]/g, "")}`;

  useEffect(() => {
    const el = box.current;
    if (!el || !("ResizeObserver" in window)) return;
    const ro = new ResizeObserver(() => setW(Math.max(280, Math.round(el.clientWidth))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const g = useMemo(() => {
    const pts = data.points;
    const small = W < 560;
    const H = small ? 330 : Math.round(Math.min(500, Math.max(400, W * 0.5)));
    const padR = small ? 50 : 64;
    const padT = 30;
    const feeH = small ? 46 : 62;
    const axisH = 24;
    const gap = 26;
    const pw = W - padR;
    const ph = H - padT - feeH - axisH - gap;
    const t0 = pts[0]!.t;
    const t1 = pts[pts.length - 1]!.t;
    const lo0 = Math.min(...pts.map((p) => Math.min(p.price, p.lower)));
    const hi0 = Math.max(...pts.map((p) => Math.max(p.price, p.upper)));
    const pad = (hi0 - lo0) * 0.09 || hi0 * 0.01;
    const lo = lo0 - pad;
    const hi = hi0 + pad;
    const X = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * pw;
    const Y = (v: number) => padT + ((hi - v) / (hi - lo)) * ph;
    const segs = rangeSegments(pts).map((s, k, all) => ({ ...s, x0: X(s.t), x1: X(k + 1 < all.length ? all[k + 1]!.t : t1) }));
    const hourly = pts.map((p, i) => ({ t: p.t, v: Math.max(0, (p.fees - (i ? pts[i - 1]!.fees : 0)) * DEPOSIT) }));
    const fmax = Math.max(...hourly.map((h) => h.v), 0.01);
    const feeTop = padT + ph + gap;
    const bw = Math.max(1.2, pw / pts.length - (small ? 1 : 1.6));
    const ticks = niceTicks(lo0, hi0, small ? 3 : 4);
    const tt = timeTicks(t0, t1, small ? 3 : 6);
    return { pts, small, H, padR, padT, feeH, axisH, pw, ph, t0, t1, lo, hi, X, Y, segs, hourly, fmax, feeTop, bw, ticks, tt, span: hi0 - lo0 };
  }, [data.points, W]);

  // where each step belongs on the replay, as a share of its length
  const marks = useMemo(() => {
    const first = g.segs[1];
    const reb = first ? (first.t - g.t0) / Math.max(1, g.t1 - g.t0) : 0.86;
    return [0, Math.min(0.16, reb * 0.4), Math.min(0.46, Math.max(0.3, reb * 0.7)), reb];
  }, [g]);

  // the replay
  useEffect(() => {
    const reduce = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const el = box.current;
    if (!el) return;
    const pts = g.pts;
    const set = (k: number) => {
      const x = k * g.pw;
      clip.current?.setAttribute("width", String(Math.max(0, x)));
      const f = k * (pts.length - 1);
      const i = Math.min(pts.length - 1, Math.floor(f));
      const j = Math.min(pts.length - 1, i + 1);
      const r = f - i;
      const price = pts[i]!.price + (pts[j]!.price - pts[i]!.price) * r;
      const fees = pts[i]!.fees + (pts[j]!.fees - pts[i]!.fees) * r;
      const y = g.Y(price);
      cursor.current?.setAttribute("transform", `translate(${x.toFixed(1)} 0)`);
      const dot = cursor.current?.querySelector("rect.dot");
      dot?.setAttribute("y", (y - 4).toFixed(1));
      if (tag.current && tagBox.current) {
        const text = fmtPrice(price);
        tag.current.textContent = text;
        const w = text.length * 6.9 + 16;
        const left = x + w + 14 > g.pw;
        const tx = left ? -w - 10 : 10;
        const ty = Math.max(g.padT + 2, Math.min(g.padT + g.ph - 24, y - 30));
        tagBox.current.setAttribute("x", String(tx));
        tagBox.current.setAttribute("y", ty.toFixed(1));
        tagBox.current.setAttribute("width", w.toFixed(1));
        tag.current.setAttribute("x", String(tx + w / 2));
        tag.current.setAttribute("y", (ty + 15).toFixed(1));
      }
      if (feeOut.current) feeOut.current.textContent = usd(fees * DEPOSIT);
      if (rebOut.current) rebOut.current.textContent = String(g.segs.filter((s, n) => n > 0 && (s.t - g.t0) / Math.max(1, g.t1 - g.t0) <= k + 1e-6).length);
      let a = 0;
      for (let n = 0; n < marks.length; n++) if (k >= marks[n]! - 1e-6) a = n;
      return a;
    };
    if (reduce) {
      set(1);
      setActive(-1);
      return;
    }
    let raf = 0;
    let started = 0;
    let last = -1;
    const DUR = 11_000;
    const frame = (now: number) => {
      if (!started) started = now;
      const k = Math.min(1, (now - started) / DUR);
      // a touch slower at the start, where the deposit and the range are introduced
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      const a = set(e);
      if (k >= 1) {
        setActive(-1);
        return;
      }
      if (a !== last) {
        last = a;
        setActive(a);
      }
      raf = requestAnimationFrame(frame);
    };
    set(0);
    let io: IntersectionObserver | null = null;
    const go = () => {
      if (!raf && !started) raf = requestAnimationFrame(frame);
    };
    if ("IntersectionObserver" in window && run === 0) {
      io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && (go(), io?.disconnect()), { threshold: 0.35 });
      io.observe(el);
    } else go();
    // never left empty: if the replay has not started (a tab in the background), the whole of it is shown
    const safety = setTimeout(() => {
      if (!started) set(1);
    }, 4000);
    return () => {
      cancelAnimationFrame(raf);
      io?.disconnect();
      clearTimeout(safety);
    };
  }, [g, marks, run]);

  const { pts, segs } = g;
  const firstSeg = segs[0]!;
  const lastPt = pts[pts.length - 1]!;
  const width = ((firstSeg.upper / firstSeg.lower - 1) * 100) / 2;
  const lastReb = segs.length > 1 ? segs[segs.length - 1]! : null;
  const values = [
    `${usd(DEPOSIT).replace(/\.00$/, "")} in at ${fmtPrice(pts[0]!.price)} ${data.quote}`,
    `${fmtPrice(firstSeg.lower)} to ${fmtPrice(firstSeg.upper)}, about ${width >= 10 ? width.toFixed(0) : width.toFixed(1)}% each side`,
    `${usd(lastPt.fees * DEPOSIT)} in ${windowWords(data.days)}, added back`,
    lastReb ? `${segs.length - 1} in this window, the last on ${hourLabel(lastReb.t)}` : "None needed in this window",
  ];
  const lit = focus >= 0 ? focus : active;
  // bank labels only where a segment is long enough to carry them
  const labelled = segs.filter((s) => s.x1 - s.x0 > (g.small ? 120 : 170));
  const rebLabels: number[] = [];
  segs.forEach((s, k) => {
    if (k && (rebLabels.length === 0 || s.x0 - segs[rebLabels[rebLabels.length - 1]!]!.x0 > 96) && s.x0 > 70 && s.x0 < g.pw - 40) rebLabels.push(k);
  });

  return (
    <div className="story">
      <div className="story-fig">
        <div className="story-top">
          <div className="story-id">
            <a href={data.href} className="story-pair">
              {data.base}
              <small> / {data.quote}</small>
            </a>
            <span className="story-rule">{data.rule}</span>
          </div>
          <div className="story-nums">
            <div>
              <span className="k">Fees earned</span>
              <span className="v pos" ref={feeOut}>{usd(lastPt.fees * DEPOSIT)}</span>
            </div>
            <div>
              <span className="k">Rebalances</span>
              <span className="v" ref={rebOut}>{segs.length - 1}</span>
            </div>
            <div className="opt">
              <span className="k">Time in range</span>
              <span className="v">{Math.round(data.inRange * 100)}%</span>
            </div>
          </div>
        </div>
        <div className="story-chart" ref={box}>
          <svg viewBox={`0 0 ${W} ${g.H}`} width={W} height={g.H} data-focus={focus >= 0 ? focus : undefined} role="img" aria-label={`${data.pair}, the ${data.rule} rule replayed on the last ${windowWords(data.days)}: price, the two banks, fees per hour and rebalances`}>
            <defs>
              <clipPath id={clipId}>
                <rect ref={clip} x="0" y="0" width={g.pw} height={g.H} />
              </clipPath>
              <linearGradient id={`${clipId}b`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="var(--accent)" stopOpacity=".2" />
                <stop offset=".5" stopColor="var(--accent)" stopOpacity=".07" />
                <stop offset="1" stopColor="var(--accent)" stopOpacity=".2" />
              </linearGradient>
              <linearGradient id={`${clipId}f`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="var(--accent)" stopOpacity=".95" />
                <stop offset="1" stopColor="var(--accent)" stopOpacity=".35" />
              </linearGradient>
            </defs>
            {g.ticks.map((v) => (
              <g key={v}>
                <path className="gl" d={`M0 ${g.Y(v).toFixed(1)}H${g.pw}`} />
                <text className="ax" x={W} y={g.Y(v) + 3.5} textAnchor="end">{axisPrice(v, g.span)}</text>
              </g>
            ))}
            {g.tt.map((t, i) => (
              <g key={t.t}>
                <path className="gl gl-v" d={`M${g.X(t.t).toFixed(1)} ${g.padT}V${g.feeTop + g.feeH}`} />
                <text className="ax" x={g.X(t.t)} y={g.H - 5} textAnchor={g.X(t.t) < 24 ? "start" : g.X(t.t) > g.pw - 24 ? "end" : "middle"}>{t.label}{i === 0 && !g.small ? " UTC" : ""}</text>
              </g>
            ))}
            <text className="ax ax-h" x={W} y={g.padT - 14} textAnchor="end">{data.quote}</text>
            <path className="gl gl-b" d={`M0 ${g.feeTop + g.feeH}H${g.pw}`} />
            <text className="ax ax-h" x="9" y={g.feeTop + 9}>Fees per hour</text>
            <text className="ax" x={W} y={g.feeTop + 9} textAnchor="end">{usd(g.fmax)}</text>

            <g clipPath={`url(#${clipId})`}>
              <g className="lay l-range">
                {segs.map((s) => (
                  <rect key={s.t} x={s.x0.toFixed(1)} y={g.Y(s.upper).toFixed(1)} width={Math.max(0, s.x1 - s.x0).toFixed(1)} height={(g.Y(s.lower) - g.Y(s.upper)).toFixed(1)} fill={`url(#${clipId}b)`} />
                ))}
                <path className="s-bank" d={segs.map((s) => `M${s.x0.toFixed(1)} ${g.Y(s.upper).toFixed(1)}H${s.x1.toFixed(1)}M${s.x0.toFixed(1)} ${g.Y(s.lower).toFixed(1)}H${s.x1.toFixed(1)}`).join("")} />
                {labelled.map((s) => (
                  <g key={s.t} className="s-lab">
                    <text x={s.x0 + 8} y={g.Y(s.upper) - 7}>Upper bank {fmtPrice(s.upper)}</text>
                    <text x={s.x0 + 8} y={g.Y(s.lower) + 15}>Lower bank {fmtPrice(s.lower)}</text>
                  </g>
                ))}
              </g>
              <g className="lay l-reb">
                {segs.map((s, k) =>
                  k ? (
                    <g key={s.t}>
                      <path className="s-reb" d={`M${s.x0.toFixed(1)} ${g.padT - 4}V${g.feeTop + g.feeH}`} />
                      <path className="s-reb-m" d={`M${(s.x0 - 4).toFixed(1)} ${g.padT - 8}h8l-4 6z`} />
                    </g>
                  ) : null,
                )}
                {rebLabels.map((k) => (
                  <text key={k} className="s-reb-t" x={segs[k]!.x0} y={g.padT - 14} textAnchor="middle">Rebalance</text>
                ))}
              </g>
              <g className="lay l-fees">
                {g.hourly.map((h, i) => {
                  const bh = Math.max(h.v > 0 ? 1.5 : 0, (h.v / g.fmax) * (g.feeH - 16));
                  return <rect key={h.t} x={(g.X(h.t) - g.bw / 2).toFixed(1)} y={(g.feeTop + g.feeH - bh).toFixed(1)} width={g.bw.toFixed(1)} height={bh.toFixed(1)} fill={`url(#${clipId}f)`} opacity={i === 0 ? 0 : 1} />;
                })}
              </g>
              <g className="lay l-price">
                <path className="s-price" d={linePath(pts.map((p) => ({ x: g.X(p.t), y: g.Y(p.price) })))} />
              </g>
            </g>
            <g className="lay l-dep">
              <path className="s-dep" d={`M0.75 ${g.padT - 4}V${g.feeTop + g.feeH}`} />
              <rect className="s-dep-m" x="0" y={g.Y(pts[0]!.price) - 5} width="10" height="10" />
              <text className="s-dep-t" x="0" y={g.padT - 14}>Deposit</text>
            </g>
            <g ref={cursor} className="s-cur">
              <path d={`M0 ${g.padT}V${g.feeTop + g.feeH}`} />
              <rect className="dot" x="-4" y={g.Y(lastPt.price) - 4} width="8" height="8" />
              <rect ref={tagBox} className="tagb" x="10" y={g.padT} width="70" height="22" rx="3" />
              <text ref={tag} className="tagt" x="45" y={g.padT + 15} textAnchor="middle">{fmtPrice(lastPt.price)}</text>
            </g>
          </svg>
        </div>
        <div className="story-foot">
          <span>
            A {usd(DEPOSIT).replace(/\.00$/, "")} deposit replayed on this pool&apos;s real trading, {hourLabel(g.t0)} to {hourLabel(g.t1)} UTC.
          </span>
          <button type="button" className="story-replay" onClick={() => (setFocus(-1), setRun((n) => n + 1))}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8a5 5 0 1 0 1.6-3.7M3 2.5v3h3" /></svg>
            Replay
          </button>
        </div>
      </div>
      <ol className="story-steps">
        {STEPS.map((s, i) => (
          <li key={s.h} className={lit === i ? "on" : undefined}>
            <button type="button" aria-pressed={focus === i} onClick={() => setFocus(focus === i ? -1 : i)}>
              <span className="n">{`0${i + 1}`}</span>
              <span className="b">
                <span className="h">{s.h}</span>
                <span className="p">{s.p}</span>
                <span className="d">{values[i]}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
