"use client";
// Fee-funded liquidity, drawn on a real pool's hours. The price line and the volume bars are the pool's own (read by
// the engine); the rule drawn over them is the fee router's: while a token is on its launch curve the fees that
// arrive are saved, and once it has a pool the savings and every new fee become liquidity that follows the price,
// first as bids under it, then on both sides. The depth has no dollar scale here, because a token's creator fee is
// its own; it grows in step with the real volume.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { axisPrice, hourLabel, linePath, niceTicks, timeTicks } from "@/lib/chart";
import { usdShort } from "@/lib/format";

export interface DepthHour {
  t: number;
  close: number;
  volumeUsd: number;
}

export function DepthFigure({ pair, quote, hours }: { pair: string; quote: string; hours: DepthHour[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  const [run, setRun] = useState(0);
  const clip = useRef<SVGRectElement>(null);
  const cursor = useRef<SVGGElement>(null);
  const stepsOut = useRef<HTMLElement>(null);
  const stageOut = useRef<HTMLElement>(null);
  const id = `df${useId().replace(/[^a-zA-Z0-9]/g, "")}`;

  useEffect(() => {
    const el = box.current;
    if (!el || !("ResizeObserver" in window)) return;
    const ro = new ResizeObserver(() => setW(Math.max(280, Math.round(el.clientWidth))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const g = useMemo(() => {
    const small = W < 520;
    const H = small ? 340 : Math.round(Math.min(460, Math.max(380, W * 0.62)));
    const padR = small ? 48 : 58;
    const padT = 34;
    const volH = small ? 70 : 92;
    const axisH = 22;
    const gap = 26;
    const pw = W - padR;
    const ph = H - padT - volH - axisH - gap;
    const n = hours.length;
    const t0 = hours[0]!.t;
    const t1 = hours[n - 1]!.t;
    // the pool opens a little under a quarter of the way in
    const gi = Math.max(2, Math.round(n * 0.22));
    const tg = hours[gi]!.t;
    // the middle of the range follows the price the way a vault's does: an average of the last hours
    const mid = hours.map((_h, i) => {
      let a = 0;
      let c = 0;
      for (let j = Math.max(0, i - 2); j <= i; j++) (a += hours[j]!.close, c++);
      return a / c;
    });
    const lo0 = Math.min(...hours.map((h) => h.close));
    const hi0 = Math.max(...hours.map((h) => h.close));
    const half = Math.max((hi0 - lo0) * 0.2, hi0 * 0.004);
    const lo = lo0 - half * 1.25;
    const hi = hi0 + half * 1.25;
    const X = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * pw;
    const Y = (v: number) => padT + ((hi - v) / (hi - lo)) * ph;
    // both sides once the vault holds the token too: here, a third of the way through the pool's time
    const bi = gi + Math.max(2, Math.round((n - gi) * 0.3));
    const upper: { x: number; y: number }[] = [];
    const lower: { x: number; y: number }[] = [];
    for (let i = gi; i < n; i++) {
      const x = X(hours[i]!.t);
      const grow = Math.min(1, (i - bi) / Math.max(1, (n - bi) * 0.18));
      upper.push({ x, y: Y(i < bi ? mid[i]! - half * 0.04 : mid[i]! + half * Math.max(0.04, grow)) });
      lower.push({ x, y: Y(mid[i]! - half) });
    }
    const vmax = Math.max(...hours.map((h) => h.volumeUsd), 1);
    const total = hours.reduce((s, h) => s + h.volumeUsd, 0) || 1;
    let acc = 0;
    const cum = hours.map((h) => (acc += h.volumeUsd) / total);
    const volTop = padT + ph + gap;
    const bw = Math.max(1.2, pw / n - (small ? 1 : 1.8));
    return { small, H, padR, padT, volH, pw, ph, n, t0, t1, gi, bi, tg, tb: hours[bi]!.t, X, Y, upper, lower, vmax, cum, volTop, bw, ticks: niceTicks(lo0, hi0, small ? 3 : 4), tt: timeTicks(t0, t1, small ? 3 : 5), span: hi0 - lo0 };
  }, [hours, W]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const set = (k: number) => {
      const x = k * g.pw;
      clip.current?.setAttribute("width", String(Math.max(0, x)));
      cursor.current?.setAttribute("transform", `translate(${x.toFixed(1)} 0)`);
      const i = Math.min(g.n - 1, Math.round(k * (g.n - 1)));
      if (stepsOut.current) stepsOut.current.textContent = String(Math.max(0, i - g.gi));
      if (stageOut.current) stageOut.current.textContent = i < g.gi ? "Saving in the router" : i < g.bi ? "Bids under the price" : "Both sides of the price";
    };
    if (reduce) {
      set(1);
      return;
    }
    let raf = 0;
    let started = 0;
    const DUR = 9000;
    const frame = (now: number) => {
      if (!started) started = now;
      const k = Math.min(1, (now - started) / DUR);
      set(k);
      if (k < 1) raf = requestAnimationFrame(frame);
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
    const safety = setTimeout(() => {
      if (!started) set(1);
    }, 4000);
    return () => {
      cancelAnimationFrame(raf);
      io?.disconnect();
      clearTimeout(safety);
    };
  }, [g, run]);

  // the longest of the labels that fits the room it has (this type runs about 7.4 px a letter)
  const fit = (names: string[], room: number) => names.find((n) => n.length * 7.4 <= room) ?? "";
  const xg = g.X(g.tg);
  const xb = g.X(g.tb);
  const band = `${linePath(g.upper)}${g.lower.slice().reverse().map((p) => `L${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("")}Z`;
  const cumY = (k: number) => g.volTop + g.volH - 2 - k * (g.volH - 18);
  const saved = linePath(hours.slice(0, g.gi + 1).map((h, i) => ({ x: g.X(h.t), y: cumY(g.cum[i]!) })));
  const added = linePath(hours.slice(g.gi).map((h, i) => ({ x: g.X(h.t), y: cumY(g.cum[g.gi + i]!) })));
  return (
    <div className="depth">
      <div className="depth-top">
        <div>
          <span className="k">Stage</span>
          <b ref={stageOut}>Both sides of the price</b>
        </div>
        <div>
          <span className="k">Steps run</span>
          <b ref={stepsOut} className="pos">{g.n - 1 - g.gi}</b>
        </div>
        <button type="button" className="story-replay" onClick={() => setRun((n) => n + 1)}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8a5 5 0 1 0 1.6-3.7M3 2.5v3h3" /></svg>
          Replay
        </button>
      </div>
      <div className="depth-chart" ref={box}>
        <svg viewBox={`0 0 ${W} ${g.H}`} width={W} height={g.H} role="img" aria-label={`The fee router's rule drawn on the real hours of ${pair}: fees saved on the launch curve, then liquidity that follows the price and grows with every hour of trading`}>
          <defs>
            <clipPath id={id}>
              <rect ref={clip} x="0" y="0" width={g.pw} height={g.H} />
            </clipPath>
            <linearGradient id={`${id}g`} gradientUnits="userSpaceOnUse" x1={xg} y1="0" x2={g.pw} y2="0">
              <stop offset="0" stopColor="var(--accent)" stopOpacity=".07" />
              <stop offset=".5" stopColor="var(--accent)" stopOpacity=".2" />
              <stop offset="1" stopColor="var(--accent)" stopOpacity=".42" />
            </linearGradient>
            <linearGradient id={`${id}v`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--accent)" stopOpacity=".9" />
              <stop offset="1" stopColor="var(--accent)" stopOpacity=".3" />
            </linearGradient>
            <pattern id={`${id}h`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="2" height="5" fill="var(--ink-3)" opacity=".8" />
            </pattern>
          </defs>
          <rect className="d-zone" x="0" y={g.padT} width={xg} height={g.ph} />
          {g.ticks.map((v) => (
            <g key={v}>
              <path className="gl" d={`M0 ${g.Y(v).toFixed(1)}H${g.pw}`} />
              <text className="ax" x={W} y={g.Y(v) + 3.5} textAnchor="end">{axisPrice(v, g.span)}</text>
            </g>
          ))}
          {g.tt.map((t) => (
            <text key={t.t} className="ax" x={g.X(t.t)} y={g.H - 4} textAnchor={g.X(t.t) < 24 ? "start" : g.X(t.t) > g.pw - 24 ? "end" : "middle"}>{t.label}</text>
          ))}
          <text className="ax ax-h" x={W} y={g.padT - 16} textAnchor="end">{quote}</text>
          <text className="d-stage" x="0" y={g.padT - 16}>{fit(["Launch curve", "Curve"], xg - 10)}</text>
          <text className="d-stage on" x={xg + 9} y={g.padT - 16}>{fit(["Pool: bids under the price", "Pool: bids", "Pool"], xb - xg - 14)}</text>
          <text className="d-stage on" x={xb + 9} y={g.padT - 16}>{fit(["Both sides", "Both"], g.pw - xb - 12)}</text>
          <path className="gl gl-b" d={`M0 ${g.volTop + g.volH}H${g.pw}`} />
          <text className="ax ax-h" x="0" y={g.volTop - 8}>Trading, by hour</text>
          <text className="ax" x={W} y={g.volTop + 4} textAnchor="end">{usdShort(g.vmax)}</text>

          <g clipPath={`url(#${id})`}>
            <path d={band} fill={`url(#${id}g)`} />
            <path className="s-bank" d={linePath(g.upper)} />
            <path className="s-bank" d={linePath(g.lower)} />
            {hours.map((h, i) => {
              const bh = Math.max(h.volumeUsd > 0 ? 1.5 : 0, (h.volumeUsd / g.vmax) * (g.volH - 18));
              return <rect key={h.t} x={(g.X(h.t) - g.bw / 2).toFixed(1)} y={(g.volTop + g.volH - bh).toFixed(1)} width={g.bw.toFixed(1)} height={bh.toFixed(1)} fill={i < g.gi ? `url(#${id}h)` : `url(#${id}v)`} opacity={i < g.gi ? 1 : 0.55} />;
            })}
            <path className="d-saved" d={saved} />
            <path className="d-added" d={added} />
            <path className="s-price" d={linePath(hours.map((h) => ({ x: g.X(h.t), y: g.Y(h.close) })))} />
          </g>
          <path className="d-grad" d={`M${xg.toFixed(1)} ${g.padT - 6}V${g.volTop + g.volH}`} />
          <path className="s-reb-m" d={`M${(xg - 4).toFixed(1)} ${g.padT - 10}h8l-4 6z`} />
          <path className="d-grad" d={`M${xb.toFixed(1)} ${g.padT - 6}V${g.padT + g.ph}`} />
          <path className="s-reb-m" d={`M${(xb - 4).toFixed(1)} ${g.padT - 10}h8l-4 6z`} />
          <g ref={cursor} className="s-cur">
            <path d={`M0 ${g.padT}V${g.volTop + g.volH}`} />
          </g>
        </svg>
      </div>
      <div className="depth-leg">
        <span><i className="lp"></i>Price</span>
        <span><i className="lb"></i>The router&apos;s liquidity</span>
        <span><i className="ls"></i>Fees saved</span>
        <span><i className="la"></i>Depth added</span>
      </div>
      <p className="depth-note">
        The rule drawn on the real hours of {pair}, {hourLabel(g.t0)} to {hourLabel(g.t1)} UTC. The price and the trading are the pool&apos;s own; the depth is drawn in step with that trading, without a dollar scale, since every token sets its own creator fee.
      </p>
    </div>
  );
}
