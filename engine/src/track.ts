// The track record behind the status page. Once a minute the engine notes, for each of its parts, whether the part
// ran on time, ran late or failed; how long its own API took to answer; and how old its reading of the head was. The
// notes are kept by the hour for about a month, next to the keeper's log and the chain covered per day. Everything
// served from here is counted, never filled in: a day before the notes began has no figure at all.
import type { DB } from "./db.js";
import { getMeta, setMeta } from "./db.js";
import type { Engine } from "./engine.js";

/** The parts the status page lists, in its order. */
export const PARTS = ["head", "prices", "activity", "census", "history", "strategies", "vaults", "keeper", "token"] as const;
/** How old a part's last good run may be and still count as on time. Pools are checked every ten minutes. */
const FRESH: Record<string, number> = { census: 1500, prices: 300 };
const FRESH_DEFAULT = 180;
/** A day is fully up with at most this many minutes not on time (99.5% of a whole day), and degraded up to the
 *  second (95%). Counted in minutes, not as a share, so a day that has only just begun is judged like any other. */
export const UP_MINUTES = 1440 * 0.005;
export const DEGRADED_MINUTES = 1440 * 0.05;
/** How the notes are taken. Notes taken another way are not comparable and are dropped when this changes. */
const SCHEME = "2";
const BUFFER = 20_000;
const COVERAGE_MS = 10 * 60_000;
const COVERAGE_DAYS = 14;
/** A block time this near (seconds) on both sides places a moment on the chain. */
const NEAR = 3 * 3600;
/** A count this close to a day's last block (about a minute) reaches across the day. */
const SLACK_BLOCKS = 600;
/** The jobs the keeper sends, under the names the page uses. */
export const WORK = { rebalance: "rebalance", compound: "compound", record: "record", router: "sweep", split: "sweep", burn: "burn" } as const;
export type WorkKind = "rebalance" | "compound" | "record" | "sweep" | "burn";

export type PartState = "ok" | "slow" | "err";
export type DayState = "ok" | "warn" | "err" | "none";

export function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[i]!;
}

/** What a day's bar says, from the minutes a part ran on time out of the minutes it could have. */
export function dayState(ok: number, expected: number): DayState {
  if (expected <= 0) return "none";
  const off = expected - ok;
  return off <= UP_MINUTES ? "ok" : off <= DEGRADED_MINUTES ? "warn" : "err";
}

/** The minutes of [dayStart, dayStart + 1 day) that lie between the first note and now. */
export function expectedMinutes(dayStart: number, since: number, now: number): number {
  const a = Math.max(Math.floor(dayStart / 60), Math.floor(since / 60));
  const b = Math.min(Math.floor((dayStart + 86_400) / 60) - 1, Math.floor(now / 60));
  return Math.max(0, b - a + 1);
}

const dayOf = (t: number) => Math.floor(t / 86_400) * 86_400;

export class Track {
  private minute = 0;
  private buf: number[] = [];
  private seen = 0;
  private bufHour = 0;
  private carry: { n: number; p50: number; p95: number } | null = null;
  private lastCoverage = 0;
  private cache: { at: number; body: unknown } | null = null;

  constructor(
    private db: DB,
    private keepDays = 30,
  ) {
    if (getMeta(db, "track:scheme") !== SCHEME) {
      db.transaction(() => {
        db.prepare("DELETE FROM track_parts").run();
        db.prepare("DELETE FROM meta WHERE key IN ('track:since', 'track:minute')").run();
        setMeta(db, "track:scheme", SCHEME);
      })();
    }
  }

  /** When the notes began (unix seconds), or null before the first one. */
  since(): number | null {
    const v = getMeta(this.db, "track:since");
    return v ? Number(v) : null;
  }

  /** One API answer took this long. Kept as a bounded sample of the hour. */
  request(ms: number, now = Date.now()): void {
    this.roll(Math.floor(now / 3_600_000));
    this.seen++;
    if (this.buf.length < BUFFER) this.buf.push(ms);
    else {
      const i = Math.floor(Math.random() * this.seen);
      if (i < BUFFER) this.buf[i] = ms;
    }
  }

  /** A new hour: the one before is written and the sample starts again. */
  private roll(hour: number): void {
    if (hour === this.bufHour) return;
    this.flush();
    this.buf = [];
    this.seen = 0;
    this.carry = null;
    this.bufHour = hour;
  }

