// Price and amount arithmetic in bigint. A decimal string is for reading; raw units are for arithmetic. Raw prices
// are token1 raw units per token0 raw unit.
import { getSqrtPriceAtTick } from "./tickmath.js";

export const Q96 = 1n << 96n;
export const Q192 = Q96 * Q96;

/** A decimal string of `value / 10^decimals`, exact. */
export function formatFixed(value: bigint, decimals: number): string {
  const neg = value < 0n;
  const v = neg ? -value : value;
  const s = v.toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals) || "0";
  const frac = decimals ? s.slice(s.length - decimals).replace(/0+$/, "") : "";
  return (neg ? "-" : "") + whole + (frac ? "." + frac : "");
}

/** Raw units from a decimal string, by its digits (never through a float), rounding down past `decimals`. */
export function parseFixed(value: string, decimals: number): bigint {
  const v = value.trim();
  if (!/^\d+(\.\d*)?$|^\.\d+$/.test(v)) throw new Error(`not a decimal amount: ${value}`);
  const [w = "0", f = ""] = v.split(".");
  return BigInt((w || "0") + f.slice(0, decimals).padEnd(decimals, "0"));
}

/** `amount` of token0 in token1 raw units at a sqrt price, rounded down. */
export function value0In1(amount0: bigint, sqrtPriceX96: bigint): bigint {
  return (((amount0 * sqrtPriceX96) / Q96) * sqrtPriceX96) / Q96;
}

/** `amount` of token1 in token0 raw units at a sqrt price, rounded down. */
export function value1In0(amount1: bigint, sqrtPriceX96: bigint): bigint {
  if (sqrtPriceX96 === 0n) return 0n;
  return (((amount1 * Q96) / sqrtPriceX96) * Q96) / sqrtPriceX96;
}

/** The price of token0 in token1 at a sqrt price, as a decimal string with `digits` decimals (rounded down),
 *  corrected for both tokens' decimals. */
export function priceString(sqrtPriceX96: bigint, dec0: number, dec1: number, digits = 6): string {
  const scale = 10n ** BigInt(digits);
  const v = (((sqrtPriceX96 * sqrtPriceX96 * 10n ** BigInt(dec0)) / Q192) * scale) / 10n ** BigInt(dec1);
  return formatFixed(v, digits);
}

/** The same price as a number, for charts and ratios only (never for amounts). */
export function priceNumber(sqrtPriceX96: bigint, dec0: number, dec1: number): number {
  const s = Number(sqrtPriceX96) / 2 ** 96;
  return s * s * 10 ** (dec0 - dec1);
}

/** The price of token0 in token1 at a tick, as a number corrected for decimals (charts and ratios only). */
export function tickToPrice(tick: number, dec0: number, dec1: number): number {
  return Math.pow(1.0001, tick) * 10 ** (dec0 - dec1);
}

/** The tick nearest a human price of token0 in token1 (charts and inputs only). */
export function priceToTick(price: number, dec0: number, dec1: number): number {
  return Math.round(Math.log(price / 10 ** (dec0 - dec1)) / Math.log(1.0001));
}

export function sqrtAtTick(tick: number): bigint {
  return getSqrtPriceAtTick(tick);
}

/** Integer square root (floor). */
export function sqrtBig(n: bigint): bigint {
  if (n < 0n) throw new Error("negative");
  if (n < 2n) return n;
  let x = 1n << BigInt(Math.ceil(n.toString(2).length / 2));
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) break;
    x = y;
  }
  while (x * x > n) x--;
  while ((x + 1n) * (x + 1n) <= n) x++;
  return x;
}

/** Basis points of a part over a whole, rounded toward zero; 0 when the whole is 0. */
export function bpsOf(part: bigint, whole: bigint): number {
  if (whole === 0n) return 0;
  return Number((part * 10_000n) / whole);
}
