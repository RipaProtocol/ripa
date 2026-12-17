// Transactions ready to sign. Every function here returns unsigned calls ({ to, data, value }) for a wallet to send
// in order; nothing here holds a key or sends anything. Amounts are bigint raw units, always.
import { encodeFunctionData, maxUint256, type PublicClient } from "viem";
import { Erc20Abi, RipaFactoryAbi, RipaFeeRouterAbi, RipaRouterFactoryAbi, RipaVaultAbi } from "./abis.js";
import { NATIVE } from "./addresses.js";

export interface Tx {
  to: `0x${string}`;
  data: `0x${string}`;
  value: bigint;
  description: string;
}

export interface PoolKey {
  currency0: `0x${string}`;
  currency1: `0x${string}`;
  fee: number;
  tickSpacing: number;
  hooks: `0x${string}`;
}

/** An estimate for one call gives way to a dearer block a second later: a quarter more, and 30,000 on top. */
export function gasWithRoom(estimate: bigint): bigint {
  return (estimate * 125n) / 100n + 30_000n;
}

export function prepareApprove(token: `0x${string}`, spender: `0x${string}`, amount: bigint = maxUint256, symbol = "the token"): Tx {
  return { to: token, value: 0n, data: encodeFunctionData({ abi: Erc20Abi, functionName: "approve", args: [spender, amount] }), description: `Let the vault take your ${symbol}` };
}

/** Opens the vault for a pool and preset (anyone may; the first depositor usually does). */
export function prepareOpenVault(factory: `0x${string}`, pool: { version: 3; address: `0x${string}` } | { version: 4; key: PoolKey }, presetId: number): Tx {
  const data =
    pool.version === 3
      ? encodeFunctionData({ abi: RipaFactoryAbi, functionName: "createV3", args: [pool.address, presetId] })
      : encodeFunctionData({ abi: RipaFactoryAbi, functionName: "createV4", args: [pool.key, presetId] });
  return { to: factory, value: 0n, data, description: "Open this strategy's vault" };
}

export interface DepositArgs {
  vault: `0x${string}`;
  token0: `0x${string}`;
  token1: `0x${string}`;
  amount0: bigint;
  amount1: bigint;
  /** the fewest shares to accept (quoteShares less a slippage allowance) */
  minShares: bigint;
  receiver: `0x${string}`;
  symbol0?: string;
  symbol1?: string;
}

/** Approvals the deposit needs (read from the chain when a client is given, otherwise both are included), then the
 *  deposit. Native ETH as token0 is sent as the call's value. */
export async function prepareDeposit(a: DepositArgs, client?: Pick<PublicClient, "readContract">): Promise<Tx[]> {
  const out: Tx[] = [];
  for (const [token, amount, symbol] of [[a.token0, a.amount0, a.symbol0], [a.token1, a.amount1, a.symbol1]] as const) {
    if (amount === 0n || token === NATIVE) continue;
    let need = true;
    if (client) {
      const allowance = (await client.readContract({ address: token, abi: Erc20Abi, functionName: "allowance", args: [a.receiver, a.vault] })) as bigint;
      need = allowance < amount;
    }
    if (need) out.push(prepareApprove(token, a.vault, amount, symbol ?? "token"));
  }
  out.push({
    to: a.vault,
    value: a.token0 === NATIVE ? a.amount0 : 0n,
    data: encodeFunctionData({ abi: RipaVaultAbi, functionName: "deposit", args: [a.amount0, a.amount1, a.minShares, a.receiver] }),
    description: "Deposit into the vault",
  });
  return out;
}

export function prepareWithdraw(a: { vault: `0x${string}`; shares: bigint; min0: bigint; min1: bigint; receiver: `0x${string}`; owner?: `0x${string}` }): Tx {
  return { to: a.vault, value: 0n, data: encodeFunctionData({ abi: RipaVaultAbi, functionName: "withdraw", args: [a.shares, a.min0, a.min1, a.receiver, a.owner ?? a.receiver] }), description: "Withdraw both tokens" };
}

