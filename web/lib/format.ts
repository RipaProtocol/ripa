// Every number on the site goes through here.
const usdFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** "$19.4M", "$612K", "$8,412" from a decimal dollar string. */
export function usdShort(s: string | number | null | undefined): string {
  const n = Number(s ?? 0);
  if (!isFinite(n)) return "$0";
  const a = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${sign}$${(a / 1e3).toFixed(0)}K`;
  if (a >= 1) return `${sign}$${usdFmt.format(a)}`;
  return `${sign}$${a.toFixed(2)}`;
}

export function usd(s: string | number | null | undefined): string {
  const n = Number(s ?? 0);
  return `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Basis points as a signed percent: "+3.84%", "-1.92%" (a real minus sign). */
export function pctBps(bps: number | null | undefined, digits = 2): string {
  const v = (bps ?? 0) / 100;
  const s = Math.abs(v).toFixed(digits);
  return `${v < 0 && Number(s) !== 0 ? "−" : "+"}${s}%`;
}

export function pct(x: number, digits = 0): string {
  return `${(x * 100).toFixed(digits)}%`;
}

export function int(n: number | string | null | undefined): string {
  return Number(n ?? 0).toLocaleString("en-US");
}

/** A price with sensible precision for its size. */
export function price(x: number | string): string {
  const n = Number(x);
  if (!isFinite(n) || n <= 0) return "0";
  if (n >= 1000) return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (n >= 1) return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n.toPrecision(4);
}

export function shortAddr(a: string | null | undefined): string {
  if (!a) return "";
  return a.length > 20 ? `${a.slice(0, 6)}...${a.slice(-4)}` : a;
}

export function ago(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return "never";
  if (seconds < 90) return `${Math.max(0, Math.round(seconds))} s ago`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 172_800) return `${Math.round(seconds / 3600)} h ago`;
  return `${Math.round(seconds / 86_400)} days ago`;
}

export function date(t: number): string {
  return new Date(t * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** A raw amount as a decimal string with at most `digits` decimals. */
export function units(raw: string | bigint | null | undefined, decimals: number, digits = 4): string {
  if (raw === null || raw === undefined) return "0";
  const v = typeof raw === "bigint" ? raw : BigInt(raw || "0");
  const neg = v < 0n;
  const a = neg ? -v : v;
  const s = a.toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals) || "0";
  const frac = s.slice(s.length - decimals).slice(0, digits).replace(/0+$/, "");
  return `${neg ? "-" : ""}${Number(whole).toLocaleString("en-US")}${frac ? "." + frac : ""}`;
}
