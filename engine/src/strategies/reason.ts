// Phase 15: a plain reason for every range, written from the numbers that set it. Nothing in it is a forecast: it
// says what the rule saw, what it chose, and what the same rule did on the pool's own history.
import type { Preset } from "ripa-sdk";

export interface ReasonInput {
  preset: Preset;
  base: string;
  quote: string;
  /** mean hourly move in ticks, and the half width the rule chose */
  vol: number;
  half: number;
  lowerPrice: string;
  upperPrice: string;
  side: 0 | 1 | 2;
  /** below or above the price, for a one-sided range, in the pair's own terms */
  belowPrice: boolean;
  days: number;
  inRange: number;
  rebalances: number;
  netBps: number;
}

const pct = (ticks: number) => {
  const p = (Math.pow(1.0001, ticks) - 1) * 100;
  return p >= 10 ? p.toFixed(0) : p >= 1 ? p.toFixed(1) : p.toFixed(2);
};

export function reasonFor(r: ReasonInput): string {
  const p = r.preset;
  const parts: string[] = [];
  const bound = r.half <= p.minHalf ? " the rule's narrowest setting," : r.half >= p.maxHalf ? " the rule's widest setting," : "";
  if (p.kind === "stable") {
    parts.push(`${r.base} and ${r.quote} trade close to one price, so the banks sit ${pct(r.half)}% either side of it, from ${r.lowerPrice} to ${r.upperPrice}.`);
  } else if (r.side !== 0) {
    parts.push(
      `${r.base} moved about ${pct(r.vol)}% in a typical hour over the last 12 hours. The range holds one token ${r.belowPrice ? "below" : "above"} the price, from ${r.lowerPrice} to ${r.upperPrice} ${r.quote},${bound} and turns it into the other only if the price moves through it.`,
    );
  } else {
    const verb = p.kind === "follow" ? "and moves back to the price whenever it drifts a quarter of the way to a bank" : "";
    parts.push(
      `${r.base} moved about ${pct(r.vol)}% in a typical hour over the last 12 hours, so the ${p.name.toLowerCase()} rule sets each bank ${pct(r.half)}% from the price,${bound} from ${r.lowerPrice} to ${r.upperPrice} ${r.quote}${verb ? ", " + verb : ""}.`,
    );
  }
  const hrs = Math.round(r.days * 24);
  const days = r.days >= 2 ? `${Math.round(r.days)} days` : `${hrs} hour${hrs === 1 ? "" : "s"}`;
  parts.push(`Run on the last ${days} of this pool, the same rule kept the price in range ${Math.round(r.inRange * 100)}% of the time with ${r.rebalances} rebalance${r.rebalances === 1 ? "" : "s"}, and ${r.netBps >= 0 ? "came out ahead of" : "trailed"} simply holding the tokens.`);
  return parts.join(" ").replace(/\s+,/g, ",");
}
