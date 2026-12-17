import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { decodeFunctionData } from "viem";
import { Ripa, RipaVaultAbi, RipaFactoryAbi } from "ripa-sdk";
import { createServer } from "../src/server.js";

const POOL = "0xd4eb21209c4d6093f80b5b84f5c45cc093ea14a3";
const VAULT = "0x00000000000000000000000000000000000000a1";
const FACTORY = "0x00000000000000000000000000000000000000f1";
const WALLET = "0x00000000000000000000000000000000000000b2";
const STRATEGY = { id: `${POOL}:1`, pool: POOL, presetId: 1, kind: "tight", name: "Tight", pair: "NVDA/USDG", points: [1, 2, 3], backtests: { "30": { netBps: 120 } }, poolView: { id: POOL, version: 3, fee: 500, tickSpacing: 10, hooks: "0x0000000000000000000000000000000000000000", token0: { address: "0x5fc5360d0400a0fd4f2af552add042d716f1d168", symbol: "USDG", decimals: 6 }, token1: { address: "0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec", symbol: "NVDA", decimals: 18 } } };
let vaults: unknown[] = [];
let readiness = { reason: 1, text: "in place" };
const fetchFn = (async (url: string) => {
  const u = new URL(url);
  const map: Record<string, unknown> = {
    "/api/strategies": { strategies: [STRATEGY] },
    [`/api/strategies/${POOL}/1`]: STRATEGY,
    "/api/contracts": { chainId: 4663, factory: FACTORY, routerFactory: "0x00000000000000000000000000000000000000f2" },
    "/api/vaults": { vaults },
    [`/api/vaults/${VAULT}`]: { address: VAULT, readiness },
    "/api/pools": { pools: [{ id: POOL, pair: "NVDA/USDG", version: 3, feeText: "0.05%", price: "125.1", depthUsd: "63521.66", volume24hUsd: "1", fees24hUsd: "1" }] },
  };
  const body = map[u.pathname];
  return new Response(JSON.stringify(body ?? { error: "not found" }), { status: body ? 200 : 404 });
}) as typeof fetch;

async function connect() {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const ripa = new Ripa({ engine: "http://engine.test", fetch: fetchFn });
  await createServer({ ripa }).connect(b);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(a);
  return client;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = (r: any) => JSON.parse((r.content as { text: string }[])[0]!.text);

describe("ripa MCP server", () => {
  it("lists its tools", async () => {
    const c = await connect();
    const names = (await c.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(["backtest_range", "fee_funded", "get_strategy", "list_pools", "list_strategies", "prepare_deposit", "prepare_fee_router", "prepare_rebalance", "prepare_withdraw", "vault_status", "wallet_positions"]);
  });

  it("filters strategies by pair and leaves the chart points out", async () => {
    const c = await connect();
    const r = json(await c.callTool({ name: "list_strategies", arguments: { pool: "NVDA/USDG" } }));
    expect(r.length).toBe(1);
    expect(r[0].points).toBeUndefined();
  });

  it("prepares opening the vault when nobody has", async () => {
    vaults = [];
    const c = await connect();
    const txs = json(await c.callTool({ name: "prepare_deposit", arguments: { id: `${POOL}:1`, amounts: { USDG: "2500" }, from: WALLET } }));
    expect(txs.length).toBe(1);
    expect(txs[0].to).toBe(FACTORY);
    const d = decodeFunctionData({ abi: RipaFactoryAbi, data: txs[0].data });
    expect(d.functionName).toBe("createV3");
    expect(String(d.args![0]).toLowerCase()).toBe(POOL);
    expect(d.args![1]).toBe(1);
  });

  it("prepares a withdrawal in one token, and refuses a rebalance that is not due", async () => {
    const c = await connect();
    const txs = json(await c.callTool({ name: "prepare_withdraw", arguments: { vault: VAULT, shares: "1000", receiver: WALLET, oneToken: "token0", minOut: "5" } }));
    const d = decodeFunctionData({ abi: RipaVaultAbi, data: txs[0].data });
    expect(d.functionName).toBe("withdrawOne");
    const r = await c.callTool({ name: "prepare_rebalance", arguments: { vault: VAULT } });
    expect(r.isError).toBe(true);
    readiness = { reason: 0, text: "ready to rebalance" };
    const ok = json(await c.callTool({ name: "prepare_rebalance", arguments: { vault: VAULT } }));
    expect(decodeFunctionData({ abi: RipaVaultAbi, data: ok[0].data }).functionName).toBe("rebalance");
  });
});
