// The engine: one loop that reads the chain and keeps everything the API serves. Each turn reads the head, counts
// swaps across the chain, checks the pools that trade, reads the listed pools' swaps, and lets the later stages
// (strategies, vaults, keeper) run on what changed. A stage that fails is logged and retried next turn; it never stops
// the others.
import type { PublicClient } from "viem";
import type { Config } from "./config.js";
import type { DB } from "./db.js";
import { getMeta, setMeta } from "./db.js";
import { describeRpcError } from "./chain/client.js";
import { BlockTimes } from "./chain/time.js";
import { Discovery } from "./pools/discover.js";
import { Activity } from "./pools/activity.js";
import { Census, type PoolRow } from "./pools/census.js";
import { History } from "./pools/history.js";
import { PoolViews } from "./pools/views.js";
import { Feed } from "./pools/feed.js";
import { readUsdPrices, type UsdPrice } from "./pools/prices.js";
import { centsOf } from "./pools/prices.js";
import { tokenRow } from "./pools/tokens.js";

/** A pool needs this many swaps in a day to be looked at. */
export const MIN_SWAPS_24H = 24;
const CENSUS_MS = 10 * 60_000;
/** While the engine is starting on an empty database the pools are checked far more often: every turn until the
 *  first pools are listed, then every minute and a half until a whole day of swaps has been counted. */
const CENSUS_WARM_MS = 90_000;
/** A new pool shows strategies once this many hours of its swaps are read (see MIN_HOURS in strategies/generate). */
export const WARM_HOURS = 18;
const PRICES_MS = 60_000;

export interface Stage {
  name: string;
  run(head: bigint): Promise<void>;
}

export class Engine {
  readonly times: BlockTimes;
  readonly discovery: Discovery;
  readonly activity: Activity;
  readonly census: Census;
  readonly history: History;
  readonly views: PoolViews;
  readonly feed = new Feed();
  prices = new Map<string, UsdPrice>();
  head = 0n;
  headAt = 0;
  startedAt = Date.now();
  lastCensus = 0;
  lastPrices = 0;
  errors = new Map<string, { at: number; message: string }>();
  ran = new Map<string, number>();
  stages: Stage[] = [];
  /** pools whose data changed since the strategies last looked */
  dirty = new Set<string>();
  private stopped = false;

  constructor(
    readonly db: DB,
    readonly client: PublicClient,
    readonly cfg: Config,
  ) {
    this.times = new BlockTimes(db, client);
    this.discovery = new Discovery(db, client, cfg.discoverFrom);
    this.activity = new Activity(db, client, this.times);
    this.census = new Census(db, client, cfg.minDepthCents);
    this.history = new History(db, client, this.times, cfg.historyDays);
    this.views = new PoolViews(db, () => this.prices, (p) => this.history.coverage(p));
    this.history.onSwaps = (swaps) => {
      for (const s of swaps) this.dirty.add(s.pool);
      this.feed.swaps(swaps);
    };
  }

