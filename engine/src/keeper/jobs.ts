// Phases 25 to 27 and 41: the keeper. Every job is simulated from the keeper's address before anything is sent, and
// nothing is sent unless the signer allows it (signer.ts). Jobs:
//   rebalance  a vault whose rules say a rebalance is due (readiness reason 0)
//   compound   a vault with a position, every six hours
//   record     a v4 vault's price record, every five minutes
//   router     a fee router: claim and save while its token is on the curve, add to liquidity once it has a pool
//   split      the token's splitter: divide what arrived
//   burn       the token's burn pot, when its own schedule says a burn is ready
// Every outcome is written to keeper_runs; the status page and the alerts read them.
import { encodeFunctionData, type PublicClient } from "viem";
import { RipaBurnPotAbi, RipaFeeRouterAbi, RipaSplitterAbi, RipaVaultAbi } from "ripa-sdk";
import type { DB } from "../db.js";
import { describeRpcError } from "../chain/client.js";
import type { VaultBook } from "../vaults/book.js";
import type { Signer } from "./signer.js";

export const COMPOUND_EVERY = 6 * 3600;
export const RECORD_EVERY = 300;
export const ROUTER_EVERY = 1800;
export const SPLIT_EVERY = 1800;

export interface JobResult {
  job: string;
  target: string;
  outcome: "sent" | "simulated" | "skipped" | "failed";
  detail: string;
  tx?: string;
}

export class Keeper {
  last = new Map<string, number>();
  lastResults: JobResult[] = [];

  constructor(
    private db: DB,
    private client: PublicClient,
    private book: VaultBook,
    private signer: Signer | null,
    private from: `0x${string}`,
    private token: { splitter: string | null; burnPot: string | null; router: string | null },
  ) {}

  private log(r: JobResult): JobResult {
    this.db.prepare("INSERT INTO keeper_runs (at, job, target, outcome, detail, tx) VALUES (?,?,?,?,?,?)").run(Math.floor(Date.now() / 1000), r.job, r.target, r.outcome, r.detail, r.tx ?? null);
    this.lastResults.push(r);
    return r;
  }

  private due(key: string, every: number, now: number): boolean {
    const t = this.last.get(key) ?? 0;
    return now - t >= every;
  }

  /** Simulate, then send if allowed. */
  async run(job: string, target: string, abi: unknown, fn: string, args: unknown[] = []): Promise<JobResult> {
    const data = encodeFunctionData({ abi, functionName: fn, args } as never);
    let gas: bigint;
    try {
      await this.client.call({ account: this.signer?.address ?? this.from, to: target as `0x${string}`, data });
      gas = await this.client.estimateGas({ account: this.signer?.address ?? this.from, to: target as `0x${string}`, data });
    } catch (e) {
      return this.log({ job, target, outcome: "skipped", detail: `simulation refused: ${describeRpcError(e).slice(0, 160)}` });
    }
    if (!this.signer) return this.log({ job, target, outcome: "simulated", detail: `would send ${fn}() (about ${gas} gas)` });
    try {
      const tx = await this.signer.send(target as `0x${string}`, data, (gas * 13n) / 10n + 20_000n);
      return this.log({ job, target, outcome: "sent", detail: `${fn}()`, tx });
    } catch (e) {
      return this.log({ job, target, outcome: "failed", detail: describeRpcError(e) });
    }
  }

  async tick(now = Math.floor(Date.now() / 1000)): Promise<JobResult[]> {
    this.lastResults = [];
    for (const v of this.book.vaults.values()) {
      if (v.reason === 0) {
        const r = await this.run("rebalance", v.address, RipaVaultAbi, "rebalance");
        if (r.outcome !== "skipped") this.last.set(`rebalance:${v.address}`, now);
      }
      if (v.liquidity > 0n && this.due(`compound:${v.address}`, COMPOUND_EVERY, now)) {
        await this.run("compound", v.address, RipaVaultAbi, "compound");
        this.last.set(`compound:${v.address}`, now);
      }
      if (v.version === 4 && this.signer && this.due(`record:${v.address}`, RECORD_EVERY, now)) {
        await this.run("record", v.address, RipaVaultAbi, "record");
        this.last.set(`record:${v.address}`, now);
      }
    }
    for (const r of this.book.routers.values()) {
      if (r.mode === 0) continue;
      const ready = r.stage === 1 || (r.stage === 2 && now >= r.lastDeposit + ROUTER_EVERY);
      if (ready && this.due(`router:${r.router}`, ROUTER_EVERY, now)) {
        await this.run("router", r.router, RipaFeeRouterAbi, "sweep");
        this.last.set(`router:${r.router}`, now);
      }
    }
    if (this.token.splitter && this.due("split", SPLIT_EVERY, now)) {
      await this.run("split", this.token.splitter, RipaSplitterAbi, "sweep");
      this.last.set("split", now);
    }
    if (this.token.burnPot) {
      try {
        const [, , ready] = (await this.client.readContract({ address: this.token.burnPot as `0x${string}`, abi: RipaBurnPotAbi, functionName: "preview" })) as [bigint, bigint, boolean, bigint];
        if (ready) await this.run("burn", this.token.burnPot, RipaBurnPotAbi, "burn", [0n]);
      } catch (e) {
        this.log({ job: "burn", target: this.token.burnPot, outcome: "failed", detail: describeRpcError(e) });
      }
    }
    // a week of runs is kept
    this.db.prepare("DELETE FROM keeper_runs WHERE at < ?").run(now - 7 * 86_400);
    return this.lastResults;
  }

  recent(limit = 50) {
    return this.db.prepare("SELECT * FROM keeper_runs ORDER BY id DESC LIMIT ?").all(limit);
  }
}