  /** Writes the hour's response times. An hour begun by an earlier run of the engine is joined by count. */
  flush(): void {
    if (!this.seen || !this.bufHour) return;
    if (!this.carry) {
      const r = this.db.prepare("SELECT requests AS n, p50_ms AS p50, p95_ms AS p95 FROM track_speed WHERE hour = ?").get(this.bufHour) as { n: number; p50: number | null; p95: number | null } | undefined;
      this.carry = r && r.n > 0 && r.p50 !== null && r.p95 !== null ? { n: r.n, p50: r.p50, p95: r.p95 } : { n: 0, p50: 0, p95: 0 };
    }
    const sorted = [...this.buf].sort((a, b) => a - b);
    const c = this.carry;
    const n = c.n + this.seen;
    const p50 = (c.p50 * c.n + percentile(sorted, 0.5) * this.seen) / n;
    const p95 = (c.p95 * c.n + percentile(sorted, 0.95) * this.seen) / n;
    this.db
      .prepare("INSERT INTO track_speed (hour, requests, p50_ms, p95_ms, lag_n, lag_sum, lag_max) VALUES (?,?,?,?,0,0,0) ON CONFLICT(hour) DO UPDATE SET requests = excluded.requests, p50_ms = excluded.p50_ms, p95_ms = excluded.p95_ms")
      .run(this.bufHour, n, Math.round(p50 * 100) / 100, Math.round(p95 * 100) / 100);
  }

  /** The state of each part right now. */
  static states(st: { stages: Record<string, number>; errors: Record<string, unknown> }): Record<string, PartState> {
    const out: Record<string, PartState> = {};
    for (const p of PARTS) {
      const age = st.stages[p];
      out[p] = st.errors[p] ? "err" : age !== undefined && age <= (FRESH[p] ?? FRESH_DEFAULT) ? "ok" : "slow";
    }
    return out;
  }

  /** Called often; notes each minute once. Returns true when it wrote. */
  sample(st: { stages: Record<string, number>; errors: Record<string, unknown>; headAgeSeconds: number | null }, now = Date.now()): boolean {
    const minute = Math.floor(now / 60_000);
    if (minute === this.minute) return false;
    // a restart inside a minute already noted does not note it twice
    if (Number(getMeta(this.db, "track:minute") || 0) >= minute) {
      this.minute = minute;
      return false;
    }
    this.minute = minute;
    const hour = Math.floor(now / 3_600_000);
    this.roll(hour);
    const states = Track.states(st);
    const put = this.db.prepare("INSERT INTO track_parts (hour, part, ok, slow, err) VALUES (?,?,?,?,?) ON CONFLICT(hour, part) DO UPDATE SET ok = ok + excluded.ok, slow = slow + excluded.slow, err = err + excluded.err");
    this.db.transaction(() => {
      for (const p of PARTS) put.run(hour, p, states[p] === "ok" ? 1 : 0, states[p] === "slow" ? 1 : 0, states[p] === "err" ? 1 : 0);
      if (st.headAgeSeconds !== null) {
        this.db
          .prepare("INSERT INTO track_speed (hour, requests, p50_ms, p95_ms, lag_n, lag_sum, lag_max) VALUES (?,0,NULL,NULL,1,?,?) ON CONFLICT(hour) DO UPDATE SET lag_n = lag_n + 1, lag_sum = lag_sum + excluded.lag_sum, lag_max = MAX(lag_max, excluded.lag_max)")
          .run(hour, st.headAgeSeconds, st.headAgeSeconds);
      }
      if (!getMeta(this.db, "track:since")) setMeta(this.db, "track:since", String(minute * 60));
      setMeta(this.db, "track:minute", String(minute));
      const floor = hour - this.keepDays * 24;
      this.db.prepare("DELETE FROM track_parts WHERE hour < ?").run(floor);
      this.db.prepare("DELETE FROM track_speed WHERE hour < ?").run(floor);
      this.db.prepare("DELETE FROM track_days WHERE day < ?").run((Math.floor(now / 86_400_000) - this.keepDays) * 86_400);
    })();
    this.flush();
    this.cache = null;
    return true;
  }

