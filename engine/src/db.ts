// SQLite store. Exact amounts are TEXT (read back as BigInt): wei does not fit a JS number or a 64-bit column.
import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type DB = Database.Database;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS tokens (
  address TEXT PRIMARY KEY, symbol TEXT NOT NULL, name TEXT NOT NULL, decimals INTEGER NOT NULL,
  lookalike TEXT, read_at INTEGER NOT NULL
);

-- every Uniswap pool on the chain: v2 pairs, v3 pools, v4 pools (id = the v4 pool id)
CREATE TABLE IF NOT EXISTS pools (
  id TEXT PRIMARY KEY, version INTEGER NOT NULL, token0 TEXT NOT NULL, token1 TEXT NOT NULL,
  fee INTEGER NOT NULL, tick_spacing INTEGER NOT NULL, hooks TEXT NOT NULL DEFAULT '0x0000000000000000000000000000000000000000',
  created_block INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pools_t0 ON pools(token0);
CREATE INDEX IF NOT EXISTS pools_t1 ON pools(token1);

-- the latest reading of a pool, and what the filter thinks of it
CREATE TABLE IF NOT EXISTS pool_state (
  id TEXT PRIMARY KEY, sqrt_price TEXT NOT NULL, tick INTEGER NOT NULL, liquidity TEXT NOT NULL,
  depth_cents TEXT NOT NULL, block INTEGER NOT NULL, at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS pool_checks (
  id TEXT PRIMARY KEY, listed INTEGER NOT NULL, flags TEXT NOT NULL, checked_at INTEGER NOT NULL
);

-- which block ranges of a pool's swaps have been read (newest first for history, then forward)
CREATE TABLE IF NOT EXISTS swap_cursor (
  pool TEXT PRIMARY KEY, low INTEGER NOT NULL, high INTEGER NOT NULL, floor INTEGER NOT NULL
);

-- swaps grouped by hour: volume and fees in raw units of each token, the price path, the liquidity in range
CREATE TABLE IF NOT EXISTS pool_hours (
  pool TEXT NOT NULL, hour INTEGER NOT NULL,
  open_key INTEGER NOT NULL, open_tick INTEGER NOT NULL, close_key INTEGER NOT NULL, close_tick INTEGER NOT NULL,
  close_sqrt TEXT NOT NULL, high_tick INTEGER NOT NULL, low_tick INTEGER NOT NULL,
  vol0 TEXT NOT NULL, vol1 TEXT NOT NULL, fee0 TEXT NOT NULL, fee1 TEXT NOT NULL,
  liq_sum TEXT NOT NULL, swaps INTEGER NOT NULL,
  PRIMARY KEY (pool, hour)
);

-- the last 26 hours of swaps, kept for the wash-volume check
CREATE TABLE IF NOT EXISTS recent_swaps (
  pool TEXT NOT NULL, block INTEGER NOT NULL, log_index INTEGER NOT NULL, time INTEGER NOT NULL,
  recipient TEXT NOT NULL, tx TEXT NOT NULL, zero_for_one INTEGER NOT NULL, amount_in TEXT NOT NULL,
  PRIMARY KEY (pool, block, log_index)
);

-- swaps per pool per hour across the whole chain: which pools trade at all
CREATE TABLE IF NOT EXISTS activity (
  pool TEXT NOT NULL, version INTEGER NOT NULL, hour INTEGER NOT NULL, swaps INTEGER NOT NULL,
  PRIMARY KEY (pool, hour)
);

CREATE TABLE IF NOT EXISTS block_times (block INTEGER PRIMARY KEY, time INTEGER NOT NULL);

-- strategies: one per pool and preset; every version is kept forever
CREATE TABLE IF NOT EXISTS strategies (
  id TEXT PRIMARY KEY, pool TEXT NOT NULL, preset INTEGER NOT NULL, version INTEGER NOT NULL,
  score REAL NOT NULL, rank INTEGER, live INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS strategy_versions (
  id TEXT NOT NULL, version INTEGER NOT NULL, created_at INTEGER NOT NULL, data_hash TEXT NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (id, version)
);
CREATE TRIGGER IF NOT EXISTS strategy_versions_keep BEFORE DELETE ON strategy_versions
BEGIN SELECT RAISE(ABORT, 'strategy records are kept forever'); END;
CREATE TRIGGER IF NOT EXISTS strategy_versions_fixed BEFORE UPDATE ON strategy_versions
BEGIN SELECT RAISE(ABORT, 'strategy records are kept forever'); END;

-- vaults read from the factory, and what happened in them
CREATE TABLE IF NOT EXISTS vaults (
  address TEXT PRIMARY KEY, pool TEXT NOT NULL, preset INTEGER NOT NULL, version INTEGER NOT NULL,
  token0 TEXT NOT NULL, token1 TEXT NOT NULL, created_block INTEGER NOT NULL, fee_funded INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS vault_events (
  vault TEXT NOT NULL, block INTEGER NOT NULL, log_index INTEGER NOT NULL, time INTEGER NOT NULL, kind TEXT NOT NULL,
  account TEXT, shares TEXT, amount0 TEXT, amount1 TEXT, extra TEXT, tx TEXT NOT NULL,
  PRIMARY KEY (vault, block, log_index)
);
CREATE INDEX IF NOT EXISTS vault_events_account ON vault_events(account);

CREATE TABLE IF NOT EXISTS fee_routers (
  router TEXT PRIMARY KEY, token TEXT NOT NULL, vault TEXT, creator TEXT NOT NULL, created_block INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS keeper_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, job TEXT NOT NULL, target TEXT NOT NULL,
  outcome TEXT NOT NULL, detail TEXT NOT NULL, tx TEXT
);

-- the track record the status page draws (track.ts): one row per part and hour with how many of its minutes the
-- part was running on time, slow or failing; the API's response time and the head's age per hour; the chain covered
-- per day. Kept for about a month.
CREATE TABLE IF NOT EXISTS track_parts (
  hour INTEGER NOT NULL, part TEXT NOT NULL, ok INTEGER NOT NULL, slow INTEGER NOT NULL, err INTEGER NOT NULL,
  PRIMARY KEY (hour, part)
);
CREATE TABLE IF NOT EXISTS track_speed (
  hour INTEGER PRIMARY KEY, requests INTEGER NOT NULL, p50_ms REAL, p95_ms REAL,
  lag_n INTEGER NOT NULL, lag_sum INTEGER NOT NULL, lag_max INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS track_days (
  day INTEGER PRIMARY KEY, blocks INTEGER, pools INTEGER, swaps INTEGER, final INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS token_events (
  block INTEGER NOT NULL, log_index INTEGER NOT NULL, time INTEGER NOT NULL, kind TEXT NOT NULL,
  eth TEXT, tokens TEXT, tx TEXT NOT NULL, PRIMARY KEY (block, log_index)
);
`;

export function openDb(path: string): DB {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.exec(SCHEMA);
  return db;
}

export function getMeta(db: DB, key: string): string | null {
  const r = db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
  return r?.value ?? null;
}

export function setMeta(db: DB, key: string, value: string): void {
  db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}
