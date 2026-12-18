// The Ripa MCP server: real pools, ranked strategies, backtests, vaults, a wallet's positions and fee-funded liquidity
// as tools an AI agent can call, and unsigned transactions for deposits, withdrawals, rebalances and fee routers.
// Read-only and keyless: it prepares transactions, it never signs or sends one. Amounts are taken as decimal text in
// each token's own units and given back in raw units as well.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { Ripa, prepareBindLaunch, prepareCreateRouter, prepareRebalance, prepareWithdraw, prepareWithdrawOne, type Tx } from "ripa-sdk";

export interface ServerOptions {
  /** the engine's API root (RIPA_ENGINE_URL, then the public engine, by default) */
  engineUrl?: string;
  ripa?: Ripa;
}

const VERSION = "0.1.0";
const big = (_k: string, x: unknown) => (typeof x === "bigint" ? x.toString() : x);
const text = (v: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(v, big, 2) }] });
const fail = (m: string) => ({ content: [{ type: "text" as const, text: m }], isError: true });
const addr = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const poolId = z.string().regex(/^0x[0-9a-fA-F]{40}$|^0x[0-9a-fA-F]{64}$/).describe("a v3 pool address or a v4 pool id");
const strategyId = z.string().regex(/^0x[0-9a-fA-F]{40,64}:[0-4]$/).describe('a strategy id, "<pool>:<preset>"');
const raw = z.string().regex(/^\d+$/).describe("an amount in raw units (no decimals)");

export const txJson = (txs: Tx[]) => txs.map((t) => ({ chainId: 4663, to: t.to, data: t.data, value: t.value.toString(), description: t.description }));

/** Strategy summaries without the chart points, which an agent does not need. */
function lean<T extends Record<string, unknown>>(s: T) {
  const { points, poolView, ...rest } = s as Record<string, unknown>;
  void points;
  void poolView;
  return rest;
}

