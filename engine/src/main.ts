// Starts the engine and its API on the configured node.
import { loadConfig } from "./config.js";
import { openDb } from "./db.js";
import { makeClient, rpcUrls } from "./chain/client.js";
import { buildApp } from "./app.js";

const cfg = loadConfig();
const db = openDb(cfg.dbPath);
const client = makeClient();
const app = buildApp(db, client, cfg);
app.serve(cfg.port, cfg.host);
console.log(`ripa engine ${cfg.version} on ${cfg.host}:${cfg.port}, ${rpcUrls().length} node(s)`);
app.engine.run();
const stop = () => {
  app.engine.stop();
  db.close();
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
