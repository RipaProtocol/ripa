// Two small drawings used in every list. Spark: a pool's hourly closes as a line with a soft fill under it and a
// mark at the last price. RangeBar: where the price stands between a strategy's two banks. Both draw the engine's
// numbers as they are.
export function Spark({ closes, w = 132, h = 36, lower, upper }: { closes?: number[] | null; w?: number; h?: number; lower?: number; upper?: number }) {
  if (!closes || closes.length < 2) return <svg className="spark" viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden="true" />;
  const withBand = lower !== undefined && upper !== undefined && upper > lower;
  let lo = Math.min(...closes);
  let hi = Math.max(...closes);
  if (withBand) {
    // the band is shown when it is near the line; a range far away would flatten the line to nothing
    const span = hi - lo || hi * 0.01;
    if (lower! > lo - span * 2) lo = Math.min(lo, lower!);
    if (upper! < hi + span * 2) hi = Math.max(hi, upper!);
  }
  const pad = 3;
  const span = hi - lo || 1;
  const X = (i: number) => (i / (closes.length - 1)) * (w - 4);
  const Y = (v: number) => pad + ((hi - v) / span) * (h - pad * 2);
  const d = closes.map((v, i) => `${i ? "L" : "M"}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join("");
  const last = closes[closes.length - 1]!;
  const up = last >= closes[0]!;
  const yU = withBand ? Math.max(0, Math.min(h, Y(upper!))) : 0;
  const yL = withBand ? Math.max(0, Math.min(h, Y(lower!))) : 0;
  return (
    <svg className={`spark${up ? " up" : " down"}`} viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden="true">
      {withBand && yL - yU > 1 ? <rect className="sb" x="0" y={yU.toFixed(1)} width={w - 4} height={(yL - yU).toFixed(1)} /> : null}
      <path className="sa" d={`${d}L${(w - 4).toFixed(1)} ${h}L0 ${h}Z`} />
      <path className="sl" d={d} />
      <rect className="se" x={(w - 4 - 2.5).toFixed(1)} y={(Y(last) - 2.5).toFixed(1)} width="5" height="5" />
    </svg>
  );
}

/** The price between the two banks. `at` is 0 at the lower bank and 1 at the upper; outside them the mark sits at
 *  the edge and the bar says which side. */
export function RangeBar({ lower, upper, price }: { lower: number; upper: number; price: number }) {
  const at = upper > lower ? (price - lower) / (upper - lower) : 0.5;
  const inside = at >= 0 && at <= 1;
  const x = Math.max(0, Math.min(1, at));
  return (
    <span className={`rangebar${inside ? "" : " out"}`} role="img" aria-label={inside ? `The price is ${Math.round(x * 100)}% of the way from the lower bank to the upper` : at < 0 ? "The price is below the range" : "The price is above the range"}>
      <i style={{ left: `${(x * 100).toFixed(1)}%` }}></i>
    </span>
  );
}