export function prepareWithdrawOne(a: { vault: `0x${string}`; shares: bigint; want0: boolean; minOut: bigint; receiver: `0x${string}`; owner?: `0x${string}` }): Tx {
  return { to: a.vault, value: 0n, data: encodeFunctionData({ abi: RipaVaultAbi, functionName: "withdrawOne", args: [a.shares, a.want0, a.minOut, a.receiver, a.owner ?? a.receiver] }), description: "Withdraw in one token" };
}

/** A rebalance anyone may run once the vault's rules say it is due; the caller keeps the tip. */
export function prepareRebalance(vault: `0x${string}`): Tx {
  return { to: vault, value: 0n, data: encodeFunctionData({ abi: RipaVaultAbi, functionName: "rebalance" }), description: "Run the rebalance" };
}

export function prepareCompound(vault: `0x${string}`): Tx {
  return { to: vault, value: 0n, data: encodeFunctionData({ abi: RipaVaultAbi, functionName: "compound" }), description: "Add the fees back" };
}

/** A fee router for a token you are about to launch (give its address as the launch's fee recipient). */
export function prepareCreateRouter(routerFactory: `0x${string}`, creator: `0x${string}`): Tx {
  return { to: routerFactory, value: 0n, data: encodeFunctionData({ abi: RipaRouterFactoryAbi, functionName: "create", args: [creator] }), description: "Create your fee router" };
}

export function prepareBindLaunch(router: `0x${string}`, token: `0x${string}`): Tx {
  return { to: router, value: 0n, data: encodeFunctionData({ abi: RipaFeeRouterAbi, functionName: "bindLaunch", args: [token] }), description: "Bind the router to your token" };
}

export function prepareBindV4(router: `0x${string}`, key: PoolKey, token: `0x${string}`): Tx {
  return { to: router, value: 0n, data: encodeFunctionData({ abi: RipaFeeRouterAbi, functionName: "bindV4", args: [key, token] }), description: "Bind the router to your token's pool" };
}

export function prepareBindV3(router: `0x${string}`, pool: `0x${string}`, token: `0x${string}`): Tx {
  return { to: router, value: 0n, data: encodeFunctionData({ abi: RipaFeeRouterAbi, functionName: "bindV3", args: [pool, token] }), description: "Bind the router to your token's pool" };
}

export function prepareSweep(router: `0x${string}`): Tx {
  return { to: router, value: 0n, data: encodeFunctionData({ abi: RipaFeeRouterAbi, functionName: "sweep" }), description: "Bring in the fees" };
}

/** Shares a deposit should get, before the swap it may need: its value over the vault's, at the vault's own average
 *  price, as the contract measures it (`deposit` then checks the real number against `minShares`). */
export function quoteShares(a: { amount0: bigint; amount1: bigint; total0: bigint; total1: bigint; supply: bigint; sqrtPriceX96: bigint }): bigint {
  const Q96 = 1n << 96n;
  const v0 = (x: bigint) => (((x * a.sqrtPriceX96) / Q96) * a.sqrtPriceX96) / Q96;
  const added = v0(a.amount0) + a.amount1;
  const before = v0(a.total0) + a.total1;
  return (added * (a.supply + 1_000_000n)) / (before + 1n);
}

/** `amount` less `bps` basis points, rounded down. */
export function lessBps(amount: bigint, bps: number): bigint {
  return (amount * BigInt(10_000 - bps)) / 10_000n;
}

/** Fees a deposit worth `value` raw units would earn in `days` at a yearly rate in basis points, rounded down. */
export function expectedFees(value: bigint, aprBps: number, days: number): bigint {
  if (aprBps <= 0 || days <= 0) return 0n;
  return (value * BigInt(Math.round(aprBps)) * BigInt(Math.round(days * 1000))) / (10_000n * 365_000n);
}
