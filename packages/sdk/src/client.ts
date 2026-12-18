// The engine's API from code: pools, strategies, backtests, vaults, a wallet's holdings, fee-funded liquidity and the
// token, plus deposits and withdrawals built as transactions ready to sign.
import { createPublicClient, http, type PublicClient } from "viem";
import { PUBLIC_RPC, robinhoodChain } from "./chain.js";
import { RipaVaultAbi } from "./abis.js";
import { prepareDeposit, prepareOpenVault, prepareWithdraw, quoteShares, lessBps, type PoolKey, type Tx } from "./prepare.js";
import { parseFixed } from "./math.js";
import { NATIVE } from "./addresses.js";

/** The public engine, behind the site. Your own engine works the same: pass its address or set RIPA_ENGINE_URL. */
export const DEFAULT_ENGINE = "https://ripaprotocol.fun/api/engine";

export interface RipaOptions {
  /** where the engine answers (RIPA_ENGINE_URL, then the public engine, by default) */
  engine?: string;
  rpc?: string;
  fetch?: typeof fetch;
}

export interface Contracts {
  chainId: number;
  factory: `0x${string}` | null;
  routerFactory: `0x${string}` | null;
  token: `0x${string}` | null;
  burnPot: `0x${string}` | null;
}

type Json = Record<string, unknown>;

export class Ripa {
  readonly engine: string;
  readonly chain: PublicClient;
  private f: typeof fetch;

  constructor(o: RipaOptions = {}) {
    const env = typeof process !== "undefined" ? process.env?.RIPA_ENGINE_URL : undefined;
    const engine = o.engine || env || DEFAULT_ENGINE;
    this.engine = engine.replace(/\/$/, "");
    this.f = o.fetch ?? fetch;
    this.chain = createPublicClient({ chain: robinhoodChain, transport: http(o.rpc ?? PUBLIC_RPC) }) as PublicClient;
  }

  async get<T = Json>(path: string): Promise<T> {
    const r = await this.f(this.engine + path);
    if (!r.ok) throw new Error(`${path}: ${r.status} ${(await r.text()).slice(0, 200)}`);
    return (await r.json()) as T;
  }

  contracts(): Promise<Contracts> {
    return this.get("/api/contracts");
  }
  pools(): Promise<{ pools: Json[] }> {
    return this.get("/api/pools");
  }
  pool(id: string): Promise<Json> {
    return this.get(`/api/pools/${id}`);
  }
  /** Live strategies, best first. `pool` is a pool id or a pair as people read it, e.g. "NVDA/USDG". */
  async strategies(o: { pool?: string; kind?: string } = {}): Promise<(Json & { id: string; pair: string; pool: string; presetId: number })[]> {
    const q = o.pool && o.pool.startsWith("0x") ? `?pool=${o.pool}` : "";
    const { strategies } = await this.get<{ strategies: (Json & { id: string; pair: string; pool: string; presetId: number; kind: string })[] }>(`/api/strategies${q}`);
    return strategies.filter((s) => (!o.pool || o.pool.startsWith("0x") || s.pair.toLowerCase() === o.pool.toLowerCase()) && (!o.kind || s.kind === o.kind));
  }
  strategy(id: string): Promise<Json> {
    const [pool, preset] = id.split(":");
    return this.get(`/api/strategies/${pool}/${preset}`);
  }
  /** The strategy's own backtest over `days` (7, 30, 90 or 180, as far as the pool's history reaches). */
  async backtest(id: string, o: { days?: number } = {}): Promise<Json | null> {
    const s = await this.strategy(id);
    const b = (s.backtests as Record<string, Json>) ?? {};
    return b[String(o.days ?? 30)] ?? null;
  }
  /** A backtest of your own banks, in basis points below and above the price. */
  customBacktest(pool: string, o: { below: number; above: number; days?: number }): Promise<Json> {
    return this.get(`/api/backtest?pool=${pool}&below=${o.below}&above=${o.above}&days=${o.days ?? 30}`);
  }
  vaults(): Promise<{ vaults: Json[] }> {
    return this.get("/api/vaults");
  }
  vault(address: string): Promise<Json> {
    return this.get(`/api/vaults/${address}`);
  }
  wallet(address: string): Promise<{ positions: Json[] }> {
    return this.get(`/api/wallet/${address}`);
  }
  feeFunded(token?: string): Promise<Json> {
    return this.get(token ? `/api/feefunded/${token}` : "/api/feefunded");
  }
  token(): Promise<Json> {
    return this.get("/api/token");
  }
  status(): Promise<Json> {
    return this.get("/api/status");
  }

