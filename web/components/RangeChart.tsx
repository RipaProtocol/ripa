"use client";
// The full chart of a strategy's run: the pool's price, the band between the two banks as the rules moved it, a mark
// at every rebalance, and under it the three results as they built up (fees earned, the gain or loss from price
// moves, and the two together against holding). Move over it to read any hour. All of it is the engine's replay of
// the strategy's rules on the pool's real hours.
import { useEffect, useMemo, useRef, useState } from "react";
import { axisPrice, hourLabel, linePath, niceTicks, rangeSegments, timeTicks } from "@/lib/chart";
import { pctBps, price as fmtPrice } from "@/lib/format";
import type { Point } from "@/lib/types";

export function RangeChart({ points, hours, quote, results = true, tall = false }: { points: Point[]; hours?: { t: number; close: number }[]; quote?: string; results?: boolean; tall?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(760);
  const [hover, setHover] = useState<number | null>(null);
  const id = useMemo(() => `rc${(points[0]?.t ?? 0) % 100000}${points.length}`, [points]);
  useEffect(() => {
    const el = box.current;
    if (!el || !("ResizeObserver" in window)) return;
    const ro = new ResizeObserver(() => setW(Math.max(260, Math.round(el.clientWidth))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const g = useMemo(() => {
    if (points.length < 2) return null;
    const small = W < 520;
    const padR = small ? 50 : 62;
    const padT = 14;
    const resH = results ? (small ? 78 : 104) : 0;
    const gap = results ? 30 : 0;
    const axisH = 22;
    const ph = small ? 190 : tall ? Math.round(Math.min(340, Math.max(250, W * 0.36))) : Math.round(Math.min(280, Math.max(210, W * 0.3)));
    const H = padT + ph + gap + resH + axisH;
    const pw = W - padR;
    const t0 = points[0]!.t;
    const t1 = Math.max(points[points.length - 1]!.t, t0 + 1);
    const dense = (hours ?? []).filter((x) => x.t >= t0 && x.t <= t1 && x.close > 0);
    const useDense = dense.length >= points.length * 2 && dense[0]!.t - t0 < (t1 - t0) * 0.2 && t1 - dense[dense.length - 1]!.t < (t1 - t0) * 0.2;
    const line = useDense ? dense.map((x) => ({ t: x.t, price: x.close })) : points.map((p) => ({ t: p.t, price: p.price }));
    const lo0 = Math.min(...points.map((p) => p.lower), ...line.map((p) => p.price));
    const hi0 = Math.max(...points.map((p) => p.upper), ...line.map((p) => p.price));
    const pad = (hi0 - lo0) * 0.07 || hi0 * 0.01;
    const X = (t: number) => ((t - t0) / (t1 - t0)) * pw;
    const Y = (v: number) => padT + ((hi0 + pad - v) / (hi0 - lo0 + 2 * pad)) * ph;
    const segs = rangeSegments(points).map((s, k, all) => ({ ...s, x0: X(s.t), x1: X(k + 1 < all.length ? all[k + 1]!.t : t1) }));
    const rTop = padT + ph + gap;
    const rv = points.flatMap((p) => [p.fees, p.loss, p.net, 0]);
    const rlo = Math.min(...rv);
    const rhi = Math.max(...rv);
    const rpad = (rhi - rlo) * 0.12 || 0.001;
    const RY = (v: number) => rTop + ((rhi + rpad - v) / (rhi - rlo + 2 * rpad)) * resH;
    return { small, padR, padT, ph, H, pw, t0, t1, line, X, Y, segs, rTop, resH, RY, rlo, rhi, span: hi0 - lo0, ticks: niceTicks(lo0, hi0, small ? 3 : 4), tt: timeTicks(t0, t1, small ? 3 : 6), rticks: niceTicks(rlo, rhi, 2) };
  }, [points, hours, W, results, tall]);

  if (!g) return <p className="note">The engine is still reading this pool&apos;s history.</p>;
  const at = hover === null ? null : points[hover]!;
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    const t = g.t0 + (Math.max(0, Math.min(g.pw, x)) / g.pw) * (g.t1 - g.t0);
    let best = 0;
    for (let i = 1; i < points.length; i++) if (Math.abs(points[i]!.t - t) < Math.abs(points[best]!.t - t)) best = i;
    setHover(best);
  };
  const shown = at ?? points[points.length - 1]!;
  const hx = at ? g.X(at.t) : null;
  return (
    <div className="rchart">
      <div className="rc-read" aria-live="off">
        <span className="when">{at ? hourLabel(at.t) + " UTC" : "Now"}</span>
        <span><i className="lp"></i>Price <b>{fmtPrice(shown.price)}</b></span>
        <span><i className="lb"></i>Banks <b>{fmtPrice(shown.lower)} to {fmtPrice(shown.upper)}</b></span>
        {results ? (
          <>
            <span><i className="lf"></i>Fees <b className="pos">{pctBps(shown.fees * 10_000)}</b></span>
            <span><i className="ll"></i>Price moves <b>{pctBps(shown.loss * 10_000)}</b></span>
            <span><i className="ln"></i>Against holding <b className={shown.net > 0 ? "pos" : undefined}>{pctBps(shown.net * 10_000)}</b></span>
          </>
        ) : null}
      </div>
      <div ref={box} className="rc-box">
        <svg viewBox={`0 0 ${W} ${g.H}`} width={W} height={g.H} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)} role="img" aria-label="Price, the two banks and the results over time">
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--accent)" stopOpacity=".2" />
              <stop offset=".5" stopColor="var(--accent)" stopOpacity=".06" />
              <stop offset="1" stopColor="var(--accent)" stopOpacity=".2" />
            </linearGradient>
          </defs>
          {g.ticks.map((v) => (
            <g key={v}>
              <path className="gl" d={`M0 ${g.Y(v).toFixed(1)}H${g.pw}`} />
              <text className="ax" x={W} y={g.Y(v) + 3.5} textAnchor="end">{axisPrice(v, g.span)}</text>
            </g>
          ))}
          {quote ? <text className="ax ax-h" x={W} y={9} textAnchor="end">{quote}</text> : null}
          {g.tt.map((t) => (
            <g key={t.t}>
              <path className="gl gl-v" d={`M${g.X(t.t).toFixed(1)} ${g.padT}V${g.H - 22}`} />
              <text className="ax" x={g.X(t.t)} y={g.H - 5} textAnchor={g.X(t.t) < 24 ? "start" : g.X(t.t) > g.pw - 24 ? "end" : "middle"}>{t.label}</text>
            </g>
          ))}
          {g.segs.map((s) => (
            <rect key={s.t} x={s.x0.toFixed(1)} y={g.Y(s.upper).toFixed(1)} width={Math.max(0, s.x1 - s.x0).toFixed(1)} height={(g.Y(s.lower) - g.Y(s.upper)).toFixed(1)} fill={`url(#${id})`} />
          ))}
          {g.segs.map((s, k) => (k ? <g key={s.t}><path className="s-reb" d={`M${s.x0.toFixed(1)} ${g.padT - 2}V${g.padT + g.ph}`} /><path className="s-reb-m" d={`M${(s.x0 - 4).toFixed(1)} ${g.padT - 8}h8l-4 6z`} /></g> : null))}
          <path className="s-bank" d={g.segs.map((s) => `M${s.x0.toFixed(1)} ${g.Y(s.upper).toFixed(1)}H${s.x1.toFixed(1)}M${s.x0.toFixed(1)} ${g.Y(s.lower).toFixed(1)}H${s.x1.toFixed(1)}`).join("")} />
          <path className="s-price" d={linePath(g.line.map((p) => ({ x: g.X(p.t), y: g.Y(p.price) })))} />
          {results ? (
            <g>
              <text className="ax ax-h" x="0" y={g.rTop - 10}>Results, as a share of the deposit</text>
              {g.rticks.map((v) => (
                <g key={v}>
                  <path className={v === 0 ? "c-zero" : "gl"} d={`M0 ${g.RY(v).toFixed(1)}H${g.pw}`} />
                  <text className="ax" x={W} y={g.RY(v) + 3.5} textAnchor="end">{pctBps(v * 10_000, Math.abs(g.rhi - g.rlo) < 0.02 ? 2 : 1)}</text>
                </g>
              ))}
              <path className="c-loss" d={linePath(points.map((p) => ({ x: g.X(p.t), y: g.RY(p.loss) })))} />
              <path className="c-fee" d={linePath(points.map((p) => ({ x: g.X(p.t), y: g.RY(p.fees) })))} />
              <path className="c-net" d={linePath(points.map((p) => ({ x: g.X(p.t), y: g.RY(p.net) })))} />
            </g>
          ) : null}
          {hx !== null && at ? (
            <g className="s-cur on">
              <path d={`M${hx.toFixed(1)} ${g.padT}V${g.H - 22}`} />
              <rect className="dot" x={hx - 4} y={g.Y(at.price) - 4} width="8" height="8" />
              {results ? <rect className="dot n" x={hx - 3} y={g.RY(at.net) - 3} width="6" height="6" /> : null}
            </g>
          ) : null}
        </svg>
      </div>
    </div>
  );
}
