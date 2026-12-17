// Phases 17 to 24 as the engine sees them: every vault the factory opened, every fee router, and what happened in
// them (deposits, withdrawals, rebalances, compounds), read from their events; and each vault's state now, in one
// multicall per turn. A wallet's holdings (phase 31) come from the same reads.
import { decodeEventLog, parseAbi, type PublicClient } from "viem";
import { RipaFactoryAbi, RipaRouterFactoryAbi, RipaVaultAbi, RipaFeeRouterAbi, NATIVE } from "ripa-sdk";
import type { DB } from "../db.js";
import { getMeta, setMeta } from "../db.js";
import { getLogsSplit, rawGetLogs, type RawLog } from "../chain/client.js";
import type { BlockTimes } from "../chain/time.js";

export interface VaultState {
  address: string;
  version: number;
  pool: string;
  presetId: number;
  token0: string;
  token1: string;
  feeFunded: boolean;
  total0: bigint;
  total1: bigint;
  supply: bigint;
  lower: number;
  upper: number;
  side: number;
  liquidity: bigint;
  rebalances: number;
  fees0: bigint;
  fees1: bigint;
  paused: boolean;
  /** readiness(): 0 ready, 1 in place, 2 too soon, 3 price away from its average, 4 short record, 5 empty */
  reason: number;
  tick: number;
  avgTick: number;
  nextLower: number;
  nextUpper: number;
  lastRebalance: number;
  readAt: number;
}

export interface RouterState {
  router: string;
  creator: string;
  token: string;
  mode: number;
  stage: number;
  vault: string;
  saved: bigint;
  deposits: number;
  deposited0: bigint;
  deposited1: bigint;
  lastDeposit: number;
}

const ROUTER_READ = parseAbi(["function launch() view returns (address)"]);

export class VaultBook {
  vaults = new Map<string, VaultState>();
  routers = new Map<string, RouterState>();
  lastError: string | null = null;

  constructor(
    private db: DB,
    private client: PublicClient,
    private times: BlockTimes,
    private factory: string | null,
    private routerFactory: string | null,
    private startBlock: bigint,
  ) {}

  get enabled(): boolean {
    return !!this.factory;
  }

  addresses(): string[] {
    return (this.db.prepare("SELECT address FROM vaults").all() as { address: string }[]).map((r) => r.address);
  }

  /** New factory and vault events up to the head. */
  async scan(head: bigint): Promise<void> {
    if (!this.factory) return;
    const cur = getMeta(this.db, "vaults:cursor");
    let from = cur ? BigInt(cur) + 1n : this.startBlock;
    while (from <= head) {
      const to = from + 99_999n > head ? head : from + 99_999n;
      const fLogs = await getLogsSplit((a, b) => rawGetLogs(this.client, { address: [this.factory!, ...(this.routerFactory ? [this.routerFactory] : [])] as `0x${string}`[], fromBlock: a, toBlock: b }), from, to);
      await this.times.anchor(from, to);
      const time = this.times.mapper(from, to);
      for (const l of fLogs) this.factoryLog(l);
      const vaults = this.addresses();
      const routers = (this.db.prepare("SELECT router FROM fee_routers").all() as { router: string }[]).map((r) => r.router);
      const watch = [...vaults, ...routers];
      for (let i = 0; i < watch.length; i += 200) {
        const batch = watch.slice(i, i + 200) as `0x${string}`[];
        const logs = await getLogsSplit((a, b) => rawGetLogs(this.client, { address: batch, fromBlock: a, toBlock: b }), from, to);
        for (const l of logs) this.vaultLog(l, time(l.blockNumber));
      }
      setMeta(this.db, "vaults:cursor", to.toString());
      from = to + 1n;
    }
  }

  private factoryLog(l: RawLog): void {
    try {
      const ev = decodeEventLog({ abi: [...RipaFactoryAbi, ...RipaRouterFactoryAbi], data: l.data, topics: l.topics as never }) as unknown as { eventName: string; args: Record<string, unknown> };
      if (ev.eventName === "VaultCreated") {
        const a = ev.args as { vault: string; pool: string; version: number; preset: number; depositor: string };
        const pool = Number(a.version) === 3 ? ("0x" + String(a.pool).slice(26)).toLowerCase() : String(a.pool).toLowerCase();
        this.db.prepare("INSERT OR IGNORE INTO vaults (address, pool, preset, version, token0, token1, created_block, fee_funded) VALUES (?,?,?,?,?,?,?,?)").run(String(a.vault).toLowerCase(), pool, Number(a.preset), Number(a.version), "", "", Number(l.blockNumber), Number(a.preset) === 5 ? 1 : 0);
      } else if (ev.eventName === "RouterCreated") {
        const a = ev.args as { router: string; creator: string };
        this.db.prepare("INSERT OR IGNORE INTO fee_routers (router, token, vault, creator, created_block) VALUES (?,?,?,?,?)").run(String(a.router).toLowerCase(), "", null, String(a.creator).toLowerCase(), Number(l.blockNumber));
      }
    } catch {
      /* not an event we read */
    }
  }

