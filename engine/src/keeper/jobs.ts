// Phases 25 to 27 and 41: the keeper. Every job is simulated from the keeper's address before anything is sent, and
// nothing is sent unless the signer allows it (signer.ts). Jobs:
//   rebalance  a vault whose rules say a rebalance is due (readiness reason 0)
//   compound   a vault with a position, every six hours
//   record     a v4 vault's price record, once the vault's own gap since its last reading has passed on chain
//   router     a fee router: claim and save while its token is on the curve, add to liquidity once it has a pool
//   split      the token's splitter: divide what arrived
//   burn       the token's burn pot, when its own schedule says a burn is ready
// Every outcome is written to keeper_runs; the status page and the alerts read them.
//
// Gas. A job's estimate is taken on the chain as it stands, and the transaction lands a block or more later, when the
// same call can take a longer path: record() returns early while the gap since the last reading has not passed and
// writes storage once it has, at about twice the gas. A limit worked out from the short path ran out on the long
// one. So every send has a floor per job that covers its longest path (unused gas is never charged), and record is
// not sent at all until the chain's own clock is past the gap.
import { encodeFunctionData, type PublicClient } from "viem";
import { RipaBurnPotAbi, RipaFeeRouterAbi, RipaSplitterAbi, RipaVaultAbi, RipaVaultV4Abi } from "ripa-sdk";
import type { DB } from "../db.js";
import { describeRpcError } from "../chain/client.js";
import type { VaultBook } from "../vaults/book.js";
import type { Signer } from "./signer.js";

export const COMPOUND_EVERY = 6 * 3600;
export const RECORD_EVERY = 300;
export const ROUTER_EVERY = 1800;
export const SPLIT_EVERY = 1800;

/** The seconds a v4 vault leaves between readings (its RECORD_GAP), used until the vault's own value is read. */
export const RECORD_GAP = 300;
/** A reading is sent this many seconds after the gap has passed on chain, so the estimate is never taken on the edge. */
export const RECORD_MARGIN = 2;
/** The least gas each job is sent with: well above the most its longest path has used on chain. */
export const GAS_FLOOR: Record<string, bigint> = { record: 150_000n, split: 300_000n, router: 400_000n, burn: 600_000n, compound: 800_000n, rebalance: 1_500_000n };
export const GAS_FLOOR_OTHER = 400_000n;

/** The gas limit for a job: the estimate with room, and never under the job's floor. */
export function gasFor(job: string, estimate: bigint): bigint {
  const roomy = (estimate * 13n) / 10n + 20_000n;
  const floor = GAS_FLOOR[job] ?? GAS_FLOOR_OTHER;
  return roomy > floor ? roomy : floor;
}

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
    private keepDays = 30,
  ) {}

  private gaps = new Map<string, number>();

  /** Whether a v4 vault would write a new reading in a transaction sent now: the chain's clock, not this machine's,
   *  is past the vault's last reading by its gap. Anything unread counts as not yet. */
  async recordDue(vault: string): Promise<boolean> {
    try {
      const address = vault as `0x${string}`;
      let gap = this.gaps.get(vault);
      if (gap === undefined) {
        gap = Number(await this.client.readContract({ address, abi: RipaVaultV4Abi, functionName: "RECORD_GAP" }).catch(() => RECORD_GAP)) || RECORD_GAP;
        this.gaps.set(vault, gap);
      }
      const index = (await this.client.readContract({ address, abi: RipaVaultV4Abi, functionName: "readingIndex" })) as number;
      const [time] = (await this.client.readContract({ address, abi: RipaVaultV4Abi, functionName: "readings", args: [BigInt(index)] })) as readonly [number, number, bigint];
      const block = await this.client.getBlock({ blockTag: "latest" });
      return Number(block.timestamp) >= Number(time) + gap + RECORD_MARGIN;
    } catch {
      return false;
    }
  }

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
      const tx = await this.signer.send(target as `0x${string}`, data, gasFor(job, gas));
      return this.log({ job, target, outcome: "sent", detail: `${fn}()`, tx });
    } catch (e) {
      // a transaction that was mined and reverted keeps its hash, so the log can point at it
      const detail = describeRpcError(e);
      return this.log({ job, target, outcome: "failed", detail, tx: detail.match(/reverted on chain: (0x[0-9a-fA-F]{64})/)?.[1] });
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
      if (v.version === 4 && this.signer && this.due(`record:${v.address}`, RECORD_EVERY, now) && (await this.recordDue(v.address))) {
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
    // about a month of runs is kept: the status page counts them per day
    this.db.prepare("DELETE FROM keeper_runs WHERE at < ?").run(now - this.keepDays * 86_400);
    return this.lastResults;
  }

  recent(limit = 50) {
    return this.db.prepare("SELECT * FROM keeper_runs ORDER BY id DESC LIMIT ?").all(limit);
  }
}
