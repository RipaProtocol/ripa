// Everything the engine runs, put together once: the pool reader, strategies, vaults, keeper, token, alerts and the
// API. main.ts starts it on the configured node; the rehearsal starts the same thing on a local fork.
import type { PublicClient } from "viem";
import type { Config } from "./config.js";
import type { DB } from "./db.js";
import { rpcUrls } from "./chain/client.js";
import { Engine } from "./engine.js";
import { poolRoutes, serve, type Route } from "./api/server.js";
import { strategyRoutes } from "./api/strategies.js";
import { vaultRoutes } from "./api/vaults.js";
import { Strategies } from "./strategies/generate.js";
import { strategyStage } from "./strategies/stage.js";
import { VaultBook } from "./vaults/book.js";
import { Keeper } from "./keeper/jobs.js";
import { makeSigner, sendingMode } from "./keeper/signer.js";
import { Alerts, computeAlerts } from "./keeper/alerts.js";
import { readToken, type TokenState } from "./token/reader.js";
import { Track } from "./track.js";
import { RipaSplitterAbi } from "ripa-sdk";

/** The engine's first turn after a start takes about twenty seconds; notes begin once it is well over. */
const FIRST_NOTE_MS = 45_000;

export function buildApp(db: DB, client: PublicClient, cfg: Config, urls = rpcUrls()) {
  const engine = new Engine(db, client, cfg);
  const strategies = new Strategies(db);
  const book = new VaultBook(db, client, engine.times, cfg.contracts.factory, cfg.contracts.routerFactory, cfg.startBlock);
  const signer = makeSigner(cfg, client, urls);
  const mode = sendingMode(cfg, urls);
  const from = (signer?.address ?? "0x000000000000000000000000000000000000dEaD") as `0x${string}`;
  const keeper = new Keeper(db, client, book, signer, from, { splitter: cfg.contracts.splitter, burnPot: cfg.contracts.burnPot, router: cfg.contracts.tokenRouter }, cfg.trackDays);
  const track = new Track(db, cfg.trackDays);
  // where the splitter pays its payee: read from the splitter itself, so the address shown is the one on chain
  let payee: string | null = null;
  const alerts = new Alerts(cfg.alertWebhook);
  let token: TokenState | null = null;
  let keeperBalance: bigint | null = null;
  const dueSince = new Map<string, number>();

  engine.stages.push(strategyStage(engine, strategies));
  engine.stages.push({
    name: "vaults",
    async run(head) {
      if (!book.enabled) return;
      await book.scan(head);
      await book.read();
      engine.feed.publish({ kind: "vault", data: { count: book.vaults.size, at: Math.floor(Date.now() / 1000) } });
    },
  });
  engine.stages.push({
    name: "token",
    async run() {
      if (!cfg.contracts.burnPot && !cfg.contracts.token) return;
      token = await readToken(client, cfg.contracts);
      if (cfg.contracts.splitter && !payee) {
        const p = String(await client.readContract({ address: cfg.contracts.splitter as `0x${string}`, abi: RipaSplitterAbi, functionName: "payee" })).toLowerCase();
        if (/^0x[0-9a-f]{40}$/.test(p) && !/^0x0+$/.test(p)) payee = p;
      }
    },
  });
  engine.stages.push({
    name: "keeper",
    async run() {
      if (!book.enabled && !cfg.contracts.burnPot) return;
      const results = await keeper.tick();
      if (results.some((r) => r.outcome === "sent")) engine.feed.publish({ kind: "keeper", data: results.filter((r) => r.outcome === "sent") });
      if (signer) keeperBalance = await client.getBalance({ address: signer.address });
    },
  });
  engine.stages.push({
    name: "alerts",
    async run() {
      const now = Math.floor(Date.now() / 1000);
      for (const v of book.vaults.values()) {
        if (v.reason === 0) dueSince.set(v.address, dueSince.get(v.address) ?? now);
        else dueSince.delete(v.address);
      }
      const runs = db.prepare("SELECT job, target, outcome, detail FROM keeper_runs ORDER BY id DESC LIMIT 300").all() as { job: string; target: string; outcome: string; detail: string }[];
      const streak = new Map<string, { job: string; target: string; count: number; detail: string; done: boolean }>();
      for (const r of runs) {
        const k = `${r.job}:${r.target}`;
        const s = streak.get(k) ?? { job: r.job, target: r.target, count: 0, detail: r.detail, done: false };
        if (!s.done) {
          if (r.outcome === "failed") s.count++;
          else s.done = true;
        }
        streak.set(k, s);
      }
      const st = engine.status();
      await alerts.update(
        computeAlerts({
          now,
          headAgeSeconds: st.headAgeSeconds,
          keeperMode: mode.mode,
          keeperBalanceWei: keeperBalance,
          failing: [...streak.values()],
          overdue: [...dueSince].map(([vault, since]) => ({ vault, seconds: now - since })),
          stageErrors: Object.entries(st.errors).map(([stage, e]) => ({ stage, message: e.message, seconds: e.secondsAgo })),
        }),
        now,
      );
    },
  });

  const keeperStatus = () => ({
    mode: mode.mode,
    why: mode.why,
    address: signer?.address ?? null,
    balanceWei: keeperBalance?.toString() ?? null,
    lastRun: Math.round((Date.now() - (engine.ran.get("keeper") ?? 0)) / 1000),
    recent: keeper.recent(40),
  });

  const routes: Route[] = [
    ...poolRoutes(engine),
    ...strategyRoutes(engine, strategies),
    ...vaultRoutes(engine, book, () => token, keeperStatus),
    {
      method: "GET",
      path: /^\/api\/contracts$/,
      handler: () => ({ chainId: 4663, factory: cfg.contracts.factory, routerFactory: cfg.contracts.routerFactory, token: cfg.contracts.token, burnPot: cfg.contracts.burnPot, splitter: cfg.contracts.splitter, tokenRouter: cfg.contracts.tokenRouter, payee, startBlock: Number(cfg.startBlock) }),
    },
    { method: "GET", path: /^\/api\/history$/, handler: () => track.view() },
    {
      method: "GET",
      path: /^\/api\/status$/,
      handler: () => ({
        ...engine.status(),
        strategies: (db.prepare("SELECT COUNT(*) AS n, MAX(updated_at) AS at FROM strategies WHERE live = 1").get() as { n: number; at: number | null }),
        strategyVersions: (db.prepare("SELECT COUNT(*) AS n FROM strategy_versions").get() as { n: number }).n,
        vaults: { enabled: book.enabled, count: book.vaults.size, routers: book.routers.size, factory: cfg.contracts.factory },
        keeper: { mode: mode.mode, why: mode.why, address: signer?.address ?? null, balanceWei: keeperBalance?.toString() ?? null },
        token: token ? { configured: token.configured, burns: token.burns } : { configured: false },
        alerts: [...alerts.active.values()],
      }),
    },
  ];
  /** Notes the minute and, every ten minutes, the chain covered. Never throws: the record is not worth a crash. */
  const note = () => {
    try {
      // not in the first seconds after a start: the parts have not had their first turn yet, and a note taken then
      // would call a healthy engine late. The minute is noted a little later, or not at all if it ends first.
      if (Date.now() - engine.startedAt < FIRST_NOTE_MS) return;
      track.sample(engine.pulse());
      track.coverage(engine);
    } catch (e) {
      console.error(`[track] ${(e as Error).message}`);
    }
  };
  return {
    engine,
    strategies,
    book,
    keeper,
    alerts,
    track,
    routes,
    serve: (port: number, host: string) => {
      setInterval(note, 10_000).unref();
      return serve(engine, routes, port, host, (ms) => track.request(ms));
    },
  };
}