  private async guard(name: string, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
      this.errors.delete(name);
      this.ran.set(name, Date.now());
    } catch (e) {
      const message = describeRpcError(e);
      this.errors.set(name, { at: Date.now(), message });
      console.error(`[${name}] ${message}`);
    }
  }

  listed(): PoolRow[] {
    return this.census.listed();
  }

  /** One turn of the loop. */
  async tick(): Promise<void> {
    await this.guard("head", async () => {
      this.head = await this.client.getBlockNumber();
      this.headAt = Date.now();
    });
    const head = this.head;
    if (!head) return;
    if (Date.now() - this.lastPrices > PRICES_MS) {
      await this.guard("prices", async () => {
        this.prices = await readUsdPrices(this.client);
        this.lastPrices = Date.now();
      });
    }
    // Starting on an empty database, the order of work is what a first visitor waits for: one span of the chain's
    // swaps (about three quarters of an hour of trading) is enough to see which pools are busy, so the pools are
    // checked and listed straight after it, their own history is read next (newest first), and the rest of the day's
    // count is filled in a little each turn. Nothing waits for the full day.
    const nothingListed = this.listed().length === 0;
    const counted = this.activity.hoursCounted();
    const thin = () => this.history.thin(WARM_HOURS, new Set(this.listed().map((p) => p.id)));
    await this.guard("activity", async () => {
      await this.activity.step(head, nothingListed || thin() > 0 ? 1 : counted < 24 ? 4 : 8);
    });
    const every = nothingListed ? 0 : counted < 24 ? CENSUS_WARM_MS : CENSUS_MS;
    if (this.activity.hoursCounted() > 0 && Date.now() - this.lastCensus > every) {
      await this.guard("census", async () => {
        await this.runCensus(head);
        this.lastCensus = Date.now();
      });
    }
    await this.guard("history", async () => {
      // three spans a turn (about eight hours of every pool's swaps), so the strategies stage that follows gets a
      // look at the growing history every few minutes
      await this.history.step(head, this.listed(), 3);
    });
    if (this.cfg.discover) {
      await this.guard("discovery", async () => {
        await this.discovery.step(head, 1);
      });
    }
    for (const s of this.stages) await this.guard(s.name, () => s.run(head));
    this.feed.publish({ kind: "block", data: { block: head, at: Math.floor(Date.now() / 1000) } });
  }

  /** Checks every pool that trades: the busiest first, those with a known side only. */
  async runCensus(head: bigint): Promise<void> {
    const active = this.activity.active(MIN_SWAPS_24H).slice(0, 2000);
    await this.census.check(active, this.prices, (pool) => {
      const v = this.views.view(this.census.pool(pool)!);
      if (!v) return null;
      return this.history.wash(pool, BigInt(Math.round(Number(v.depthUsd) * 100)), BigInt(Math.round(Number(v.volume24hUsd) * 100)));
    });
    this.history.track(this.listed(), head);
    setMeta(this.db, "census:at", String(Math.floor(Date.now() / 1000)));
  }

  stop(): void {
    this.stopped = true;
  }

  async run(): Promise<void> {
    while (!this.stopped) {
      const t = Date.now();
      await this.tick();
      const wait = Math.max(250, this.cfg.pollMs - (Date.now() - t));
      await new Promise((r) => setTimeout(r, wait));
    }
  }

  /** The parts' last runs and failures alone, cheap enough to read every few seconds (the track record does). */
  pulse(now = Date.now()) {
    return {
      headAgeSeconds: this.headAt ? Math.round((now - this.headAt) / 1000) : null,
      stages: Object.fromEntries([...this.ran].map(([k, v]) => [k, Math.round((now - v) / 1000)])),
      errors: Object.fromEntries([...this.errors].map(([k, v]) => [k, { secondsAgo: Math.round((now - v.at) / 1000), message: v.message }])),
    };
  }

  status() {
    const now = Date.now();
    return {
      version: this.cfg.version,
      head: Number(this.head),
      headAgeSeconds: this.headAt ? Math.round((now - this.headAt) / 1000) : null,
      uptimeSeconds: Math.round((now - this.startedAt) / 1000),
      census: { at: Number(getMeta(this.db, "census:at") || 0) || null, listed: this.listed().length },
      // how far the start-up has come: hours of the chain's swaps counted (24 is all), pools whose own history is
      // being read, how many of them still have less than a strategy needs, and the hours read so far on average
      warmup: { hoursCounted: Math.round(this.activity.hoursCounted() * 10) / 10, tracked: this.history.cursors().length, thin: this.history.thin(WARM_HOURS, new Set(this.listed().map((p) => p.id))), needHours: WARM_HOURS, hoursRead: Math.round(this.history.hoursRead(WARM_HOURS, new Set(this.listed().map((p) => p.id))) * 10) / 10 },
      discovery: this.discovery.progress(this.head),
      activityBackfill: { low: Number(getMeta(this.db, "activity:low") || 0), floor: Number(getMeta(this.db, "activity:floor") || 0) },
      prices: this.prices.size,
      feed: { listeners: this.feed.listeners },
      stages: Object.fromEntries([...this.ran].map(([k, v]) => [k, Math.round((now - v) / 1000)])),
      errors: Object.fromEntries([...this.errors].map(([k, v]) => [k, { secondsAgo: Math.round((now - v.at) / 1000), message: v.message }])),
    };
  }
}

export { centsOf, tokenRow };
