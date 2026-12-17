import { describe, expect, it } from "vitest";
import { openDb } from "../src/db.js";
import { sendingMode } from "../src/keeper/signer.js";
import { computeAlerts, Alerts, LOW_GAS_WEI } from "../src/keeper/alerts.js";
import { Keeper } from "../src/keeper/jobs.js";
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
});