  /** Transactions for a deposit into a strategy: open its vault first when nobody has yet, approvals, the deposit.
   *  Amounts are decimal strings in each token's units, keyed by symbol (e.g. { USDG: "2500" }). */
  async deposit(id: string, amounts: Record<string, string>, o: { from: `0x${string}`; slippageBps?: number }): Promise<Tx[]> {
    const s = (await this.strategy(id)) as Json & { poolView: { version: number; id: string; token0: { address: string; symbol: string; decimals: number }; token1: { address: string; symbol: string; decimals: number }; fee: number; tickSpacing: number; hooks: string }; vault?: string };
    const pv = s.poolView;
    const c = await this.contracts();
    const vaults = (await this.vaults()).vaults as { address: string; strategy: string }[];
    const vault = vaults.find((v) => v.strategy === id)?.address as `0x${string}` | undefined;
    const pick = (t: { symbol: string; decimals: number }) => {
      const k = Object.keys(amounts).find((x) => x.toUpperCase() === t.symbol.toUpperCase());
      return k ? parseFixed(amounts[k]!, t.decimals) : 0n;
    };
    const amount0 = pick(pv.token0);
    const amount1 = pick(pv.token1);
    const out: Tx[] = [];
    if (!vault) {
      if (!c.factory) throw new Error("Ripa's contracts are not deployed on this network yet");
      const key: PoolKey = { currency0: pv.token0.address as `0x${string}`, currency1: pv.token1.address as `0x${string}`, fee: pv.fee, tickSpacing: pv.tickSpacing, hooks: pv.hooks as `0x${string}` };
      // nobody has opened this strategy's vault yet: opening it comes first, and the deposit is built once it exists
      out.push(prepareOpenVault(c.factory, pv.version === 3 ? { version: 3, address: pv.id as `0x${string}` } : { version: 4, key }, Number(id.split(":")[1])));
      return out;
    }
    const [[t0, t1], supply, avg] = (await Promise.all([
      this.chain.readContract({ address: vault, abi: RipaVaultAbi, functionName: "totalAmounts" }),
      this.chain.readContract({ address: vault, abi: RipaVaultAbi, functionName: "totalSupply" }),
      this.chain.readContract({ address: vault, abi: RipaVaultAbi, functionName: "twap" }),
    ])) as [[bigint, bigint], bigint, number];
    const { getSqrtPriceAtTick } = await import("./tickmath.js");
    const est = quoteShares({ amount0, amount1, total0: t0, total1: t1, supply, sqrtPriceX96: getSqrtPriceAtTick(Number(avg)) });
    return prepareDeposit({ vault, token0: (pv.token0.address === NATIVE ? NATIVE : pv.token0.address) as `0x${string}`, token1: pv.token1.address as `0x${string}`, amount0, amount1, minShares: lessBps(est, o.slippageBps ?? 100), receiver: o.from, symbol0: pv.token0.symbol, symbol1: pv.token1.symbol }, this.chain);
  }

  /** Transactions to take everything out of a vault, both tokens. */
  async withdrawAll(vault: `0x${string}`, from: `0x${string}`): Promise<Tx[]> {
    const shares = (await this.chain.readContract({ address: vault, abi: RipaVaultAbi, functionName: "balanceOf", args: [from] })) as bigint;
    if (shares === 0n) return [];
    return [prepareWithdraw({ vault, shares, min0: 0n, min1: 0n, receiver: from })];
  }
}
