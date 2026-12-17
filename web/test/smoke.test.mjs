// The site against a stand-in engine: every page answers, the chrome is there on every page, and no page carries a
// long dash, a forbidden word, a sample label or the token's split. Builds the site first if there is no build.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { startStub } from "./stub-engine.mjs";

const WEB = join(dirname(fileURLToPath(import.meta.url)), "..");
const STUB = 8971;
const STUB2 = 8972;
const SITE = "http://127.0.0.1:3971";
const SITE2 = "http://127.0.0.1:3972";
const STUB3 = 8976;
const SITE3 = "http://127.0.0.1:3976";
let stub, stub2, stub3, site, site2, site3;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function up(url) {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(url);
      if (r.status < 500) return;
    } catch {}
    await sleep(500);
  }
  throw new Error(`${url} did not start`);
}
function start(port, engine) {
  return spawn("npx", ["next", "start", "-H", "127.0.0.1", "-p", String(port)], { cwd: WEB, env: { ...process.env, ENGINE_URL: engine, NEXT_TELEMETRY_DISABLED: "1" }, stdio: "ignore" });
}

before(async () => {
  if (!existsSync(join(WEB, ".next", "BUILD_ID"))) execFileSync("nice", ["-n", "10", "npx", "next", "build"], { cwd: WEB, env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", BUILD_CPUS: "2" }, stdio: "ignore" });
  stub = startStub(STUB);
  stub2 = startStub(STUB2, { withVaults: true });
  site = start(3971, `http://127.0.0.1:${STUB}`);
  site2 = start(3972, `http://127.0.0.1:${STUB2}`);
  // an engine that has only just started on a new database
  stub3 = startStub(STUB3, { start: "empty" });
  site3 = start(3976, `http://127.0.0.1:${STUB3}`);
  await up(SITE + "/own-risk");
  await up(SITE2 + "/own-risk");
  await up(SITE3 + "/own-risk");
});

after(() => {
  site?.kill();
  site2?.kill();
  site3?.kill();
  stub?.close();
  stub2?.close();
  stub3?.close();
});

const text = (html) => html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

async function pages(base) {
  const fx = (await import("./fixtures/engine.json", { with: { type: "json" } })).default;
  const s0 = fx.strategies.strategies[0];
  return ["/", "/strategies", `/strategies/${s0.pool}/${s0.presetId}`, `/deposit/${s0.pool}/${s0.presetId}`, "/pools", `/pools/${fx.pool.id}`, "/practice", "/portfolio", "/fee-funded", "/token", "/status", "/docs/overview", "/docs/strategies", "/docs/vaults", "/docs/fee-funded", "/docs/token", "/docs/sdk", "/docs/mcp", "/docs/api", "/docs/safety", "/own-risk"].map((p) => base + p);
}

test("every page answers, with the header and footer chrome", async () => {
  for (const base of [SITE, SITE2]) {
    for (const url of await pages(base)) {
      const r = await fetch(url);
      assert.equal(r.status, 200, url);
      const html = await r.text();
      assert.match(html, /id="logo"/, `${url}: logo`);
      assert.match(html, /aria-label="GitHub"/, `${url}: GitHub`);
      assert.match(html, /aria-label="X"/, `${url}: X`);
      assert.match(html, />Buy \$RIPA</, `${url}: buy`);
      assert.match(html, /id="theme"/, `${url}: theme switch`);
      assert.match(html, /href="\/own-risk"/, `${url}: own risk link`);
    }
  }
});

test("no long dash, forbidden word, sample label or split on any page", async () => {
  // built from parts, so the repository's own word check does not trip on this file
  const banned = new RegExp([String.fromCharCode(0x2014), "\\bsample\\b", "\\bdemo\\b", "placeholder", "lorem", "\\bBa" + "se\\b", "8" + "0\\s*/\\s*10", "eigh" + "ty percent"].join("|"), "i");
  const names = ["an" + "num", "par" + "ity", "sig" + "il", "sco" + "ops", "sol" + "ana", "hyper" + "liquid"];
  for (const base of [SITE, SITE2]) {
    for (const url of await pages(base)) {
      const t = text(await (await fetch(url)).text());
      const m = t.match(banned);
      assert.equal(m, null, `${url}: "${m?.[0]}"`);
      for (const n of names) assert.ok(!t.toLowerCase().includes(n), `${url}: ${n}`);
    }
  }
});

test("hostile and unknown paths are 404s", async () => {
  for (const p of ["/strategies/notapool/1", "/pools/0x12", "/docs/../../etc/passwd", "/fee-funded/abc", "/nope"]) {
    const r = await fetch(SITE + p);
    assert.equal(r.status, 404, p);
  }
  const r = await fetch(SITE + "/api/engine/..%2F..%2Fetc");
  assert.ok(r.status >= 400, "the engine proxy refuses odd paths");
});

test("the homepage shows live numbers and the hero photograph only", async () => {
  const html = await (await fetch(SITE + "/")).text();
  assert.match(html, /hero-night\.jpg/);
  assert.ok(!/hero-band|band-meta|UPPER BANK/.test(html), "no range band or bank labels on the hero");
  assert.match(text(html), /Traded today/);
  const html2 = await (await fetch(SITE2 + "/")).text();
  assert.match(text(html2), /In vaults/);
  assert.match(text(html2), /Burned so far/);
});

test("before the contracts are live, deposits say so and point to practice", async () => {
  const fx = (await import("./fixtures/engine.json", { with: { type: "json" } })).default;
  const s0 = fx.strategies.strategies[0];
  const t = text(await (await fetch(`${SITE}/strategies/${s0.pool}/${s0.presetId}`)).text());
  assert.match(t, /Deposits open once/);
  const t2 = text(await (await fetch(`${SITE2}/strategies/${s0.pool}/${s0.presetId}`)).text());
  assert.match(t2, /Connect a wallet|Deposit/);
  assert.match(text(await (await fetch(`${SITE}/token`)).text()), /Not launched yet/);
});

test("the page is small enough for a phone", async () => {
  const html = await (await fetch(SITE + "/")).text();
  assert.ok(html.length < 400_000, `homepage is ${html.length} bytes`);
});

test("the logo is the mark alone, in the header and the footer, with its icons", async () => {
  const html = await (await fetch(SITE + "/strategies")).text();
  // the header's home link holds the mark and no word beside it
  const brand = html.match(/<a class="brand"[^>]*>([\s\S]*?)<\/a>/g) ?? [];
  assert.equal(brand.length, 2, "one in the header, one in the footer");
  for (const b of brand) {
    assert.match(b, /aria-label="Ripa"/);
    assert.match(b, /<svg[^>]*class="mark"[^>]*viewBox="36 26 558 348"/);
    assert.equal(text(b).trim(), "", "no word beside the mark");
  }
  assert.match(html, /<svg id="logo"/);
  assert.match(html, /rel="icon" href="\/brand\/ripa-light\.svg"[^>]*media="\(prefers-color-scheme: light\)"/);
  assert.match(html, /rel="icon" href="\/brand\/ripa-dark-32\.png"[^>]*media="\(prefers-color-scheme: dark\)"/);
  assert.match(html, /rel="apple-touch-icon" href="\/brand\/apple-touch-icon\.png"/);
  assert.match(html, /property="og:image" content="[^"]*\/brand\/og\.png"/);
  for (const f of ["ripa-dark.svg", "ripa-light.svg", "ripa-dark-32.png", "ripa-light-32.png", "apple-touch-icon.png", "og.png"]) assert.equal((await fetch(`${SITE}/brand/${f}`)).status, 200, f);
  assert.equal((await fetch(SITE + "/icon.svg")).status, 404, "the old icon is gone");
});

test("the header scrolls away with the page, and nothing waits on an animation to be seen", async () => {
  const html = await (await fetch(SITE + "/")).text();
  const sheets = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]);
  let css = "";
  for (const h of sheets) css += await (await fetch(SITE + h)).text();
  const top = css.match(/\.top\{[^}]*\}/)?.[0] ?? "";
  assert.match(top, /position:absolute/, "the header is not fixed");
  assert.ok(!/\.top[^{]*\{[^}]*position:(fixed|sticky)/.test(css), "no rule pins the header");
  // the first page a visitor loads is not held at nothing by a fade, and the hero's words are not held back either
  assert.ok(!/class="page-fade"/.test(html), "no fade on the first page");
  const hero = html.slice(html.indexOf('id="hero"'), html.indexOf('id="how"'));
  assert.ok(!/class="[^"]*\brv\b/.test(hero), "the hero is shown as it is");
  assert.match(hero, /hero-night\.jpg/);
  assert.match(hero, /hero-day\.jpg/);
  // the hero's layers stack upwards: nothing in it sits behind the page
  assert.ok(!/\.hero-media\{[^}]*z-index:-/.test(css), "the photograph is not behind the page");
});

