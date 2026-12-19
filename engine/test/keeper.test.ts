import { describe, expect, it } from "vitest";
import { openDb } from "../src/db.js";
import { sendingMode } from "../src/keeper/signer.js";
import { computeAlerts, Alerts, LOW_GAS_WEI } from "../src/keeper/alerts.js";
import { GAS_FLOOR, Keeper, RECORD_GAP, RECORD_MARGIN, gasFor } from "../src/keeper/jobs.js";
import { onlyLocal, rpcUrls } from "../src/chain/client.js";

const PUBLIC = ["https://rpc.mainnet.chain.robinhood.com"];
const LOCAL = ["http://127.0.0.1:8545"];

describe("the keeper never sends from the wrong place", () => {
  it("is read-only without a key", () => {
    expect(sendingMode({ keeperKey: "", keeperAccount: "", keeperSend: false }, PUBLIC).mode).toBe("read-only");
  });
  it("is read-only with a key on a public node unless the host says to send", () => {
    expect(sendingMode({ keeperKey: "0x" + "1".repeat(64), keeperAccount: "", keeperSend: false }, PUBLIC).mode).toBe("read-only");
    expect(sendingMode({ keeperKey: "0x" + "1".repeat(64), keeperAccount: "", keeperSend: true }, PUBLIC).mode).toBe("live");
  });
  it("sends to a local fork, and an unlocked account works only there", () => {
    expect(sendingMode({ keeperKey: "", keeperAccount: "0x" + "2".repeat(40), keeperSend: false }, LOCAL).mode).toBe("fork");
    expect(sendingMode({ keeperKey: "", keeperAccount: "0x" + "2".repeat(40), keeperSend: true }, PUBLIC).mode).toBe("read-only");
  });
  it("a fork run talks to the fork only", () => {
    expect(rpcUrls({ RIPA_RPC_URL: LOCAL[0], RIPA_RPC_ONLY: "1" } as never)).toEqual(LOCAL);
    expect(onlyLocal(rpcUrls({ RIPA_RPC_URL: LOCAL[0] } as never))).toBe(false);
    expect(onlyLocal(LOCAL)).toBe(true);
  });
});

describe("alerts", () => {
  it("raises what matters and nothing else", () => {
    const a = computeAlerts({ now: 0, headAgeSeconds: 10, keeperMode: "live", keeperBalanceWei: LOW_GAS_WEI - 1n, failing: [{ job: "rebalance", target: "0xv", count: 3, detail: "x" }], overdue: [{ vault: "0xv", seconds: 3600 }], stageErrors: [] });
    expect(a.map((x) => x.key).sort()).toEqual(["fail:rebalance:0xv", "gas", "overdue:0xv"]);
    expect(computeAlerts({ now: 0, headAgeSeconds: 10, keeperMode: "read-only", keeperBalanceWei: null, failing: [], overdue: [], stageErrors: [] })).toEqual([]);
    expect(computeAlerts({ now: 0, headAgeSeconds: 500, keeperMode: "read-only", keeperBalanceWei: null, failing: [], overdue: [], stageErrors: [] })[0]!.key).toBe("head");
  });
  it("keeps the time an alert started and drops one that cleared", async () => {
    const al = new Alerts("");
    await al.update([{ key: "x", level: "warn", message: "m" }], 100);
    const again = await al.update([{ key: "x", level: "warn", message: "m" }], 200);
    expect(again[0]!.since).toBe(100);
    expect(await al.update([], 300)).toEqual([]);
  });
});