  private vaultLog(l: RawLog, time: number): void {
    let ev: { eventName: string; args: Record<string, unknown> };
    try {
      ev = decodeEventLog({ abi: [...RipaVaultAbi, ...RipaFeeRouterAbi], data: l.data, topics: l.topics as never }) as never;
    } catch {
      return;
    }
    const a = ev.args;
    const put = this.db.prepare("INSERT OR IGNORE INTO vault_events (vault, block, log_index, time, kind, account, shares, amount0, amount1, extra, tx) VALUES (?,?,?,?,?,?,?,?,?,?,?)");
    const s = (x: unknown) => (x === undefined || x === null ? null : String(x));
    const addr = (x: unknown) => (x ? String(x).toLowerCase() : null);
    const v = l.address.toLowerCase();
    switch (ev.eventName) {
      case "Deposit":
        put.run(v, Number(l.blockNumber), l.logIndex, time, "deposit", addr(a.owner), s(a.shares), s(a.amount0), s(a.amount1), null, l.transactionHash);
        break;
      case "Withdraw":
        put.run(v, Number(l.blockNumber), l.logIndex, time, "withdraw", addr(a.owner), s(a.shares), s(a.amount0), s(a.amount1), JSON.stringify({ receiver: addr(a.receiver) }), l.transactionHash);
        break;
      case "Rebalance":
        put.run(v, Number(l.blockNumber), l.logIndex, time, "rebalance", addr(a.caller), null, s(a.tip0), s(a.tip1), JSON.stringify({ tick: Number(a.tick), twap: Number(a.twap), vol: s(a.volatility), lower: Number(a.lower), upper: Number(a.upper), side: Number(a.side) }), l.transactionHash);
        break;
      case "Compound":
        put.run(v, Number(l.blockNumber), l.logIndex, time, "compound", addr(a.caller), null, s(a.fees0), s(a.fees1), JSON.stringify({ tip0: s(a.tip0), tip1: s(a.tip1) }), l.transactionHash);
        break;
      case "Transfer":
        if (a.from !== NATIVE && a.to !== NATIVE) put.run(v, Number(l.blockNumber), l.logIndex, time, "transfer", addr(a.to), s(a.amount), null, null, JSON.stringify({ from: addr(a.from) }), l.transactionHash);
        break;
      case "Bound":
        this.db.prepare("UPDATE fee_routers SET token = ? WHERE router = ?").run(addr(a.token), v);
        break;
      case "VaultOpened":
        this.db.prepare("UPDATE fee_routers SET vault = ? WHERE router = ?").run(addr(a.vault), v);
        break;
      case "Deposited":
        put.run(v, Number(l.blockNumber), l.logIndex, time, "router-deposit", v, s(a.shares), s(a.amount0), s(a.amount1), null, l.transactionHash);
        break;
    }
  }

