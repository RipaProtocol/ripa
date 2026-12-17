// Phase 28: Connect works on a phone. A headless Chrome posing as an iPhone (phone user agent, touch, no injected
// wallet) taps Connect, and the page must head to the MetaMask app's own browser on this exact page. Watched through
// the network, never by patching window.location. Skipped when there is no Chrome on the machine.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { launch, hasChrome, evaluate, PHONE_UA } from "./cdp.mjs";
import { startStub } from "./stub-engine.mjs";

const WEB = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = "http://127.0.0.1:3973";
let stub, site, chrome;

before(async () => {
  if (!hasChrome()) return;
  stub = startStub(8973);
  site = spawn("npx", ["next", "start", "-H", "127.0.0.1", "-p", "3973"], { cwd: WEB, env: { ...process.env, ENGINE_URL: "http://127.0.0.1:8973", NEXT_TELEMETRY_DISABLED: "1" }, stdio: "ignore" });
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(SITE + "/own-risk")).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  chrome = await launch();
});

after(async () => {
  await chrome?.close();
  site?.kill();
  stub?.close();
});

test("a phone without a wallet is sent to the MetaMask app on the same page", { skip: !hasChrome() }, async () => {
  const page = await chrome.page();
  await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await page.send("Emulation.setUserAgentOverride", { userAgent: PHONE_UA });
  await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await page.send("Emulation.setEmitTouchEventsForMouse", { enabled: true, configuration: "mobile" });
  await page.send("Network.enable");
  const seen = [];
  chrome.on((m) => {
    if (m.sessionId === page.sessionId && m.method === "Network.requestWillBeSent") seen.push(m.params.request.url);
  });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: "try{delete window.ethereum}catch(e){}" });
  await page.send("Page.navigate", { url: SITE + "/portfolio?x=1#top" });
  for (let i = 0; i < 60; i++) {
    const ok = await evaluate(page, "!!document.querySelector('.idle .btn.pri')").catch(() => false);
    if (ok) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  await evaluate(page, "document.querySelector('.idle .btn.pri').click(), true");
  for (let i = 0; i < 40 && !seen.some((u) => u.startsWith("https://metamask.app.link/")); i++) await new Promise((r) => setTimeout(r, 250));
  const hit = seen.find((u) => u.startsWith("https://metamask.app.link/"));
  assert.ok(hit, `no deep link among ${seen.length} requests`);
  // the page's path and query go along (an anchor never travels over the network, so it is not in the request)
  assert.equal(hit, "https://metamask.app.link/dapp/127.0.0.1:3973/portfolio?x=1");
  await page.close();
});

test("a computer without a wallet gets MetaMask's download page, never a dead button", { skip: !hasChrome() }, async () => {
  const page = await chrome.page();
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: "try{delete window.ethereum}catch(e){};window.__opened=[];window.open=function(u){window.__opened.push(u);return null};" });
  await page.send("Page.navigate", { url: SITE + "/portfolio" });
  for (let i = 0; i < 60; i++) {
    if (await evaluate(page, "!!document.querySelector('.idle .btn.pri') && document.readyState === 'complete'").catch(() => false)) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  // React has to be listening before a click counts
  await new Promise((r) => setTimeout(r, 1500));
  await evaluate(page, "document.querySelector('.idle .btn.pri').click(), true");
  await new Promise((r) => setTimeout(r, 400));
  const opened = await evaluate(page, "JSON.stringify(window.__opened)");
  assert.match(opened, /metamask\.io\/download/);
  await page.close();
});
