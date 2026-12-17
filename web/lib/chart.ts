// Small helpers every chart on the site shares: round axis values, a time axis that reads well at any span, and
// paths. All of it is plain arithmetic on the engine's numbers; nothing here invents a value.
import { price as fmtPrice } from "./format";

/** About `n` round values covering [lo, hi]. */
export function niceTicks(lo: number, hi: number, n = 4): number[] {
  if (!isFinite(lo) || !isFinite(hi) || hi <= lo) return [lo];
  const raw = (hi - lo) / Math.max(1, n);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

/** A price for an axis: as short as it can be while the ticks still differ. */
export function axisPrice(v: number, span: number): string {
  if (!isFinite(v) || v <= 0) return "0";
  if (v >= 1000) return v.toLocaleString("en-US", { maximumFractionDigits: span < 20 ? 1 : 0 });
  if (v >= 1) return v.toLocaleString("en-US", { minimumFractionDigits: span < 0.2 ? 3 : 2, maximumFractionDigits: span < 0.2 ? 3 : 2 });
  const digits = Math.max(2, Math.min(6, Math.ceil(-Math.log10(span || v)) + 2 - Math.max(0, Math.floor(-Math.log10(v)))));
  return v.toPrecision(Math.max(2, digits));
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n: number) => String(n).padStart(2, "0");

/** "17 Dec" (UTC). */
export function dayLabel(t: number): string {
  const d = new Date(t * 1000);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
/** "17 Dec 14:00" (UTC). */
export function hourLabel(t: number): string {
  const d = new Date(t * 1000);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${two(d.getUTCHours())}:00`;
}
/** "14:00" (UTC). */
export function clockLabel(t: number): string {
  return `${two(new Date(t * 1000).getUTCHours())}:00`;
}

/** Marks for a time axis from t0 to t1 (unix seconds): midnights when the span is days, round hours when it is
 *  hours. At most `max` of them. */
export function timeTicks(t0: number, t1: number, max = 6): { t: number; label: string }[] {
  const span = t1 - t0;
  if (span <= 0) return [];
  const steps = [3600, 2 * 3600, 3 * 3600, 6 * 3600, 12 * 3600, 86_400, 2 * 86_400, 7 * 86_400, 14 * 86_400, 30 * 86_400];
  const step = steps.find((s) => span / s <= max) ?? steps[steps.length - 1]!;
  const out: { t: number; label: string }[] = [];
  for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) out.push({ t, label: step >= 86_400 ? dayLabel(t) : t % 86_400 === 0 ? dayLabel(t) : clockLabel(t) });
  return out;
}

/** How long a window is, in the words the site uses: "18 hours", "4 days". */
export function windowWords(days: number): string {
  if (days < 2) {
    const h = Math.max(1, Math.round(days * 24));
    return `${h} hour${h === 1 ? "" : "s"}`;
  }
  const d = Math.round(days);
  return `${d} days`;
}

/** The length of a backtest in days, from its own start and end (its `days` is rounded to a tenth). */
export function spanDays(b: { from: number; to: number; days: number }): number {
  return b.to > b.from ? (b.to - b.from) / 86_400 : b.days;
}

export function linePath(pts: { x: number; y: number }[]): string {
  let d = "";
  for (let i = 0; i < pts.length; i++) d += `${i ? "L" : "M"}${pts[i]!.x.toFixed(1)} ${pts[i]!.y.toFixed(1)}`;
  return d;
}

/** A range as steps in time: one segment for each stretch the banks stood still. */
export function rangeSegments<T extends { t: number; lower: number; upper: number }>(points: T[]): { t: number; lower: number; upper: number }[] {
  const segs: { t: number; lower: number; upper: number }[] = [];
  for (const p of points) {
    const s = segs[segs.length - 1];
    if (!s || Math.abs(s.lower - p.lower) / p.lower > 1e-9 || Math.abs(s.upper - p.upper) / p.upper > 1e-9) segs.push({ t: p.t, lower: p.lower, upper: p.upper });
  }
  return segs;
}

export { fmtPrice };
