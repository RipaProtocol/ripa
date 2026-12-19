// The engine's answers, by hand (no codegen): keep in step with engine/src/api.
export interface TokenRow {
  address: string;
  symbol: string;
  name: string;
  decimals: number;
}

export interface PoolView {
  id: string;
  version: number;
  pair: string;
  quote: TokenRow;
  base: TokenRow;
  baseIs0: boolean;
  token0: TokenRow;
  token1: TokenRow;
  fee: number;
  feeText: string;
  tickSpacing: number;
  hooks: string;
  tick: number;
  price: string;
  depthUsd: string;
  volume24hUsd: string;
  fees24hUsd: string;
  swaps24h: number;
  feeYieldBps: number;
  listed: boolean;
  flags: string[];
  checkedAt: number | null;
  history: { from: number | null; to: number | null; complete: boolean };
}

export interface HourView {
  t: number;
  open: number;
  close: number;
  high: number;
  low: number;
  volumeUsd: string;
  feesUsd: string;
  swaps: number;
  liquidity: string;
}

export interface BacktestSummary {
  presetId: number;
  from: number;
  to: number;
  days: number;
  feesBps: number;
  lossBps: number;
  netBps: number;
  inRange: number;
  rebalances: number;
  netAprBps: number;
  feeAprBps: number;
}

export interface Point {
  t: number;
  price: number;
  lower: number;
  upper: number;
  fees: number;
  loss: number;
  net: number;
}

export interface Strategy {
  id: string;
  pool: string;
  presetId: number;
  kind: string;
  name: string;
  pair: string;
  base: string;
  quote: string;
  version: number;
  dataHour: number;
  range: { lower: number; upper: number; side: number; half: number; vol: number; lowerPrice: string; upperPrice: string; price: string };
  backtests: Partial<Record<"7" | "30" | "90" | "180", BacktestSummary>>;
  points?: Point[];
  score: number;
  reason: string;
  createdAt: number;
  rank: number | null;
  live: boolean;
  poolView?: PoolView | null;
  /** the longest backtest hour by hour, when asked for */
  hourly?: Point[] | null;
}

export interface Preset {
  id: number;
  kind: string;
  name: string;
  blurb: string;
  swaps: boolean;
}

export interface VaultView {
  address: string;
  version: number;
  pool: string;
  pair: string;
  preset: Preset;
  strategy: string;
  feeFunded: boolean;
  token0: TokenRow | null;
  token1: TokenRow | null;
  total0: string;
  total1: string;
  tvlUsd: string;
  feesUsd: string;
  supply: string;
  range: { lower: number; upper: number; side: number; lowerPrice: number; upperPrice: number; inRange: boolean; empty: boolean };
  rebalances: number;
  lastRebalance: number | null;
  depositsPaused: boolean;
  readiness: { reason: number; text: string; tick: number; averageTick: number };
  readAt: number;
  events?: VaultEvent[];
}

export interface VaultEvent {
  block: number;
  time: number;
  kind: string;
  account: string | null;
  shares: string | null;
  amount0: string | null;
  amount1: string | null;
  tx: string;
}

export interface Position {
  vault: VaultView;
  shares: string;
  amount0: string;
  amount1: string;
  valueUsd: string;
  holdUsd: string;
  resultUsd: string;
  feesUsd: string;
  tracked: boolean;
}

export interface RouterView {
  router: string;
  creator: string;
  token: TokenRow | { address: string } | null;
  stage: string;
  stageCode: number;
  savedWei: string;
  savedUsd: string | null;
  deposits: number;
  addedWei: string;
  addedUsd: string | null;
  lastDeposit: number | null;
  vault: VaultView | null;
}

export interface TokenView {
  configured: boolean;
  token?: string | null;
  burnPot?: string | null;
  totalSupply?: string | null;
  burned?: string;
  sentToDead?: string;
  burns?: number;
  ethSpent?: string;
  potEth?: string;
  nextBurnAt?: number | null;
  burnReady?: boolean;
  liquidity?: RouterView | null;
}

export interface Contracts {
  chainId: number;
  factory: string | null;
  routerFactory: string | null;
  token: string | null;
  burnPot: string | null;
  splitter: string | null;
  tokenRouter: string | null;
  /** where the splitter pays its payee, read from the splitter on chain */
  payee?: string | null;
  startBlock: number;
}

export interface Status {
  version: string;
  head: number;
  headAgeSeconds: number | null;
  uptimeSeconds: number;
  census: { at: number | null; listed: number };
  warmup?: { hoursCounted: number; tracked: number; thin: number; needHours: number; hoursRead?: number };
  discovery: { source: string; readTo: number | null; behind: number | null; pools: number }[];
  prices: number;
  stages: Record<string, number>;
  errors: Record<string, { secondsAgo: number; message: string }>;
  strategies: { n: number; at: number | null };
  strategyVersions: number;
  vaults: { enabled: boolean; count: number; routers: number; factory: string | null };
  keeper: { mode: string; why: string; address: string | null; balanceWei: string | null };
  token: { configured: boolean; burns?: number };
  alerts: { key: string; level: string; message: string; since: number }[];
}

export type DayState = "ok" | "warn" | "err" | "none";
export type WorkKind = "rebalance" | "compound" | "record" | "sweep" | "burn";

/** The engine's track record (GET /api/history): counted figures only, nothing filled in. */
export interface History {
  at: number;
  /** when the minute-by-minute notes began, or null before the first */
  since: number | null;
  days: number;
  uptime: {
    overall: number | null;
    parts: { key: string; uptime: number | null; days: { day: number; state: DayState; uptime: number | null; minutes: number; ok: number; slow: number; err: number; down: number }[] }[];
  };
  speed: { hours: { t: number; requests: number; p50: number | null; p95: number | null; lag: number | null; lagMax: number | null }[] };
  work: {
    since: number | null;
    totals: Record<WorkKind | "failed", number>;
    days: ({ day: number } & Record<WorkKind | "failed", number>)[];
    recent: { at: number; job: string; kind: string; target: string; outcome: string; tx: string | null }[];
  };
  coverage: { days: { day: number; blocks: number | null; pools: number | null; swaps: number | null; whole: boolean }[] };
}
