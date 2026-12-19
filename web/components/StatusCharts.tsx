// The status page's drawings, made on the server from the engine's track record. Every mark is a counted figure: a
// day or an hour with nothing counted has no mark, and is never drawn as if it had gone well. The note that follows
// the pointer comes from each mark's data-tip (see ChartFx).
import type { DayState, History } from "@/lib/types";
import { clockLabel, dayLabel, hourLabel, niceTicks } from "@/lib/chart";
import { int } from "@/lib/format";

const DAY = 86_400;

/** "8.6M", "412K", "1,204". */
export function short(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e9) return `${(n / 1e9).toFixed(a >= 1e10 ? 0 : 1)}B`;
  if (a >= 1e6) return `${(n / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
  if (a >= 1e4) return `${(n / 1e3).toFixed(a >= 1e5 ? 0 : 1)}K`;
  return int(Math.round(n));
}

/** A share of time as a percent that never rounds up to 100. */
export function upPct(x: number | null | undefined): string {
  if (x === null || x === undefined) return "no data";
  if (x >= 1) return "100%";
  return `${(Math.floor(x * 10_000) / 100).toFixed(2)}%`;
}

const STATE_WORD: Record<DayState, string> = { ok: "On time", warn: "Partly late", err: "Down or failing", none: "No data" };

export function UptimeBars({ parts, labels }: { parts: History["uptime"]["parts"]; labels: Record<string, string> }) {
  const first = parts[0]?.days[0]?.day ?? 0;
  const n = parts[0]?.days.length ?? 0;
  return (
    <div className="up">
      {parts.map((p) => (
        <div className="up-row" key={p.key}>
          <span className="up-k">{labels[p.key] ?? p.key}</span>
          <div className="up-bars" role="img" aria-label={`${labels[p.key] ?? p.key}: ${p.uptime === null ? "no data yet" : `on time ${upPct(p.uptime)} of the time noted`}`}>
            {p.days.map((d) => (
              <i
                key={d.day}
                className={`ub ${d.state}`}
                data-tip={
                  d.state === "none"
                    ? `${dayLabel(d.day)}\nNo data|before the record began`
                    : `${dayLabel(d.day)}\n${STATE_WORD[d.state]}|${upPct(d.uptime)}\nNoted|${int(d.minutes)} min\nLate|${int(d.slow)} min\nFailing|${int(d.err)} min\nNo answer|${int(d.down)} min`
                }
              ></i>
            ))}
          </div>
          <span className="up-v">{p.uptime === null ? "" : upPct(p.uptime)}</span>
        </div>
      ))}
      <div className="up-row up-foot" aria-hidden="true">
        <span className="up-k"></span>
        <div className="up-axis">
          <span>{dayLabel(first)}</span>
          <span>{n} days, one bar a day (UTC)</span>
          <span>Today</span>
        </div>
        <span className="up-v"></span>
      </div>
      <div className="lg">
        <span><i className="ub ok"></i>On time</span>
        <span><i className="ub warn"></i>Partly late</span>
        <span><i className="ub err"></i>Down or failing</span>
        <span><i className="ub none"></i>No data</span>
      </div>
    </div>
  );
}

export interface LineSeries {
  key: string;
  label: string;
  cls: string;
  at: (h: History["speed"]["hours"][number]) => number | null;
}

/** One or two lines over the hours, on one axis that starts at zero. */
export function Lines({ hours, series, unit, digits = 0, name }: { hours: History["speed"]["hours"]; series: LineSeries[]; unit: string; digits?: number; name: string }) {
  const pts = hours.filter((h) => series.some((s) => s.at(h) !== null));
  if (!pts.length) return null;
  const t0 = pts[0]!.t;
  const t1 = pts[pts.length - 1]!.t;
  const span = Math.max(3600, t1 - t0);
  const top = Math.max(...pts.flatMap((h) => series.map((s) => s.at(h) ?? 0)), 0);
  const ticks = niceTicks(0, top > 0 ? top * 1.12 : 1, 3);
  const max = Math.max(ticks[ticks.length - 1] ?? 1, top) || 1;
  const X = (t: number) => (pts.length === 1 ? 50 : ((t - t0) / span) * 100);
  const Y = (v: number) => 100 - (v / max) * 100;
  const fmt = (v: number) => `${v.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: v < 10 ? Math.max(digits, 1) : digits })} ${unit}`;
  const step = pts.length > 1 ? 100 / (pts.length - 1) : 100;
  const days = span > 36 * 3600;
  // marks on the time axis: a few round hours, or midnights when the window is days
  const every = days ? DAY : span > 12 * 3600 ? 6 * 3600 : span > 4 * 3600 ? 2 * 3600 : 3600;
  const marks: number[] = [];
  for (let t = Math.ceil(t0 / every) * every; t <= t1; t += every) marks.push(t);
  return (
    <div className="lc" role="img" aria-label={`${name}, by the hour`}>
      <div className="lc-plot">
        <div className="lc-in">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {ticks.map((v) => (
            <path key={v} className={v === 0 ? "gl gl-b" : "gl"} d={`M0 ${Y(v).toFixed(2)}H100`} vectorEffect="non-scaling-stroke" />
          ))}
          {series.map((s) => {
            let d = "";
            let pen = false;
            for (const h of pts) {
              const v = s.at(h);
              if (v === null) {
                pen = false;
                continue;
              }
              d += `${pen ? "L" : "M"}${X(h.t).toFixed(2)} ${Y(v).toFixed(2)}`;
              pen = true;
            }
            return <path key={s.key} className={`ln ${s.cls}`} d={d} vectorEffect="non-scaling-stroke" />;
          })}
        </svg>
        {pts.map((h) => {
          // each hour's column reaches half way to its neighbours and never past the plot; --x is the hour itself
          const x = X(h.t);
          const l = Math.max(0, x - step / 2);
          const r = Math.min(100, x + step / 2);
          return (
            <div
              key={h.t}
              className={`lc-col${pts.length === 1 ? " solo" : ""}`}
              style={{ left: `${l.toFixed(3)}%`, width: `${(r - l).toFixed(3)}%`, ["--x" as string]: `${(((x - l) / (r - l || 1)) * 100).toFixed(2)}%` }}
              data-tip={`${hourLabel(h.t)} UTC\n${series.map((s) => `${s.label}|${s.at(h) === null ? "none" : fmt(s.at(h)!)}`).join("\n")}${h.requests ? `\nRequests|${int(h.requests)}` : ""}`}
            >
              {series.map((s) => (s.at(h) === null ? null : <i key={s.key} className={s.cls} style={{ top: `${Y(s.at(h)!).toFixed(2)}%` }}></i>))}
            </div>
          );
        })}
        </div>
        {ticks.map((v) => (
          <span key={v} className="lc-y" style={{ top: `${Y(v).toFixed(2)}%` }}>{v === 0 ? "0" : fmt(v)}</span>
        ))}
      </div>
      <div className="lc-x" aria-hidden="true">
        {marks.length >= 2 ? (
          marks.map((t) => (
            <span key={t} style={{ left: `${X(t).toFixed(2)}%` }}>{days ? dayLabel(t) : clockLabel(t)}</span>
          ))
        ) : (
          <span style={{ left: `${X(t1).toFixed(2)}%` }}>{hourLabel(t1)}</span>
        )}
      </div>
    </div>
  );
}

/** One figure per day as thin bars on a zero baseline. A day without a figure has no bar. */
export function DayBars({ days, unit, name, tall = false }: { days: { day: number; v: number | null; partial?: boolean }[]; unit: string; name: string; tall?: boolean }) {
  const max = Math.max(1, ...days.map((d) => d.v ?? 0));
  const has = days.some((d) => (d.v ?? 0) > 0);
  return (
    <div className={`db${tall ? " tall" : ""}`} role="img" aria-label={`${name} per day`}>
      <div className="db-plot">
        {has ? <span className="db-max">{short(max)}</span> : <span className="db-none">None yet</span>}
        {days.map((d) => (
          <div key={d.day} className="db-col" data-tip={`${dayLabel(d.day)}${d.partial ? ", so far" : ""}\n${name}|${d.v === null ? "not counted" : `${int(d.v)}${unit ? ` ${unit}` : ""}`}`}>
            {d.v !== null && d.v > 0 ? <i className={d.partial ? "part" : undefined} style={{ height: `${Math.max(2, (d.v / max) * 100).toFixed(1)}%` }}></i> : null}
          </div>
        ))}
      </div>
      <div className="db-x" aria-hidden="true">
        <span>{dayLabel(days[0]!.day)}</span>
        <span>Today</span>
      </div>
    </div>
  );
}

/** The last `n` days up to today, each with its figure or none. */
export function daySlots<T extends { day: number }>(rows: T[], today: number, n: number, pick: (r: T) => number | null): { day: number; v: number | null; partial: boolean }[] {
  const by = new Map(rows.map((r) => [r.day, r]));
  const out = [];
  for (let d = today - (n - 1) * DAY; d <= today; d += DAY) {
    const r = by.get(d);
    out.push({ day: d, v: r ? pick(r) : null, partial: d === today });
  }
  return out;
}