describe("keeper jobs", () => {
  it("simulates a due rebalance and, read-only, sends nothing", async () => {
    const db = openDb(":memory:");
    const calls: string[] = [];
    const client = { call: async () => (calls.push("call"), { data: "0x" }), estimateGas: async () => 300_000n, readContract: async () => [0n, 0n, false, 0n] } as never;
    const book = { vaults: new Map([["0xv", { address: "0xv", reason: 0, liquidity: 0n, version: 3 }]]), routers: new Map() } as never;
    const k = new Keeper(db, client, book, null, "0x000000000000000000000000000000000000dEaD", { splitter: null, burnPot: null, router: null });
    const r = await k.tick(1000);
    expect(r[0]).toMatchObject({ job: "rebalance", outcome: "simulated" });
    expect(calls.length).toBe(1);
  });
  it("skips a job whose simulation is refused", async () => {
    const db = openDb(":memory:");
    const client = { call: async () => { throw new Error("NotReady(1)"); }, estimateGas: async () => 1n } as never;
    const book = { vaults: new Map([["0xv", { address: "0xv", reason: 0, liquidity: 0n, version: 3 }]]), routers: new Map() } as never;
    const k = new Keeper(db, client, book, null, "0x000000000000000000000000000000000000dEaD", { splitter: null, burnPot: null, router: null });
    const r = await k.tick(1000);
    expect(r[0]!.outcome).toBe("skipped");
  });

  // A v4 vault whose last reading was written at `last`, on a chain whose clock reads `chainNow`. The estimate is
  // the short path (about 27,000 gas, what record() costs while it returns early), as it was seen on the live vault.
  function v4(last: number, chainNow: number, estimate = 26_930n) {
    const sends: { to: string; gas: bigint }[] = [];
    const estimates: number[] = [];
    const client = {
      call: async () => ({ data: "0x" }),
      estimateGas: async () => (estimates.push(1), estimate),
      readContract: async ({ functionName }: { functionName: string }) => (functionName === "RECORD_GAP" ? RECORD_GAP : functionName === "readingIndex" ? 7 : functionName === "readings" ? [last, 0, 0n] : [0n, 0n, false, 0n]),
      getBlock: async () => ({ timestamp: BigInt(chainNow) }),
    } as never;
    const signer = { address: "0x00000000000000000000000000000000000000aa", mode: "live", send: async (to: string, _data: string, gas: bigint) => (sends.push({ to, gas }), "0x" + "ab".repeat(32)) } as never;
    const book = { vaults: new Map([["0xv4", { address: "0xv4", reason: 1, liquidity: 0n, version: 4 }]]), routers: new Map() } as never;
    const db = openDb(":memory:");
    const k = new Keeper(db, client, book, signer, "0x00000000000000000000000000000000000000aa", { splitter: null, burnPot: null, router: null });
    return { k, db, sends, estimates };
  }

  it("does not send record while the vault's gap has not passed on chain", async () => {
    // this machine's clock says five minutes are over; the chain's clock is still a second short of the gap
    const { k, db, sends, estimates } = v4(10_000, 10_000 + RECORD_GAP - 1);
    expect(await k.tick(50_000)).toEqual([]);
    expect(sends).toEqual([]);
    expect(estimates).toEqual([]);
    expect((db.prepare("SELECT COUNT(*) AS n FROM keeper_runs").get() as { n: number }).n).toBe(0);
    // on the edge of the gap it still waits: the estimate must be taken well inside the long path
    const edge = v4(10_000, 10_000 + RECORD_GAP + RECORD_MARGIN - 1);
    expect(await edge.k.tick(50_000)).toEqual([]);
  });

  it("checks again on the next turn and sends once the gap has passed", async () => {
    let chainNow = 10_000 + 60;
    const sends: bigint[] = [];
    const client = {
      call: async () => ({ data: "0x" }),
      estimateGas: async () => 60_335n,
      readContract: async ({ functionName }: { functionName: string }) => (functionName === "RECORD_GAP" ? RECORD_GAP : functionName === "readingIndex" ? 0 : [10_000, 0, 0n]),
      getBlock: async () => ({ timestamp: BigInt(chainNow) }),
    } as never;
    const signer = { address: "0x00000000000000000000000000000000000000aa", mode: "live", send: async (_to: string, _data: string, gas: bigint) => (sends.push(gas), "0x" + "cd".repeat(32)) } as never;
    const book = { vaults: new Map([["0xv4", { address: "0xv4", reason: 1, liquidity: 0n, version: 4 }]]), routers: new Map() } as never;
    const k = new Keeper(openDb(":memory:"), client, book, signer, "0x00000000000000000000000000000000000000aa", { splitter: null, burnPot: null, router: null });
    expect(await k.tick(50_000)).toEqual([]);
    expect(await k.tick(50_004)).toEqual([]);
    chainNow = 10_000 + RECORD_GAP + RECORD_MARGIN;
    const r = await k.tick(50_008);
    expect(r[0]).toMatchObject({ job: "record", outcome: "sent" });
    expect(sends.length).toBe(1);
    // sent once: the next turn waits for this machine's five minutes as before
    expect(await k.tick(50_012)).toEqual([]);
  });

  it("a short-path estimate can never under-fund record", async () => {
    // 26,930 was the estimate behind the sends that ran out at 55,009 gas; the long path used 57,886
    const { k, sends } = v4(10_000, 10_000 + RECORD_GAP + RECORD_MARGIN);
    const r = await k.tick(50_000);
    expect(r[0]).toMatchObject({ job: "record", outcome: "sent" });
    expect(sends[0]!.gas).toBe(GAS_FLOOR.record);
    expect(sends[0]!.gas).toBeGreaterThan(2n * 57_886n);
  });

  it("gives every job a floor, and keeps the room above a large estimate", () => {
    for (const job of ["record", "split", "router", "burn", "compound", "rebalance"]) {
      expect(gasFor(job, 21_000n)).toBe(GAS_FLOOR[job]);
      expect(GAS_FLOOR[job]!).toBeGreaterThanOrEqual(150_000n);
    }
    expect(gasFor("unknown", 1n)).toBe(400_000n);
    expect(gasFor("record", 1_000_000n)).toBe(1_320_000n);
    // the most each job has used on chain so far, with at least half again above it
    expect(GAS_FLOOR.record!).toBeGreaterThan((57_886n * 3n) / 2n);
    expect(GAS_FLOOR.split!).toBeGreaterThan((125_014n * 3n) / 2n);
    expect(GAS_FLOOR.router!).toBeGreaterThan((95_939n * 3n) / 2n);
    expect(GAS_FLOOR.burn!).toBeGreaterThan((202_372n * 3n) / 2n);
  });

  it("an unreadable vault is not sent to, and a reverted send keeps its hash", async () => {
    const client = { call: async () => ({ data: "0x" }), estimateGas: async () => 60_000n, readContract: async () => { throw new Error("node down"); }, getBlock: async () => ({ timestamp: 1n }) } as never;
    const hash = "0x" + "ef".repeat(32);
    const signer = { address: "0x00000000000000000000000000000000000000aa", mode: "live", send: async () => { throw new Error(`reverted on chain: ${hash}`); } } as never;
    const book = { vaults: new Map([["0xv4", { address: "0xv4", reason: 0, liquidity: 0n, version: 4 }]]), routers: new Map() } as never;
    const db = openDb(":memory:");
    const k = new Keeper(db, client, book, signer, "0x00000000000000000000000000000000000000aa", { splitter: null, burnPot: null, router: null });
    const r = await k.tick(50_000);
    // the rebalance was due and its send reverted; record was never tried because the vault could not be read
    expect(r.map((x) => x.job)).toEqual(["rebalance"]);
    expect(r[0]).toMatchObject({ outcome: "failed", tx: hash });
  });

  it("keeps about a month of runs", async () => {
    const db = openDb(":memory:");
    const put = db.prepare("INSERT INTO keeper_runs (at, job, target, outcome, detail, tx) VALUES (?,?,?,?,?,?)");
    const now = 40 * 86_400;
    put.run(now - 31 * 86_400, "record", "0xv", "sent", "record()", null);
    put.run(now - 29 * 86_400, "record", "0xv", "sent", "record()", null);
    const k = new Keeper(db, { readContract: async () => [0n, 0n, false, 0n] } as never, { vaults: new Map(), routers: new Map() } as never, null, "0x000000000000000000000000000000000000dEaD", { splitter: null, burnPot: null, router: null });
    await k.tick(now);
    expect((db.prepare("SELECT COUNT(*) AS n FROM keeper_runs").get() as { n: number }).n).toBe(1);
  });
});
