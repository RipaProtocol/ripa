// A pool's hourly price and the volume under it, from its real swaps.
import type { HourView } from "@/lib/types";
import { price } from "@/lib/format";

export function PriceChart({ hours, w = 900, h = 300 }: { hours: HourView[]; w?: number; h?: number }) {
  if (hours.length < 2) return <p className="note">The engine is still reading this pool&apos;s history.</p>;
  const vh = 60;
  const ph = h - vh - 22;
  const pw = w - 60;
  const lo = Math.min(...hours.map((x) => x.low));
  const hi = Math.max(...hours.map((x) => x.high));
  const pad = (hi - lo) * 0.08 || hi * 0.01;
  const Y = (v: number) => (((hi + pad - v) / (hi - lo + 2 * pad)) * ph).toFixed(1);
  const X = (i: number) => ((i / (hours.length - 1)) * pw).toFixed(1);
  const vmax = Math.max(...hours.map((x) => Number(x.volumeUsd)), 1);
  let s = "";
  for (let i = 0; i < 4; i++) {
    const t = lo + ((hi - lo) * (i + 0.5)) / 4;
    s += `<path class="gl" d="M0 ${Y(t)}H${pw}"/><text class="ax" x="${w}" y="${(Number(Y(t)) + 3.5).toFixed(1)}" text-anchor="end">${price(t)}</text>`;
  }
  const bw = Math.max(1, pw / hours.length - 1);
  hours.forEach((x, i) => {
    const bh = (Number(x.volumeUsd) / vmax) * vh;
    s += `<rect class="c-vol" x="${(Number(X(i)) - bw / 2).toFixed(1)}" y="${(ph + 8 + vh - bh).toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}"/>`;
  });
  s += `<path class="c-price" d="${hours.map((x, i) => `${i ? "L" : "M"}${X(i)} ${Y(x.close)}`).join("")}"/>`;
  for (let i = 0; i < 4; i++) {
    const di = Math.round(((hours.length - 1) * i) / 3);
    const d = new Date(hours[di]!.t * 1000);
    s += `<text class="ax" x="${X(di)}" y="${h - 4}" text-anchor="${i === 0 ? "start" : i === 3 ? "end" : "middle"}">${d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })} ${String(d.getUTCHours()).padStart(2, "0")}:00</text>`;
  }
  return <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Hourly price and volume" dangerouslySetInnerHTML={{ __html: s }} />;
}
