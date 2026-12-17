// Phase 5: which pools are real. A pool that trades is read (price, liquidity in range, its tokens) and checked:
//   - its contract is the factory's own (anyone can deploy a contract that emits a Uniswap-shaped event),
//   - neither token is a lookalike of USDG, WETH or a stock token,
//   - it holds at least RIPA_MIN_DEPTH_CENTS within 2% of its price,
//   - its price agrees with the real price (Chainlink) within 5% when both sides have one,
//   - its volume is not wash trading (washCheck, once its swaps have been read),
//   - a v4 pool's hook cannot act on adding or removing liquidity (a vault could not sit there safely).
// What passes is listed; what does not keeps its reasons, and the API shows both.
import { encodeAbiParameters, keccak256, parseAbi, type PublicClient } from "viem";
import { NATIVE, UNISWAP, getSqrtPriceAtTick, hookAllowsVault, knownToken } from "ripa-sdk";
import type { DB } from "../db.js";
import { getLogsSplit, rawGetLogs } from "../chain/client.js";
import { centsOf, type UsdPrice } from "./prices.js";
import { readTokens, tokenRow } from "./tokens.js";
import { TOPIC } from "./events.js";
import { poolFromLog } from "./discover.js";

const V3 = parseAbi([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function fee() view returns (uint24)",
  "function tickSpacing() view returns (int24)",
  "function factory() view returns (address)",
  "function slot0() view returns (uint160, int24, uint16, uint16, uint16, uint8, bool)",
  "function liquidity() view returns (uint128)",
]);
const V2 = parseAbi(["function token0() view returns (address)", "function token1() view returns (address)", "function factory() view returns (address)", "function getReserves() view returns (uint112, uint112, uint32)"]);
const POSM = parseAbi(["function poolKeys(bytes25) view returns (address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks)"]);
const STATE_VIEW = parseAbi(["function getSlot0(bytes32) view returns (uint160, int24, uint24, uint24)", "function getLiquidity(bytes32) view returns (uint128)"]);

export interface PoolRow {
  id: string;
  version: number;
  token0: string;
  token1: string;
  fee: number;
  tick_spacing: number;
  hooks: string;
  created_block: number;
}

export interface PoolReading {
  sqrtPriceX96: bigint;
  tick: number;
  liquidity: bigint;
}

const Q96 = 1n << 96n;

/** Cents held within 2% of the price on each side. When only one side has a dollar price, the other side is counted
 *  at the same value (the band is symmetric). Pure, for tests. */
/** sqrt(1.02) in Q96, for the 2% depth band. */
let SQRT_102_X96 = 0n;

export function depthCents(r: PoolReading, d0: number, d1: number, p0: UsdPrice | undefined, p1: UsdPrice | undefined): bigint {
  if (r.liquidity === 0n || r.sqrtPriceX96 === 0n || (!p0 && !p1)) return 0n;
  if (!SQRT_102_X96) SQRT_102_X96 = sqrtBig((102n * Q96 * Q96) / 100n);
  const up = (r.sqrtPriceX96 * SQRT_102_X96) / Q96;
  const down = (r.sqrtPriceX96 * Q96) / SQRT_102_X96;
  const amount0 = (r.liquidity * Q96 * (up - r.sqrtPriceX96)) / up / r.sqrtPriceX96;
  const amount1 = (r.liquidity * (r.sqrtPriceX96 - down)) / Q96;
  const c0 = p0 ? centsOf(amount0, d0, p0.usd8) : null;
  const c1 = p1 ? centsOf(amount1, d1, p1.usd8) : null;
  return (c0 ?? c1!) + (c1 ?? c0!);
}

/** The pool's price against the real one, in basis points, when both tokens have a dollar price; null otherwise. */
export function priceGapBps(sqrtPriceX96: bigint, d0: number, d1: number, p0: UsdPrice | undefined, p1: UsdPrice | undefined): number | null {
  if (!p0 || !p1 || sqrtPriceX96 === 0n) return null;
  // the real price of token0 in token1 raw units, Q96: p0/p1 * 10^d1 / 10^d0
  const real = (p0.usd8 * 10n ** BigInt(d1) * Q96) / (p1.usd8 * 10n ** BigInt(d0));
  const pool = (sqrtPriceX96 * sqrtPriceX96) / Q96;
  if (real === 0n) return null;
  const diff = pool > real ? pool - real : real - pool;
  return Number((diff * 10_000n) / real);
}

export const MAX_PRICE_GAP_BPS = 500;

export class Census {
  constructor(
    private db: DB,
    private client: PublicClient,
    private minDepthCents: bigint,
  ) {}

  pool(id: string): PoolRow | null {
    return (this.db.prepare("SELECT * FROM pools WHERE id = ?").get(id.toLowerCase()) as PoolRow | undefined) ?? null;
  }

