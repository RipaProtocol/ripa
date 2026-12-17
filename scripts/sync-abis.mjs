// Copies the contracts' ABIs from the Foundry build into the SDK (packages/sdk/src/abis.ts). Run after `forge build`.
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "contracts", "out");
const list = [
  ["RipaVaultV3Abi", "RipaVaultV3.sol/RipaVaultV3.json"],
  ["RipaVaultV4Abi", "RipaVaultV4.sol/RipaVaultV4.json"],
  ["RipaFactoryAbi", "RipaFactory.sol/RipaFactory.json"],
  ["RipaFeeRouterAbi", "RipaFeeRouter.sol/RipaFeeRouter.json"],
  ["RipaRouterFactoryAbi", "RipaFeeRouter.sol/RipaRouterFactory.json"],
  ["RipaSplitterAbi", "RipaSplitter.sol/RipaSplitter.json"],
  ["RipaBurnPotAbi", "RipaBurnPot.sol/RipaBurnPot.json"],
];
let ts = "// The contracts' ABIs, copied from the Foundry build by scripts/sync-abis.mjs. Do not edit by hand.\n\n";
for (const [name, file] of list) {
  const abi = JSON.parse(readFileSync(join(OUT, file), "utf8")).abi;
  ts += `export const ${name} = ${JSON.stringify(abi)} as const;\n\n`;
}
ts += `export const Erc20Abi = ${JSON.stringify([
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "allowance", stateMutability: "view", inputs: [{ name: "o", type: "address" }, { name: "s", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ name: "s", type: "address" }, { name: "a", type: "uint256" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
  { type: "function", name: "symbol", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
  { type: "function", name: "totalSupply", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "transfer", stateMutability: "nonpayable", inputs: [{ name: "t", type: "address" }, { name: "a", type: "uint256" }], outputs: [{ type: "bool" }] },
])} as const;\n\n`;
ts += "/** Every vault has the same interface; v4 vaults add record() and their pool key. */\nexport const RipaVaultAbi = RipaVaultV4Abi;\n";
writeFileSync(join(ROOT, "packages", "sdk", "src", "abis.ts"), ts);
console.log(`wrote ${list.length} ABIs`);
