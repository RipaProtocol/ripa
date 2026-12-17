// Reads every factory's pools into a local database and prints the counts. Read-only.
//   cd engine && npx tsx scripts/discover-once.ts
import { makeClient } from "../src/chain/client.js";
import { openDb } from "../src/db.js";
import { loadConfig } from "../src/config.js";
import { Discovery } from "../src/pools/discover.js";

const cfg = loadConfig();
const db = openDb(cfg.dbPath);
const client = makeClient();
const head = await client.getBlockNumber();
const d = new Discovery(db, client, cfg.discoverFrom);
const t0 = Date.now();
while (!d.caughtUp(head)) {
  const n = await d.step(head, 2);
  console.log(`+${n}`, JSON.stringify(d.progress(head)), `${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
console.log(JSON.stringify(d.progress(head)));