  /** Pools a swap pointed at that discovery has not reached yet: v3 and v2 read from the pool (and their factory
   *  checked), v4 from its Initialize event. A contract that is not the factory's pool is never added. */
  async resolve(ids: { pool: string; version: number }[], deep = false): Promise<void> {
    const missing = ids.filter((p) => !this.pool(p.pool));
    const put = this.db.prepare("INSERT OR IGNORE INTO pools (id, version, token0, token1, fee, tick_spacing, hooks, created_block) VALUES (?,?,?,?,?,?,?,?)");
    const v3 = missing.filter((p) => p.version === 3);
    if (v3.length) {
      const fns = ["token0", "token1", "fee", "tickSpacing", "factory"] as const;
      const r = (await this.client.multicall({ contracts: v3.flatMap((p) => fns.map((fn) => ({ address: p.pool as `0x${string}`, abi: V3, functionName: fn }))) as never, allowFailure: true, batchSize: 16_384 })) as { status: string; result?: unknown }[];
      v3.forEach((p, i) => {
        const x = r.slice(i * 5, i * 5 + 5);
        if (x.some((y) => y.status !== "success")) return;
        if (String(x[4]!.result).toLowerCase() !== UNISWAP.v3Factory) return;
        put.run(p.pool, 3, String(x[0]!.result).toLowerCase(), String(x[1]!.result).toLowerCase(), Number(x[2]!.result), Number(x[3]!.result), NATIVE, 0);
      });
    }
    const v2 = missing.filter((p) => p.version === 2);
    if (v2.length) {
      const fns = ["token0", "token1", "factory"] as const;
      const r = (await this.client.multicall({ contracts: v2.flatMap((p) => fns.map((fn) => ({ address: p.pool as `0x${string}`, abi: V2, functionName: fn }))) as never, allowFailure: true, batchSize: 16_384 })) as { status: string; result?: unknown }[];
      v2.forEach((p, i) => {
        const x = r.slice(i * 3, i * 3 + 3);
        if (x.some((y) => y.status !== "success")) return;
        if (String(x[2]!.result).toLowerCase() !== UNISWAP.v2Factory) return;
        put.run(p.pool, 2, String(x[0]!.result).toLowerCase(), String(x[1]!.result).toLowerCase(), 3000, 0, NATIVE, 0);
      });
    }
    let v4 = missing.filter((p) => p.version === 4);
    // most v4 pools with liquidity were opened through Uniswap's PositionManager, which keeps every key it has seen:
    // one multicall finds them, each checked against its id. The rest are looked up by their Initialize event.
    if (v4.length) {
      const r = (await this.client.multicall({ contracts: v4.map((p) => ({ address: UNISWAP.positionManager, abi: POSM, functionName: "poolKeys", args: [p.pool.slice(0, 52)] })) as never, allowFailure: true, batchSize: 16_384 })) as { status: string; result?: readonly [string, string, number, number, string] }[];
      const found = new Set<string>();
      v4.forEach((p, i) => {
        const x = r[i]!;
        if (x.status !== "success" || !x.result) return;
        const [c0, c1, fee, ts, hooks] = x.result;
        const id = keccak256(encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }], [c0 as `0x${string}`, c1 as `0x${string}`, fee, ts, hooks as `0x${string}`]));
        if (id.toLowerCase() !== p.pool) return;
        put.run(p.pool, 4, c0.toLowerCase(), c1.toLowerCase(), Number(fee), Number(ts), hooks.toLowerCase(), 0);
        found.add(p.pool);
      });
      v4 = v4.filter((p) => !found.has(p.pool));
    }
    // the rest (pools opened without the PositionManager, mostly launchpad pools whose liquidity pays no LP fee) are
    // looked up by their Initialize event only when asked for one by one: a sweep of the whole chain per census
    // would cost minutes for pools no strategy can use
    if (!deep) return;
    for (let i = 0; i < v4.length; i += 300) {
      const ids4 = v4.slice(i, i + 300).map((p) => p.pool as `0x${string}`);
      const head = await this.client.getBlockNumber();
      for (let a = 0n; a <= head; a += 9_000_000n) {
        const b = a + 8_999_999n > head ? head : a + 8_999_999n;
        for (const l of await getLogsSplit((x, y) => rawGetLogs(this.client, { address: UNISWAP.poolManager, fromBlock: x, toBlock: y, topics: [TOPIC.v4Initialize, ids4] }), a, b)) {
          const row = poolFromLog("v4", l);
          if (row) put.run(row.id, 4, row.token0, row.token1, row.fee, row.tickSpacing, row.hooks, row.block);
        }
      }
    }
  }

  /** Price and liquidity of each pool now, in a multicall (v4 through the StateView). */
  async read(pools: PoolRow[]): Promise<Map<string, PoolReading>> {
    const out = new Map<string, PoolReading>();
    const calls: { address: `0x${string}`; abi: unknown; functionName: string; args?: unknown[] }[] = [];
    for (const p of pools) {
      if (p.version === 3) calls.push({ address: p.id as `0x${string}`, abi: V3, functionName: "slot0" }, { address: p.id as `0x${string}`, abi: V3, functionName: "liquidity" });
      else if (p.version === 4) calls.push({ address: UNISWAP.stateView, abi: STATE_VIEW, functionName: "getSlot0", args: [p.id] }, { address: UNISWAP.stateView, abi: STATE_VIEW, functionName: "getLiquidity", args: [p.id] });
      else calls.push({ address: p.id as `0x${string}`, abi: V2, functionName: "getReserves" }, { address: p.id as `0x${string}`, abi: V2, functionName: "getReserves" });
    }
    const r = (await this.client.multicall({ contracts: calls as never, allowFailure: true, batchSize: 16_384 })) as { status: string; result?: unknown }[];
    pools.forEach((p, i) => {
      const a = r[i * 2]!;
      const b = r[i * 2 + 1]!;
      if (a.status !== "success" || b.status !== "success") return;
      if (p.version === 2) {
        const [r0, r1] = a.result as [bigint, bigint];
        if (r0 === 0n || r1 === 0n) return;
        // a v2 pair as concentrated liquidity across every price: L = sqrt(r0 r1), sqrtP = sqrt(r1 / r0)
        const liq = sqrtBig(r0 * r1);
        const sqrtP = sqrtBig((r1 << 192n) / r0);
        out.set(p.id, { sqrtPriceX96: sqrtP, tick: 0, liquidity: liq });
        return;
      }
      const s = a.result as readonly [bigint, number];
      out.set(p.id, { sqrtPriceX96: s[0], tick: Number(s[1]), liquidity: b.result as bigint });
    });
    return out;
  }

  /** Reads and checks the given pools, and stores what it found. */
  async check(ids: { pool: string; version: number }[], prices: Map<string, UsdPrice>, wash: (pool: string) => string | null = () => null): Promise<void> {
    await this.resolve(ids);
    const rows = ids.map((p) => this.pool(p.pool)).filter((p): p is PoolRow => !!p);
    await readTokens(this.db, this.client, rows.flatMap((p) => [p.token0, p.token1]));
    const readings = await this.read(rows);
    const head = Number(await this.client.getBlockNumber());
    const now = Math.floor(Date.now() / 1000);
    const putState = this.db.prepare("INSERT OR REPLACE INTO pool_state (id, sqrt_price, tick, liquidity, depth_cents, block, at) VALUES (?,?,?,?,?,?,?)");
    const putCheck = this.db.prepare("INSERT OR REPLACE INTO pool_checks (id, listed, flags, checked_at) VALUES (?,?,?,?)");
    this.db.transaction(() => {
      for (const p of rows) {
        const flags: string[] = [];
        const t0 = tokenRow(this.db, p.token0);
        const t1 = tokenRow(this.db, p.token1);
        const r = readings.get(p.id);
        if (!t0 || !t1 || t0.decimals < 0 || t1.decimals < 0) flags.push("unreadable token");
        if (t0?.lookalike) flags.push(`lookalike ${t0.symbol} (${t0.lookalike})`);
        if (t1?.lookalike) flags.push(`lookalike ${t1.symbol} (${t1.lookalike})`);
        const p0 = prices.get(p.token0);
        const p1 = prices.get(p.token1);
        if (!p0 && !p1) flags.push("no dollar price on either side");
        let depth = 0n;
        if (r && t0 && t1 && t0.decimals >= 0 && t1.decimals >= 0) {
          depth = depthCents(r, t0.decimals, t1.decimals, p0, p1);
          const gap = priceGapBps(r.sqrtPriceX96, t0.decimals, t1.decimals, p0, p1);
          if (gap !== null && gap > MAX_PRICE_GAP_BPS) flags.push(`price ${(gap / 100).toFixed(1)}% from the real price`);
          putState.run(p.id, r.sqrtPriceX96.toString(), r.tick, r.liquidity.toString(), depth.toString(), head, now);
        } else if (!r) flags.push("no price");
        if (depth < this.minDepthCents) flags.push("thin");
        if (p.version !== 2 && (p.fee & 0x7fffff) === 0 && !(p.fee & 0x800000)) flags.push("pays no fee to liquidity providers");
        if (p.version === 4 && !hookAllowsVault(p.hooks)) flags.push("hook can act on liquidity");
        const w = wash(p.id);
        if (w) flags.push(w);
        putCheck.run(p.id, flags.length ? 0 : 1, JSON.stringify(flags), now);
      }
    })();
  }

  listed(): (PoolRow & { depth_cents: string; sqrt_price: string; tick: number; liquidity: string })[] {
    return this.db
      .prepare("SELECT p.*, s.depth_cents, s.sqrt_price, s.tick, s.liquidity FROM pools p JOIN pool_checks c ON c.id = p.id JOIN pool_state s ON s.id = p.id WHERE c.listed = 1 ORDER BY CAST(s.depth_cents AS INTEGER) DESC")
      .all() as never;
  }
}

function sqrtBig(n: bigint): bigint {
  if (n < 2n) return n;
  let x = 1n << BigInt(Math.ceil(n.toString(2).length / 2));
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) break;
    x = y;
  }
  return x;
}

export { getSqrtPriceAtTick, knownToken };