  /** Every vault's state now. */
  async read(): Promise<void> {
    const list = this.db.prepare("SELECT * FROM vaults").all() as { address: string; pool: string; preset: number; version: number; token0: string; token1: string; fee_funded: number }[];
    if (!list.length) return;
    const fns = ["totalAmounts", "totalSupply", "lower", "upper", "side", "liquidity", "rebalances", "totalFees0", "totalFees1", "depositsPaused", "readiness", "token0", "token1", "lastRebalance"] as const;
    const calls = list.flatMap((v) => fns.map((fn) => ({ address: v.address as `0x${string}`, abi: RipaVaultAbi, functionName: fn })));
    const r = (await this.client.multicall({ contracts: calls as never, allowFailure: true, batchSize: 16_384 })) as { status: string; result?: unknown }[];
    const now = Math.floor(Date.now() / 1000);
    list.forEach((v, i) => {
      const x = (k: number) => r[i * fns.length + k]!;
      if (x(0).status !== "success") return;
      const [t0, t1] = x(0).result as [bigint, bigint];
      const rd = x(10).status === "success" ? (x(10).result as [number, number, number, bigint, number, number, number]) : [4, 0, 0, 0n, 0, 0, 0];
      const token0 = String(x(11).result ?? "").toLowerCase();
      const token1 = String(x(12).result ?? "").toLowerCase();
      if (!v.token0 && token0) this.db.prepare("UPDATE vaults SET token0 = ?, token1 = ? WHERE address = ?").run(token0, token1, v.address);
      this.vaults.set(v.address, {
        address: v.address,
        version: v.version,
        pool: v.pool,
        presetId: v.preset,
        token0,
        token1,
        feeFunded: v.fee_funded === 1,
        total0: t0,
        total1: t1,
        supply: x(1).result as bigint,
        lower: Number(x(2).result),
        upper: Number(x(3).result),
        side: Number(x(4).result),
        liquidity: x(5).result as bigint,
        rebalances: Number(x(6).result),
        fees0: x(7).result as bigint,
        fees1: x(8).result as bigint,
        paused: x(9).result as boolean,
        reason: Number(rd[0]),
        tick: Number(rd[1]),
        avgTick: Number(rd[2]),
        nextLower: Number(rd[4]),
        nextUpper: Number(rd[5]),
        lastRebalance: Number(x(13).result ?? 0),
        readAt: now,
      });
    });
    const routers = this.db.prepare("SELECT * FROM fee_routers").all() as { router: string; creator: string; token: string }[];
    if (routers.length) {
      const rf = ["token", "mode", "stage", "vault", "deposits", "totalDeposited0", "totalDeposited1", "lastDeposit"] as const;
      const rr = (await this.client.multicall({ contracts: routers.flatMap((x) => rf.map((fn) => ({ address: x.router as `0x${string}`, abi: RipaFeeRouterAbi, functionName: fn }))) as never, allowFailure: true })) as { status: string; result?: unknown }[];
      const bal = await Promise.all(routers.map((x) => this.client.getBalance({ address: x.router as `0x${string}` }).catch(() => 0n)));
      routers.forEach((x, i) => {
        const y = (k: number) => rr[i * rf.length + k]!.result;
        this.routers.set(x.router, {
          router: x.router,
          creator: x.creator,
          token: String(y(0) ?? "").toLowerCase(),
          mode: Number(y(1) ?? 0),
          stage: Number(y(2) ?? 0),
          vault: String(y(3) ?? "").toLowerCase(),
          saved: bal[i]!,
          deposits: Number(y(4) ?? 0),
          deposited0: (y(5) as bigint) ?? 0n,
          deposited1: (y(6) as bigint) ?? 0n,
          lastDeposit: Number(y(7) ?? 0),
        });
      });
    }
    void ROUTER_READ;
  }

  events(vault: string, limit = 100): { block: number; time: number; kind: string; account: string | null; shares: string | null; amount0: string | null; amount1: string | null; extra: unknown; tx: string }[] {
    const rows = this.db.prepare("SELECT * FROM vault_events WHERE vault = ? ORDER BY block DESC, log_index DESC LIMIT ?").all(vault, limit) as { block: number; time: number; kind: string; account: string | null; shares: string | null; amount0: string | null; amount1: string | null; extra: string | null; tx: string }[];
    return rows.map((r) => ({ ...r, extra: r.extra ? JSON.parse(r.extra) : null }));
  }

  /** A wallet's share balance in every vault. */
  async balancesOf(wallet: string): Promise<{ vault: string; shares: bigint; amount0: bigint; amount1: bigint }[]> {
    const vaults = this.addresses();
    if (!vaults.length) return [];
    const r = (await this.client.multicall({
      contracts: vaults.flatMap((v) => [
        { address: v as `0x${string}`, abi: RipaVaultAbi, functionName: "balanceOf", args: [wallet] },
        { address: v as `0x${string}`, abi: RipaVaultAbi, functionName: "amountsOf", args: [wallet] },
      ]) as never,
      allowFailure: true,
    })) as { status: string; result?: unknown }[];
    const out: { vault: string; shares: bigint; amount0: bigint; amount1: bigint }[] = [];
    vaults.forEach((v, i) => {
      const s = r[i * 2]!;
      const a = r[i * 2 + 1]!;
      if (s.status !== "success" || (s.result as bigint) === 0n) return;
      const [a0, a1] = a.status === "success" ? (a.result as [bigint, bigint]) : [0n, 0n];
      out.push({ vault: v, shares: s.result as bigint, amount0: a0, amount1: a1 });
    });
    return out;
  }
}
