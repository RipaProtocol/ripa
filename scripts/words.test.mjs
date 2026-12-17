// Every file in the repository is checked for copy rules: no long dashes, no wrong chain names, and an optional
// owner-only word list kept in config/words.local.json (never committed). Runs with `node --test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

// tracked and new files, never ignored ones (local settings, builds, dependencies)
function files() {
  const out = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: ROOT }).toString();
  return out
    .split("\n")
    .filter(Boolean)
    .filter((f) => !f.startsWith("contracts/lib/") && !f.startsWith("designs/"))
    .filter((f) => /\.(ts|tsx|mjs|js|cjs|json|md|sol|sh|css|html|txt|toml|yml|yaml|example)$/.test(f) || f === "Dockerfile" || f.endsWith("/Dockerfile"))
    .filter((f) => !f.endsWith("package-lock.json"))
    .filter((f) => {
      try {
        return statSync(join(ROOT, f)).size < 2_000_000;
      } catch {
        return false;
      }
    });
}

// owner-only list: words that must never appear, and patterns that must never be written down. Absent on other
// machines, where those two checks are skipped.
const LOCAL = join(ROOT, "config", "words.local.json");
const OWN = existsSync(LOCAL) ? JSON.parse(readFileSync(LOCAL, "utf8")) : { names: [], split: null };
const NAMES = OWN.names ?? [];
const SELF = "scripts/words.test.mjs";

test("no word from the owner's list appears anywhere", { skip: NAMES.length === 0 }, () => {
  const hits = [];
  for (const f of files()) {
    if (f === SELF) continue;
    const text = readFileSync(join(ROOT, f), "utf8");
    for (const n of NAMES) {
      // whole words and inside identifiers, but only whole words for short names that live inside common words
      const re = n.length <= 6 ? new RegExp(`\\b${n}(s|ed|ing)?\\b`, "gi") : new RegExp(n, "gi");
      const m = text.match(re);
      if (m) hits.push(`${f}: ${m[0]}`);
    }
  }
  assert.deepEqual(hits, []);
});

test("Base is never named as a chain, and never appears as a word in copy", () => {
  const hits = [];
  for (const f of files()) {
    if (f === SELF || f.endsWith(".sol")) continue;
    const text = readFileSync(join(ROOT, f), "utf8");
    // the chain name: "Base" capitalised as a word, or "base chain", "on base", "base mainnet", "base network"
    const re = /\bBase\b|\b(on|to|from) base\b|\bbase (chain|mainnet|network|sepolia)\b/g;
    for (const m of text.matchAll(re)) {
      const line = text.slice(text.lastIndexOf("\n", m.index) + 1, text.indexOf("\n", m.index));
      hits.push(`${f}: ${line.trim().slice(0, 100)}`);
    }
  }
  assert.deepEqual(hits, []);
});

test("no long dashes in any file", () => {
  const hits = [];
  for (const f of files()) {
    if (f === SELF) continue;
    const text = readFileSync(join(ROOT, f), "utf8");
    if (text.includes("—")) hits.push(f);
  }
  assert.deepEqual(hits, []);
});

test("no owner-only pattern is written down in public text", { skip: !OWN.split }, () => {
  const hits = [];
  for (const f of files()) {
    if (f === SELF || f.startsWith("contracts/test/")) continue;
    if (!/\.(md|tsx|ts|mjs|json|sh)$/.test(f)) continue;
    const text = readFileSync(join(ROOT, f), "utf8");
    if (new RegExp(OWN.split, "i").test(text)) hits.push(f);
  }
  assert.deepEqual(hits, []);
});