export function createServer(o: ServerOptions = {}): McpServer {
  const ripa = o.ripa ?? new Ripa({ engine: o.engineUrl ?? process.env.RIPA_ENGINE_URL });
  const server = new McpServer({ name: "ripa", version: VERSION });
  const run = async (f: () => Promise<unknown>) => {
    try {
      return text(await f());
    } catch (e) {
      return fail((e as Error).message);
    }
  };

  server.registerTool("list_pools", { title: "Real pools", description: "The Uniswap pools on Robinhood Chain that trade and passed Ripa's checks (the factory's own pool, no lookalike tokens, enough depth, a price in line with Chainlink, no wash volume), with price, depth within 2%, a day's volume and fees.", inputSchema: { limit: z.number().int().min(1).max(200).optional() } }, ({ limit }) =>
    run(async () => {
      const { pools } = await ripa.pools();
      return (pools as Record<string, unknown>[]).slice(0, limit ?? 50).map((p) => ({ id: p.id, pair: p.pair, version: p.version, fee: p.feeText, price: p.price, depthUsd: p.depthUsd, volume24hUsd: p.volume24hUsd, fees24hUsd: p.fees24hUsd }));
    }),
  );

  server.registerTool("list_strategies", { title: "Live strategies", description: "Live liquidity strategies, best first: each is a fixed rule (wide, tight, follow the price, one sided, stable pair) on a real pool, with the range it places now, its backtests against holding and a plain reason. Filter by a pool (id, or a pair like NVDA/USDG) or a kind.", inputSchema: { pool: z.string().optional(), kind: z.enum(["wide", "tight", "follow", "one-sided", "stable"]).optional(), limit: z.number().int().min(1).max(100).optional() } }, ({ pool, kind, limit }) =>
    run(async () => (await ripa.strategies({ pool, kind })).slice(0, limit ?? 20).map(lean)),
  );

  server.registerTool("get_strategy", { title: "One strategy", description: "A strategy's range now, its backtests over 7, 30, 90 and 180 days (fees earned, loss from price moves, result against holding, time in range, rebalances), its reason and its pool.", inputSchema: { id: strategyId } }, ({ id }) => run(async () => lean(await ripa.strategy(id))));

  server.registerTool("backtest_range", { title: "Backtest your own banks", description: "Backtests a range of your own on a pool's real hourly history: banks in basis points below and above the price, placed again the same way whenever the price leaves them.", inputSchema: { pool: poolId, below: z.number().int().min(1).max(9000), above: z.number().int().min(1).max(50000), days: z.number().int().min(2).max(180).optional() } }, ({ pool, below, above, days }) =>
    run(async () => lean(await ripa.customBacktest(pool, { below, above, days }))),
  );

  server.registerTool("wallet_positions", { title: "A wallet's positions", description: "Every Ripa vault a wallet holds shares in: the value now, what holding the deposited tokens would be worth, the difference, and its share of the fees.", inputSchema: { wallet: addr } }, ({ wallet }) => run(() => ripa.wallet(wallet)));

  server.registerTool("vault_status", { title: "A vault", description: "A vault's range, whether its rules say a rebalance is due (and why not), its value, fees and recent events.", inputSchema: { vault: addr } }, ({ vault }) => run(() => ripa.vault(vault)));

  server.registerTool("fee_funded", { title: "Fee-funded liquidity", description: "Fee routers: the liquidity a token's own fees have added around its price, what is saved while it is on its launch curve, and its vault. Give a token for one.", inputSchema: { token: addr.optional() } }, ({ token }) => run(() => ripa.feeFunded(token)));

  server.registerTool("prepare_deposit", { title: "Prepare a deposit", description: "Unsigned transactions to deposit into a strategy: opening its vault first when nobody has yet (send it, then ask again), approvals, then the deposit. Amounts are decimal text keyed by token symbol, for example {\"USDG\": \"2500\"}; one token is enough.", inputSchema: { id: strategyId, amounts: z.record(z.string(), z.string().regex(/^\d+(\.\d+)?$/)), from: addr, slippageBps: z.number().int().min(1).max(1000).optional() } }, ({ id, amounts, from, slippageBps }) =>
    run(async () => txJson(await ripa.deposit(id, amounts, { from: from as `0x${string}`, slippageBps }))),
  );

  server.registerTool("prepare_withdraw", { title: "Prepare a withdrawal", description: "An unsigned withdrawal of shares, in both tokens (minimums in raw units) or in one token. Withdrawals are never paused.", inputSchema: { vault: addr, shares: raw, receiver: addr, min0: raw.optional(), min1: raw.optional(), oneToken: z.enum(["token0", "token1"]).optional(), minOut: raw.optional() } }, ({ vault, shares, receiver, min0, min1, oneToken, minOut }) =>
    run(async () =>
      txJson([
        oneToken
          ? prepareWithdrawOne({ vault: vault as `0x${string}`, shares: BigInt(shares), want0: oneToken === "token0", minOut: BigInt(minOut ?? "0"), receiver: receiver as `0x${string}` })
          : prepareWithdraw({ vault: vault as `0x${string}`, shares: BigInt(shares), min0: BigInt(min0 ?? "0"), min1: BigInt(min1 ?? "0"), receiver: receiver as `0x${string}` }),
      ]),
    ),
  );

  server.registerTool("prepare_rebalance", { title: "Prepare a rebalance", description: "An unsigned rebalance for a vault whose rules say one is due (vault_status shows it). Anyone may send it and keeps 2% of the fees it collects.", inputSchema: { vault: addr } }, ({ vault }) =>
    run(async () => {
      const v = (await ripa.vault(vault)) as { readiness: { reason: number; text: string } };
      if (v.readiness.reason !== 0) throw new Error(`not due: ${v.readiness.text}`);
      return txJson([prepareRebalance(vault as `0x${string}`)]);
    }),
  );

  server.registerTool("prepare_fee_router", { title: "Prepare a fee router", description: "Unsigned transactions for fee-funded liquidity: create a router for a creator (give its address as the token's fee recipient at launch), or bind an existing router to a launched token.", inputSchema: { creator: addr, router: addr.optional(), token: addr.optional() } }, ({ creator, router, token }) =>
    run(async () => {
      if (router && token) return txJson([prepareBindLaunch(router as `0x${string}`, token as `0x${string}`)]);
      const c = await ripa.contracts();
      if (!c.routerFactory) throw new Error("Ripa's contracts are not deployed on this network yet");
      return txJson([prepareCreateRouter(c.routerFactory, creator as `0x${string}`)]);
    }),
  );

  return server;
}
