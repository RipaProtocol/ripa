// Writes contracts/test/vectors/rules.json: inputs and the SDK's answers for the strategy rules, which
// contracts/test/RulesVectors.t.sol checks RipaRules.sol against. Run after a build: node scripts/rules-vectors.mjs
import { writeFileSync } from "node:fs";
import { PRESETS, halfWidth, placeRange, outOfPlace, volatility } from "../dist/index.js";

let seed = 20261217;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const int = (a, b) => Math.floor(a + rnd() * (b - a + 1));
const spacings = [1, 10, 60, 200];
const cases = [];
for (let i = 0; i < 300; i++) {
  const p = PRESETS[i % PRESETS.length];
  const spacing = spacings[int(0, 3)];
  const vol = int(0, 3000);
  const center = int(-400000, 400000);
  const spot = center + int(-150, 150);
  const more0 = rnd() < 0.5;
  const half = halfWidth(p, vol, spacing);
  const r = placeRange(p, center, spot, spacing, half, more0);
  const tick = center + int(-3 * half, 3 * half);
  cases.push({ preset: p.id, spacing, vol, center, spot, more0, half, lower: r.lower, upper: r.upper, side: r.side, tick, out: outOfPlace(p, tick, r.lower, r.upper, r.side) });
}
// volatility from cumulative ticks, 13 readings an hour apart
const vols = [];
for (let i = 0; i < 40; i++) {
  const step = [300, 1800, 3600][i % 3];
  let cum = BigInt(int(-1e9, 1e9));
  let t = int(-200000, 200000);
  const c = [cum];
  for (let k = 0; k < 12; k++) {
    t += int(-400, 400);
    cum += BigInt(t) * BigInt(step) + BigInt(int(0, step - 1));
    c.push(cum);
  }
  vols.push({ step, cum: c.map(String), vol: volatility(c, step) });
}
writeFileSync(new URL("../../../contracts/test/vectors/rules.json", import.meta.url), JSON.stringify({ cases, vols }, null, 1));
console.log(`${cases.length} range cases, ${vols.length} volatility cases`);
