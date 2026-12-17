// A strategy's range over its backtest: the band between the two banks, the banks themselves, a dotted line at each
// rebalance, the price with a soft fill under it, and its last point. Real data only: the banks come from the
// backtest's points, and the price is the pool's own hourly closes when the page has them (the backtest's points are
// a day apart, the pool's hours show the river itself). Everything sits on one time axis. With `axes`, the prices
// are marked on the right and the days along the foot.
import type { Point } from "@/lib/types";
import { axisPrice, niceTicks, rangeSegments, timeTicks } from "@/lib/chart";

export interface Tick {
  t: number;
  close: number;
}

export function MiniRange({ points, hours, w = 320, h = 120, className = "mini", axes = false }: { points: Point[]; hours?: Tick[]; w?: number; h?: number; className?: string; axes?: boolean }) {
  if (!points || points.length < 2) return <svg className={className} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" />;
  const t0 = points[0]!.t;
  // named from the data, so the server and the browser agree on it
  const id = `mr${(t0 % 100000).toString(36)}${Math.abs(Math.round(points[0]!.lower * 1e6) % 99991).toString(36)}${w}${points.length}`;
  const t1 = Math.max(points[points.length - 1]!.t, t0 + 1);
  const line = (hours ?? []).filter((x) => x.t >= t0 && x.t <= t1 && x.close > 0).map((x) => ({ t: x.t, price: x.close }));
  // the pool's hours only when they cover the backtest; otherwise the backtest's own prices
  const dense = line.length >= points.length * 2 && line[0]!.t - t0 < (t1 - t0) * 0.2 && t1 - line[line.length - 1]!.t < (t1 - t0) * 0.2;
  const every = Math.max(1, Math.ceil(line.length / Math.max(60, w / 2)));
  const path = dense ? line.filter((_, i) => i % every === 0 || i === line.length - 1) : points.map((p) => ({ t: p.t, price: p.price }));
  const lo0 = Math.min(...points.map((p) => p.lower), ...path.map((p) => p.price));
  const hi0 = Math.max(...points.map((p) => p.upper), ...path.map((p) => p.price));
  const padR = axes ? 62 : 0;
  const padB = axes ? 24 : 0;
  const pw = w - padR;
  const ph = h - padB;
  const pad = Math.max(8, ph * 0.07);
  const span = hi0 - lo0 || 1;
  const Y = (v: number) => pad + ((hi0 - v) / span) * (ph - pad * 2);
  const X = (t: number) => ((t - t0) / (t1 - t0)) * pw;
  const segs = rangeSegments(points);
  let band = "";
  let banks = "";
  let reb = "";
  segs.forEach((s, k) => {
    const x0 = X(s.t);
    const x1 = X(k + 1 < segs.length ? segs[k + 1]!.t : t1);
    band += `<rect x="${x0.toFixed(1)}" y="${Y(s.upper).toFixed(1)}" width="${Math.max(0, x1 - x0).toFixed(1)}" height="${(Y(s.lower) - Y(s.upper)).toFixed(1)}" fill="url(#${id})"/>`;
    banks += `M${x0.toFixed(1)} ${Y(s.upper).toFixed(1)}H${x1.toFixed(1)}M${x0.toFixed(1)} ${Y(s.lower).toFixed(1)}H${x1.toFixed(1)}`;
    if (k) reb += `<path class="r" d="M${x0.toFixed(1)} 0V${ph}"/>`;
  });
  const price = path.map((p, i) => `${i ? "L" : "M"}${X(p.t).toFixed(1)} ${Y(p.price).toFixed(1)}`).join("");
  const last = path[path.length - 1]!;
  let ax = "";
  if (axes) {
    for (const v of niceTicks(lo0, hi0, 4)) ax += `<path class="gl" d="M0 ${Y(v).toFixed(1)}H${pw}"/><text class="ax" x="${w}" y="${(Y(v) + 3.5).toFixed(1)}" text-anchor="end">${axisPrice(v, span)}</text>`;
    for (const t of timeTicks(t0, t1, 6)) {
      const x = X(t.t);
      ax += `<text class="ax" x="${x.toFixed(1)}" y="${h - 5}" text-anchor="${x < 24 ? "start" : x > pw - 24 ? "end" : "middle"}">${t.label}</text>`;
    }
    ax += `<path class="gl gl-b" d="M0 ${ph}H${pw}"/>`;
  }
  const html =
    `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--accent)" stop-opacity=".2"/><stop offset=".5" stop-color="var(--accent)" stop-opacity=".06"/><stop offset="1" stop-color="var(--accent)" stop-opacity=".2"/></linearGradient>` +
    `<linearGradient id="${id}a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--ink)" stop-opacity=".1"/><stop offset="1" stop-color="var(--ink)" stop-opacity="0"/></linearGradient></defs>` +
    `${ax}${band}${reb}<path d="${price}L${X(last.t).toFixed(1)} ${ph}L${X(path[0]!.t).toFixed(1)} ${ph}Z" fill="url(#${id}a)"/><path class="b" d="${banks}"/><path class="p" d="${price}"/><rect class="e" x="${(X(last.t) - 3).toFixed(1)}" y="${(Y(last.price) - 3).toFixed(1)}" width="6" height="6"/>`;
  return <svg className={className} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} />;
}
