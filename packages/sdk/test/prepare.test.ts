import { describe, expect, it } from "vitest";
import { decodeFunctionData } from "viem";
import { prepareDeposit, prepareOpenVault, prepareWithdraw, quoteShares, expectedFees, lessBps, gasWithRoom } from "../src/prepare.js";
import { RipaVaultAbi, RipaFactoryAbi, Erc20Abi } from "../src/abis.js";
import { NATIVE } from "../src/addresses.js";
import { getSqrtPriceAtTick } from "../src/tickmath.js";

const V = "0x00000000000000000000000000000000000000a1";
const T0 = "0x00000000000000000000000000000000000000b1";
const T1 = "0x00000000000000000000000000000000000000b2";
const W = "0x00000000000000000000000000000000000000c1";

describe("transactions", () => {
  it("approves only what is short, then deposits", async () => {
    const client = { readContract: async ({ address }: { address: string }) => (address === T0 ? 10n ** 30n : 0n) } as never;
    const txs = await prepareDeposit({ vault: V, token0: T0, token1: T1, amount0: 5n, amount1: 7n, minShares: 1n, receiver: W }, client);
    expect(txs.length).toBe(2);
    expect(decodeFunctionData({ abi: Erc20Abi, data: txs[0]!.data }).functionName).toBe("approve");
    expect(txs[0]!.to).toBe(T1);
    const d = decodeFunctionData({ abi: RipaVaultAbi, data: txs[1]!.data });
    expect(d.functionName).toBe("deposit");
    expect((d.args as unknown as unknown[]).map((x) => (typeof x === "string" ? x.toLowerCase() : x))).toEqual([5n, 7n, 1n, W]);
  });
  it("sends native ETH as the call's value", async () => {
    const txs = await prepareDeposit({ vault: V, token0: NATIVE, token1: T1, amount0: 9n, amount1: 0n, minShares: 0n, receiver: W });
    expect(txs.length).toBe(1);
    expect(txs[0]!.value).toBe(9n);
  });
  it("opens a vault and withdraws", () => {
    const o = prepareOpenVault("0x00000000000000000000000000000000000000f1", { version: 3, address: T0 }, 2);
    expect(decodeFunctionData({ abi: RipaFactoryAbi, data: o.data }).functionName).toBe("createV3");
    const w = prepareWithdraw({ vault: V, shares: 3n, min0: 1n, min1: 2n, receiver: W });
    expect((decodeFunctionData({ abi: RipaVaultAbi, data: w.data }).args as unknown as unknown[]).map((x) => (typeof x === "string" ? x.toLowerCase() : x))).toEqual([3n, 1n, 2n, W, W]);
  });
  it("quotes shares as the contract measures them", () => {
    const s = getSqrtPriceAtTick(0);
    expect(quoteShares({ amount0: 100n, amount1: 100n, total0: 0n, total1: 0n, supply: 0n, sqrtPriceX96: s })).toBeGreaterThan(199_000_000n);
    expect(quoteShares({ amount0: 0n, amount1: 1000n, total0: 0n, total1: 1000n, supply: 1000n * 1_000_000n, sqrtPriceX96: s })).toBe(1000n * 1_000_000n);
  });
  it("works money out in bigint", () => {
    expect(expectedFees(1_000_000n, 3650, 30)).toBe(30_000n);
    expect(lessBps(10_000n, 100)).toBe(9_900n);
    expect(gasWithRoom(100_000n)).toBe(155_000n);
  });
});
