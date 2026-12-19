import { describe, expect, it } from "vitest";
import { openDb, setMeta } from "../src/db.js";
import { Track, dayState, expectedMinutes, percentile, PARTS } from "../src/track.js";

const DAY = 86_400;
const T0 = 20_000 * DAY; // a midnight
const ms = (s: number) => s * 1000;
const fine = { headAgeSeconds: 2, stages: Object.fromEntries(PARTS.map((p) => [p, 3])), errors: {} };

interface View {
  since: number | null;
  uptime: { overall: number | null; parts: { key: string; uptime: number | null; days: { day: number; state: string; uptime: number | null; minutes: number; ok: number; slow: number; err: number; down: number }[] }[] };
  speed: { hours: { t: number; requests: number; p50: number | null; p95: number | null; lag: number | null; lagMax: number | null }[] };
  work: { since: number | null; totals: Record<string, number>; days: ({ day: number } & Record<string, number>)[]; recent: { job: string; kind: string; outcome: string; tx: string | null }[] };
  coverage: { days: { day: number; blocks: number | null; pools: number | null; swaps: number | null; whole: boolean }[] };
}

describe("the track record", () => {
  it("has no figure before the first note: every day says no data, nothing is filled in", () => {
    const t = new Track(openDb(":memory:"));
    const v = t.view(ms(T0 + 3600)) as View;
    expect(v.since).toBeNull();
    expect(v.uptime.overall).toBeNull();
    expect(v.uptime.parts.length).toBe(PARTS.length);
    for (const p of v.uptime.parts) {
      expect(p.days.length).toBe(30);
      expect(p.days.every((d) => d.state === "none" && d.uptime === null)).toBe(true);
    }
    expect(v.speed.hours).toEqual([]);
    expect(v.work.days).toEqual([]);
    expect(v.coverage.days).toEqual([]);
  });

  it("notes each minute once, however often it is asked", () => {
    const db = openDb(":memory:");
    const t = new Track(db);
    expect(t.sample(fine, ms(T0 + 60))).toBe(true);
    expect(t.sample(fine, ms(T0 + 70))).toBe(false);
    expect(t.sample(fine, ms(T0 + 119))).toBe(false);
    expect(t.sample(fine, ms(T0 + 120))).toBe(true);
    // the engine restarted inside a minute that was already noted
    expect(new Track(db).sample(fine, ms(T0 + 130))).toBe(false);
    const r = db.prepare("SELECT ok, slow, err FROM track_parts WHERE part = 'head'").get();
    expect(r).toEqual({ ok: 2, slow: 0, err: 0 });
    expect(t.since()).toBe(T0 + 60);
  });

  it("tells running on time from late and failing, with a longer leash for the ten-minute pool check", () => {
    const s = Track.states({ stages: { head: 4, prices: 250, census: 700, history: 400, keeper: 181 }, errors: { strategies: { message: "x" }, head: undefined } });
    expect(s.head).toBe("ok");
    expect(s.prices).toBe("ok");
    expect(s.census).toBe("ok");
    expect(s.history).toBe("slow");
    expect(s.keeper).toBe("slow");
    expect(s.strategies).toBe("err");
    expect(s.vaults).toBe("slow"); // never ran
  });

  it("colours a day by the minutes a part ran on time, and counts minutes with no note as down", () => {
    expect(dayState(0, 0)).toBe("none");
    expect(dayState(1440, 1440)).toBe("ok");
    expect(dayState(1433, 1440)).toBe("ok"); // seven minutes: a restart
    expect(dayState(1400, 1440)).toBe("warn");
    expect(dayState(1000, 1440)).toBe("err");
    // a day that has only just begun is judged by the same minutes, not by a share of the little there is
    expect(dayState(59, 60)).toBe("ok");
    expect(dayState(52, 60)).toBe("warn");
    expect(dayState(0, 80)).toBe("err");
    expect(expectedMinutes(T0, T0 + 600, T0 + 3 * DAY)).toBe(1430);
    expect(expectedMinutes(T0 + DAY, T0 + 600, T0 + 3 * DAY)).toBe(1440);
    expect(expectedMinutes(T0 - DAY, T0 + 600, T0 + 3 * DAY)).toBe(0);
    expect(expectedMinutes(T0, T0, T0 + 59)).toBe(1);

    const db = openDb(":memory:");
    const t = new Track(db);
    // an hour of notes: fine for 30 minutes, the keeper failing for 10, then the engine down for 20 (no notes)
    for (let m = 0; m < 30; m++) t.sample(fine, ms(T0 + m * 60));
    for (let m = 30; m < 40; m++) t.sample({ ...fine, errors: { keeper: { message: "no gas" } } }, ms(T0 + m * 60));
    // the minute now running (the 60th) has no note yet, so it is not counted against anything
    const v = t.view(ms(T0 + 60 * 60 + 30)) as View;
    const head = v.uptime.parts.find((p) => p.key === "head")!;
    const keeper = v.uptime.parts.find((p) => p.key === "keeper")!;
    const today = head.days[head.days.length - 1]!;
    expect(today.day).toBe(T0);
    expect(today).toMatchObject({ minutes: 60, ok: 40, down: 20, state: "warn" });
    expect(today.uptime).toBeCloseTo(40 / 60);
    expect(keeper.days[keeper.days.length - 1]).toMatchObject({ minutes: 60, ok: 30, err: 10, down: 20 });
    // the days before the first note stay without data
    expect(head.days.slice(0, -1).every((d) => d.state === "none")).toBe(true);
    expect(v.uptime.overall).toBeCloseTo((40 * 8 + 30) / (60 * 9));
  });

  it("keeps the response time by the hour, joined across a restart, and the head's age", () => {
    expect(percentile([], 0.5)).toBe(0);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.5)).toBe(5);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.95)).toBe(10);
    const db = openDb(":memory:");
    const t = new Track(db);
    for (let i = 1; i <= 100; i++) t.request(i, ms(T0 + 10));
    t.sample({ ...fine, headAgeSeconds: 2 }, ms(T0 + 60));
    t.sample({ ...fine, headAgeSeconds: 8 }, ms(T0 + 120));
    let h = (t.view(ms(T0 + 130)) as View).speed.hours;
    expect(h).toEqual([{ t: T0, requests: 100, p50: 50, p95: 95, lag: 5, lagMax: 8 }]);
    // a second run of the engine inside the same hour adds to it instead of replacing it
    const t2 = new Track(db);
    for (let i = 0; i < 100; i++) t2.request(150, ms(T0 + 200));
    t2.sample(fine, ms(T0 + 240));
    h = (t2.view(ms(T0 + 250)) as View).speed.hours;
    expect(h[0]).toMatchObject({ requests: 200, p50: 100, p95: 122.5 });
    // the next hour starts clean; an hour with notes but no request has no response time
    t2.request(7, ms(T0 + 3700));
    t2.sample(fine, ms(T0 + 3720));
    t2.sample(fine, ms(T0 + 2 * 3600 + 60));
    h = (t2.view(ms(T0 + 2 * 3600 + 90)) as View).speed.hours;
    expect(h.map((x) => [x.t, x.requests, x.p50])).toEqual([[T0, 200, 100], [T0 + 3600, 1, 7], [T0 + 7200, 0, null]]);
  });

  it("drops what is older than it keeps", () => {
    const db = openDb(":memory:");
    const t = new Track(db, 30);
    t.request(5, ms(T0 + 10));
    t.sample(fine, ms(T0 + 60));
    t.sample(fine, ms(T0 + 29 * DAY));
    expect((db.prepare("SELECT COUNT(DISTINCT hour) AS n FROM track_parts").get() as { n: number }).n).toBe(2);
    t.sample(fine, ms(T0 + 31 * DAY));
    expect((db.prepare("SELECT COUNT(DISTINCT hour) AS n FROM track_parts").get() as { n: number }).n).toBe(2);
    expect((db.prepare("SELECT MIN(hour) AS h FROM track_speed").get() as { h: number }).h).toBe((T0 + 29 * DAY) / 3600);
  });

  it("counts the keeper's sends per day and lists the latest with their transactions", () => {
    const db = openDb(":memory:");
    const put = db.prepare("INSERT INTO keeper_runs (at, job, target, outcome, detail, tx) VALUES (?,?,?,?,?,?)");
    const tx = (c: string) => "0x" + c.repeat(64);
    put.run(T0 + 100, "record", "0xv", "sent", "record()", tx("a"));
    put.run(T0 + 200, "record", "0xv", "failed", `reverted on chain: ${tx("b")}`, null);
    put.run(T0 + 300, "router", "0xr", "sent", "sweep()", tx("c"));
    put.run(T0 + 400, "split", "0xs", "sent", "sweep()", tx("d"));
    put.run(T0 + 500, "burn", "0xp", "sent", "burn()", tx("e"));
    put.run(T0 + 600, "rebalance", "0xv", "skipped", "simulation refused: NotReady", null);
    put.run(T0 + 700, "compound", "0xv", "simulated", "would send compound()", null);
    put.run(T0 + DAY + 100, "rebalance", "0xv", "sent", "rebalance()", tx("f"));
    put.run(T0 + DAY + 200, "compound", "0xv", "sent", "compound()", tx("1"));
    put.run(T0 + DAY + 300, "burn", "0xp", "failed", "insufficient funds", null);
    const v = new Track(db).view(ms(T0 + DAY + 400)) as View;
    expect(v.work.since).toBe(T0 + 100);
    expect(v.work.days).toEqual([
      { day: T0, rebalance: 0, compound: 0, record: 1, sweep: 2, burn: 1, failed: 1 },
      { day: T0 + DAY, rebalance: 1, compound: 1, record: 0, sweep: 0, burn: 0, failed: 1 },
    ]);
    expect(v.work.totals).toEqual({ rebalance: 1, compound: 1, record: 1, sweep: 2, burn: 1, failed: 2 });
    // newest first; simulated and skipped runs are not on-chain work; a reverted send points at its transaction
    expect(v.work.recent.map((r) => r.job)).toEqual(["burn", "compound", "rebalance", "burn", "split", "router", "record", "record"]);
    expect(v.work.recent[0]).toMatchObject({ outcome: "failed", tx: null });
    expect(v.work.recent[7]).toMatchObject({ outcome: "sent", tx: tx("a") });
    expect(v.work.recent[6]).toMatchObject({ outcome: "failed", tx: tx("b") });
    expect(v.work.recent[4]).toMatchObject({ kind: "sweep" });
  });

  it("works out the chain covered per day from the kept block times", () => {
    const db = openDb(":memory:");
    // ten blocks a second: anchors a day apart, three days back from the head
    const bt = db.prepare("INSERT INTO block_times (block, time) VALUES (?, ?)");
    for (let d = -3; d <= 0; d++) bt.run(1_000_000 + (d + 3) * 864_000, T0 + d * DAY);
    const head = 1_000_000 + 3 * 864_000 + 36_000; // an hour into today
    bt.run(head, T0 + 3600);
    const t = new Track(db);
    expect(t.blockAt(T0 - DAY, head, T0 + 3600)).toBe(1_000_000 + 2 * 864_000);
    expect(t.blockAt(T0 + 5 * DAY, head, T0 + 3600)).toBe(head);
    expect(t.blockAt(T0 - 10 * DAY, head, T0 + 3600)).toBeNull();
    // a stretch with no block time kept within three hours is not guessed at
    expect(t.blockAt(T0 - DAY / 2, head, T0 + 3600)).toBeNull();
    for (let d = -3; d < 0; d++) for (let hh = 2; hh < 24; hh += 2) bt.run(1_000_000 + (d + 3) * 864_000 + hh * 36_000, T0 + d * DAY + hh * 3600);
    expect(t.blockAt(T0 - DAY / 2 + 1800, head, T0 + 3600)).toBe(1_000_000 + 2 * 864_000 + 432_000 + 18_000);
    const pool = db.prepare("INSERT INTO pools (id, version, token0, token1, fee, tick_spacing, created_block) VALUES (?, 3, '0xa', '0xb', 3000, 60, ?)");
    pool.run("0x1", 1_000_000 + 2 * 864_000 + 5); // yesterday
    pool.run("0x2", 1_000_000 + 2 * 864_000 + 9); // yesterday
    pool.run("0x3", head - 10); // today
    pool.run("0x4", 5); // long ago
    // swaps are counted from the middle of the day before yesterday on
    setMeta(db, "activity:low", String(1_000_000 + 864_000 + 400_000));
    setMeta(db, "activity:high", String(head));
    const discovery = { at: head, readTo() { return this.at; } };
    const act = db.prepare("INSERT INTO activity (pool, version, hour, swaps) VALUES (?, 3, ?, ?)");
    act.run("0x1", (T0 - 2 * DAY) / 3600 + 13, 50);
    act.run("0x1", (T0 - DAY) / 3600, 700);
    act.run("0x2", (T0 - DAY) / 3600 + 23, 300);
    act.run("0x1", T0 / 3600, 40);
    t.coverage({ head: BigInt(head), discovery }, ms(T0 + 3600));
    const v = t.view(ms(T0 + 3600)) as View;
    expect(v.coverage.days).toEqual([
      // the swap count only reaches half way into the second day, so these two have no swap figure and are worked
      // out again until they are older than the hours of swaps that are kept
      { day: T0 - 3 * DAY, blocks: 864_000, pools: 0, swaps: null, whole: false },
      { day: T0 - 2 * DAY, blocks: 864_000, pools: 0, swaps: null, whole: false },
      { day: T0 - DAY, blocks: 864_000, pools: 2, swaps: 1000, whole: true },
      { day: T0, blocks: 36_000, pools: 1, swaps: 40, whole: false },
    ]);
    // a finished day is kept as it was worked out; today grows
    db.prepare("DELETE FROM activity WHERE hour < ?").run(T0 / 3600);
    act.run("0x2", T0 / 3600 + 1, 60);
    bt.run(head + 36_000, T0 + 7200);
    setMeta(db, "activity:high", String(head + 36_000));
    discovery.at = head + 36_000;
    t.coverage({ head: BigInt(head + 36_000), discovery }, ms(T0 + 7200), true);
    const v2 = t.view(ms(T0 + 7200)) as View;
    expect(v2.coverage.days[2]).toMatchObject({ pools: 2, swaps: 1000 });
    expect(v2.coverage.days[3]).toMatchObject({ blocks: 72_000, swaps: 100, whole: false });
  });

  it("gives no figure for a count that does not reach across the day", () => {
    const db = openDb(":memory:");
    const bt = db.prepare("INSERT INTO block_times (block, time) VALUES (?, ?)");
    for (let hh = -48; hh <= 1; hh++) bt.run(2_000_000 + (hh + 48) * 36_000, T0 + hh * 3600);
    const head = 2_000_000 + 49 * 36_000;
    // the swap count stopped in the middle of yesterday, and the pool factories are read no further than that
    setMeta(db, "activity:low", "1");
    setMeta(db, "activity:high", String(2_000_000 + 36 * 36_000));
    db.prepare("INSERT INTO activity (pool, version, hour, swaps) VALUES ('0x1', 3, ?, 500)").run((T0 - 2 * DAY) / 3600);
    db.prepare("INSERT INTO activity (pool, version, hour, swaps) VALUES ('0x1', 3, ?, 90)").run((T0 - DAY) / 3600 + 2);
    const t = new Track(db);
    t.coverage({ head: BigInt(head), discovery: { readTo: () => 2_000_000 + 36 * 36_000 } }, ms(T0 + 3600));
    const v = t.view(ms(T0 + 3600)) as View;
    expect(v.coverage.days).toEqual([
      { day: T0 - 2 * DAY, blocks: 864_000, pools: 0, swaps: 500, whole: true },
      { day: T0 - DAY, blocks: 864_000, pools: null, swaps: null, whole: false },
      { day: T0, blocks: 36_000, pools: null, swaps: null, whole: false },
    ]);
    // without the pool reader at all (it can be switched off) there is no pool figure
    const t2 = new Track(openDb(":memory:"));
    t2.coverage({ head: 0n }, ms(T0));
    expect((t2.view(ms(T0)) as View).coverage.days).toEqual([]);
  });

  it("drops notes taken another way, once, and keeps everything else", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO track_parts (hour, part, ok, slow, err) VALUES (1, 'head', 0, 1, 0)").run();
    setMeta(db, "track:since", "3600");
    setMeta(db, "track:minute", "60");
    db.prepare("INSERT INTO track_speed (hour, requests, p50_ms, p95_ms, lag_n, lag_sum, lag_max) VALUES (1, 5, 2, 9, 1, 3, 3)").run();
    const t = new Track(db);
    expect(t.since()).toBeNull();
    expect((db.prepare("SELECT COUNT(*) AS n FROM track_parts").get() as { n: number }).n).toBe(0);
    expect((db.prepare("SELECT COUNT(*) AS n FROM track_speed").get() as { n: number }).n).toBe(1);
    t.sample(fine, ms(T0 + 60));
    expect(new Track(db).since()).toBe(T0 + 60);
  });
});
