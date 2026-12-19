// Engine settings, all from the environment. Contract addresses come one by one (RIPA_FACTORY, ...) or from an address
// file written by the deploy script (RIPA_ADDRESSES_FILE=contracts/broadcast/local.env).
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ENGINE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");

export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]!] = m[2]!.replace(/^["']|["']$/g, "");
  }
  return out;
}

const isAddr = (s: string | undefined): s is string => !!s && /^0x[0-9a-fA-F]{40}$/.test(s);

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const file = env.RIPA_ADDRESSES_FILE && existsSync(env.RIPA_ADDRESSES_FILE) ? parseEnvFile(readFileSync(env.RIPA_ADDRESSES_FILE, "utf8")) : {};
  const pick = (k: string) => {
    const v = env[k] || file[k];
    return isAddr(v) ? v.toLowerCase() : null;
  };
  return {
    contracts: {
      factory: pick("RIPA_FACTORY"),
      routerFactory: pick("RIPA_ROUTER_FACTORY"),
      token: pick("RIPA_TOKEN"),
      splitter: pick("RIPA_SPLITTER"),
      burnPot: pick("RIPA_BURN_POT"),
      tokenRouter: pick("RIPA_TOKEN_ROUTER"),
      launchFactory: pick("RIPA_LAUNCH_FACTORY"),
    },
    startBlock: BigInt(env.RIPA_START_BLOCK || file.RIPA_START_BLOCK || "0"),
    dbPath: env.RIPA_DB_PATH || join(ENGINE_DIR, "data", "ripa.sqlite"),
    port: Number(env.PORT || 8790),
    host: env.RIPA_HOST || "0.0.0.0",
    pollMs: Math.max(1000, Number(env.RIPA_POLL_MS || 4000)),
    // how far back swaps are read for every listed pool; backtests cover what is read
    historyDays: Math.max(1, Number(env.RIPA_HISTORY_DAYS || 30)),
    // how long the status page's track record is kept: hourly samples, the keeper's log, the chain covered per day
    trackDays: Math.max(1, Number(env.RIPA_TRACK_DAYS || 30)),
    // pool discovery reads factory events from this block (0 = each factory's first pool)
    discoverFrom: BigInt(env.RIPA_DISCOVER_FROM || "0"),
    discover: env.RIPA_DISCOVER !== "0",
    // a pool needs this much within 2% of its price (in cents, $10,000 by default) to be listed
    minDepthCents: BigInt(env.RIPA_MIN_DEPTH_CENTS || "1000000"),
    keeperKey: env.RIPA_KEEPER_KEY || "",
    keeperAccount: env.RIPA_KEEPER_ACCOUNT || "",
    keeperSend: env.RIPA_KEEPER_SEND === "1",
    alertWebhook: env.RIPA_ALERT_WEBHOOK || "",
    version: env.RIPA_VERSION || "dev",
  };
}

export type Config = ReturnType<typeof loadConfig>;