  /** The block that was the head at a time, from the kept block times, or null where no block time is kept within
   *  three hours on both sides: a stretch the engine did not read is not guessed at. */
  blockAt(t: number, head: number, now: number): number | null {
    if (t >= now) return head;
    // block times are kept by block, and time rises with the block: the last block at or before `t` is found by
    // halving the kept range (the table has no index by time, and can be large)
    const at = this.db.prepare("SELECT block, time FROM block_times WHERE block <= ? ORDER BY block DESC LIMIT 1");
    const next = this.db.prepare("SELECT block, time FROM block_times WHERE block > ? ORDER BY block ASC LIMIT 1");
    const ends = this.db.prepare("SELECT MIN(block) AS a, MAX(block) AS b FROM block_times").get() as { a: number | null; b: number | null };
    if (ends.a === null || ends.b === null) return null;
    let low = ends.a;
    let high = ends.b;
    let lo: { block: number; time: number } | undefined;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const r = at.get(mid) as { block: number; time: number } | undefined;
      if (r && r.time <= t) {
        lo = r;
        low = mid + 1;
      } else high = (r?.block ?? mid) - 1;
    }
    const hi = lo ? (lo.time === t ? lo : (next.get(lo.block) as { block: number; time: number } | undefined)) : undefined;
    if (!lo || !hi || t - lo.time > NEAR || hi.time - t > NEAR) return null;
    if (hi.time === lo.time) return lo.block;
    return lo.block + Math.floor(((hi.block - lo.block) * (t - lo.time)) / (hi.time - lo.time));
  }

  /** The chain covered per day: blocks, new pools found in them and swaps counted. A finished day is worked out
   *  once and kept; today is counted again every ten minutes. A figure is only given for a day its count reaches
   *  right across: `poolsTo` is the block the pool factories are read up to. */
  coverage(engine: { head: bigint; discovery?: { readTo(): number | null } }, now = Date.now(), force = false): void {
    if (!force && now - this.lastCoverage < COVERAGE_MS) return;
    const head = Number(engine.head);
    if (!head) return;
    this.lastCoverage = now;
    const nowS = Math.floor(now / 1000);
    const today = dayOf(nowS);
    const done = new Set((this.db.prepare("SELECT day FROM track_days WHERE final = 1").all() as { day: number }[]).map((r) => r.day));
    const spans: { day: number; from: number; to: number }[] = [];
    for (let i = 0; i < COVERAGE_DAYS; i++) {
      const day = today - i * 86_400;
      if (done.has(day)) continue;
      const from = this.blockAt(day, head, nowS);
      const to = this.blockAt(day + 86_400, head, nowS);
      if (from === null || to === null || to <= from) continue;
      spans.push({ day, from, to });
    }
    if (!spans.length) return;
    // every span in one pass over the pools
    const sums = spans.map(() => "SUM(created_block >= ? AND created_block < ?)").join(", ");
    const pools = this.db.prepare(`SELECT ${sums} FROM pools`).raw().get(...spans.flatMap((s) => [s.from, s.to])) as (number | null)[];
    const poolsTo = engine.discovery ? engine.discovery.readTo() : null;
    // swaps are counted from `low` to `high`, and kept by the hour for eight days
    const low = Number(getMeta(this.db, "activity:low") || 0);
    const high = Number(getMeta(this.db, "activity:high") || 0);
    const firstHour = (this.db.prepare("SELECT MIN(hour) AS h FROM activity").get() as { h: number | null }).h;
    const put = this.db.prepare("INSERT INTO track_days (day, blocks, pools, swaps, final) VALUES (?,?,?,?,?) ON CONFLICT(day) DO UPDATE SET blocks = excluded.blocks, pools = COALESCE(excluded.pools, pools), swaps = COALESCE(excluded.swaps, swaps), final = excluded.final");
    this.db.transaction(() => {
      spans.forEach((s, i) => {
        const swapsWhole = low > 0 && low <= s.from && high >= s.to - SLACK_BLOCKS && firstHour !== null && firstHour * 3600 <= s.day + 3600;
        const swaps = swapsWhole ? ((this.db.prepare("SELECT SUM(swaps) AS n FROM activity WHERE hour >= ? AND hour < ?").get(s.day / 3600, s.day / 3600 + 24) as { n: number | null }).n ?? 0) : null;
        const poolsWhole = poolsTo !== null && poolsTo >= s.to - SLACK_BLOCKS;
        // kept for good once the day is over and nothing more can be added to it: its counts reach across it, or it
        // is older than the hours of swaps that are kept
        const final = s.day < today && poolsWhole && (swapsWhole || s.day < today - 8 * 86_400);
        put.run(s.day, s.to - s.from, poolsWhole ? Number(pools[i] ?? 0) : null, swaps, final ? 1 : 0);
      });
    })();
    this.cache = null;
  }

  /** Everything the status page draws. */
  view(now = Date.now(), days = this.keepDays): unknown {
    if (this.cache && now - this.cache.at < 20_000) return this.cache.body;
    const nowS = Math.floor(now / 1000);
    const today = dayOf(nowS);
    const since = this.since();
    // the minute now running counts once it has been noted, not before
    const noted = Number(getMeta(this.db, "track:minute") || 0) * 60;
    const upTo = noted >= Math.floor(nowS / 60) * 60 ? nowS : Math.floor(nowS / 60) * 60 - 1;
    const first = today - (days - 1) * 86_400;
    const rows = this.db.prepare("SELECT hour, part, ok, slow, err FROM track_parts WHERE hour >= ?").all(first / 3600) as { hour: number; part: string; ok: number; slow: number; err: number }[];
    const byPart = new Map<string, Map<number, { ok: number; slow: number; err: number }>>();
    for (const r of rows) {
      const m = byPart.get(r.part) ?? new Map();
      const d = dayOf(r.hour * 3600);
      const x = m.get(d) ?? { ok: 0, slow: 0, err: 0 };
      x.ok += r.ok;
      x.slow += r.slow;
      x.err += r.err;
      m.set(d, x);
      byPart.set(r.part, m);
    }
    let okAll = 0;
    let expAll = 0;
    const parts = PARTS.map((key) => {
      let ok = 0;
      let exp = 0;
      const list = [];
      for (let d = first; d <= today; d += 86_400) {
        const expected = since === null ? 0 : expectedMinutes(d, since, upTo);
        const x = byPart.get(key)?.get(d) ?? { ok: 0, slow: 0, err: 0 };
        const good = Math.min(x.ok, expected);
        ok += good;
        exp += expected;
        list.push({ day: d, state: dayState(good, expected), uptime: expected ? good / expected : null, minutes: expected, ok: good, slow: x.slow, err: x.err, down: Math.max(0, expected - x.ok - x.slow - x.err) });
      }
      okAll += ok;
      expAll += exp;
      return { key, uptime: exp ? ok / exp : null, days: list };
    });
    const speed = (this.db.prepare("SELECT hour, requests, p50_ms, p95_ms, lag_n, lag_sum, lag_max FROM track_speed WHERE hour > ? ORDER BY hour").all(Math.floor(nowS / 3600) - 168) as { hour: number; requests: number; p50_ms: number | null; p95_ms: number | null; lag_n: number; lag_sum: number; lag_max: number }[]).map((r) => ({
      t: r.hour * 3600,
      requests: r.requests,
      p50: r.requests ? r.p50_ms : null,
      p95: r.requests ? r.p95_ms : null,
      lag: r.lag_n ? Math.round((r.lag_sum / r.lag_n) * 10) / 10 : null,
      lagMax: r.lag_n ? r.lag_max : null,
    }));
    // the keeper's log: what was sent per day, and the latest sends
    const runs = this.db.prepare("SELECT at, job, outcome FROM keeper_runs WHERE at >= ? AND outcome IN ('sent', 'failed')").all(first) as { at: number; job: string; outcome: string }[];
    const workDays = new Map<number, Record<WorkKind | "failed", number>>();
    const totals: Record<WorkKind | "failed", number> = { rebalance: 0, compound: 0, record: 0, sweep: 0, burn: 0, failed: 0 };
    for (const r of runs) {
      const kind = (WORK as Record<string, WorkKind>)[r.job];
      if (!kind) continue;
      const d = dayOf(r.at);
      const x = workDays.get(d) ?? { rebalance: 0, compound: 0, record: 0, sweep: 0, burn: 0, failed: 0 };
      const k = r.outcome === "sent" ? kind : "failed";
      x[k]++;
      totals[k]++;
      workDays.set(d, x);
    }
    const firstRun = (this.db.prepare("SELECT MIN(at) AS at FROM keeper_runs WHERE outcome IN ('sent', 'failed')").get() as { at: number | null }).at;
    const recent = (this.db.prepare("SELECT at, job, target, outcome, detail, tx FROM keeper_runs WHERE outcome IN ('sent', 'failed') ORDER BY id DESC LIMIT 12").all() as { at: number; job: string; target: string; outcome: string; detail: string; tx: string | null }[]).map((r) => ({
      at: r.at,
      job: r.job,
      kind: (WORK as Record<string, WorkKind>)[r.job] ?? r.job,
      target: r.target,
      outcome: r.outcome,
      tx: r.tx ?? r.detail.match(/reverted on chain: (0x[0-9a-fA-F]{64})/)?.[1] ?? null,
    }));
    const cover = this.db.prepare("SELECT day, blocks, pools, swaps, final FROM track_days WHERE day >= ? ORDER BY day").all(today - (COVERAGE_DAYS - 1) * 86_400) as { day: number; blocks: number | null; pools: number | null; swaps: number | null; final: number }[];
    const body = {
      at: nowS,
      since,
      days,
      uptime: { overall: expAll ? okAll / expAll : null, parts },
      speed: { hours: speed },
      work: { since: firstRun, totals, days: [...workDays].sort((a, b) => a[0] - b[0]).map(([day, x]) => ({ day, ...x })), recent },
      coverage: { days: cover.map((c) => ({ day: c.day, blocks: c.blocks, pools: c.pools, swaps: c.swaps, whole: c.final === 1 })) },
    };
    this.cache = { at: now, body };
    return body;
  }
}