test("the lists carry real numbers: ranks, price lines, range bars and windows", async () => {
  const fx = (await import("./fixtures/engine.json", { with: { type: "json" } })).default;
  const html = await (await fetch(SITE + "/strategies")).text();
  const t = text(html);
  assert.match(t, /Ranked 1 of all live strategies/);
  assert.match(html, /class="tbl rank"/);
  assert.match(html, /class="spark/);
  assert.match(html, /class="rangebar/);
  assert.match(html, /aria-sort="ascending"/);
  assert.match(t, new RegExp(fx.strategies.strategies[0].pair.split("/")[0]));
  const pools = await (await fetch(SITE + "/pools")).text();
  assert.match(pools, /class="tbl rank pools"/);
  assert.match(pools, /aria-sort="descending"/);
  assert.match(text(pools), /What a pool passes/);
  const home = await (await fetch(SITE + "/")).text();
  assert.match(home, /class="story"/, "how it works is drawn on a real pool's replay");
  assert.match(text(home), /replayed on this pool/);
  assert.match(home, /class="depth"/, "fee-funded liquidity is drawn on a real pool's hours");
  assert.ok(!/class="steps"|ff-flow/.test(home), "the old line drawings are gone");
});

test("practice mode and the portfolio are useful without a wallet", async () => {
  const practice = text(await (await fetch(SITE + "/practice")).text());
  assert.match(practice, /Set it up/);
  assert.match(practice, /Practice balance/);
  assert.match(practice, /No wallet needed/);
  const portfolio = text(await (await fetch(SITE + "/portfolio")).text());
  assert.match(portfolio, /Connect a wallet to see your positions/);
  assert.match(portfolio, /Practice runs/);
  assert.match(portfolio, /Ranked highest now/);
});

test("on a new database no page is empty: each says how far the engine has come, then fills in", async () => {
  // before any pool is listed
  for (const p of ["/", "/strategies", "/pools", "/practice", "/portfolio", "/fee-funded", "/token", "/status"]) {
    const r = await fetch(SITE3 + p);
    assert.equal(r.status, 200, p);
    const t = text(await r.text());
    assert.ok(!/could not be shown|on their way|on its way/.test(t), `${p}: no broken or waiting box`);
  }
  for (const p of ["/strategies", "/pools", "/practice"]) {
    const t = text(await (await fetch(SITE3 + p)).text());
    assert.match(t, /Reading Robinhood Chain/, p);
    assert.match(t, /The pools that trade are being counted/, p);
    assert.match(t, /Swaps counted 0\.8 of 24 hours/, p);
  }
  // pools listed, their strategies still being built: the pools are there, practice already runs on them
  stub3.mode = "pools";
  const fx = (await import("./fixtures/engine.json", { with: { type: "json" } })).default;
  const pools = text(await (await fetch(SITE3 + "/pools")).text());
  assert.match(pools, new RegExp(`${fx.pools.pools.length} pools ?, every one checked`));
  const strategies = text(await (await fetch(SITE3 + "/strategies")).text());
  assert.match(strategies, new RegExp(`${fx.pools.pools.length} pools are listed\\. Their strategies are being built`));
  assert.match(strategies, /Listed so far, deepest first/);
  const practice = text(await (await fetch(SITE3 + "/practice")).text());
  assert.match(practice, /Set it up/);
  assert.equal((await fetch(SITE3 + "/")).status, 200);
});
