import { readFileSync } from "node:fs";
import { createWalletClient, createPublicClient, http, formatEther, formatUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { Ripa, robinhoodChain, RipaVaultAbi } from "./dist/index.js";
let k = readFileSync(process.env.HOME + "/.ripa-gas-key", "utf8").trim(); if (!k.startsWith("0x")) k = "0x" + k;
const acct = privateKeyToAccount(k); const RPC = "https://rpc.mainnet.chain.robinhood.com";
const pub = createPublicClient({ chain: robinhoodChain, transport: http(RPC) });
const w = createWalletClient({ chain: robinhoodChain, transport: http(RPC), account: acct });
const r = new Ripa(); const ID = "0xbac3aa3b91584a53a579b3c999a56756e954e59247e497bad1d25a4334bde551:3";
async function send(tx, label) {
  const est = await pub.estimateGas({ account: acct.address, to: tx.to, data: tx.data, value: tx.value ?? 0n });
  const h = await w.sendTransaction({ to: tx.to, data: tx.data, value: tx.value ?? 0n, gas: est * 3n / 2n + 50000n });
  const rc = await pub.waitForTransactionReceipt({ hash: h });
  console.log(label, rc.status, h, "gas", rc.gasUsed); if (rc.status !== "success") process.exit(1); return rc;
}
const pv = (await r.strategy(ID)).poolView; console.log("pool", pv.version, pv.token0.symbol, pv.token0.address, pv.token1.symbol);
const b0 = await pub.getBalance({ address: acct.address }); console.log("ETH before", formatEther(b0));
let txs = await r.deposit(ID, { ETH: "0.0035" }, { from: acct.address }); let vault;
if (txs.length === 1 && /open/i.test(txs[0].description ?? "")) {
  await send(txs[0], "open vault");
  for (let i = 0; i < 40; i++) { const v = (await r.vaults()).vaults.find(x => x.strategy === ID); if (v) { vault = v.address; break; } await new Promise(s => setTimeout(s, 6000)); }
  console.log("vault", vault); txs = await r.deposit(ID, { ETH: "0.0035" }, { from: acct.address });
}
for (const t of txs) await send(t, t.description);
vault = vault ?? (await r.vaults()).vaults.find(x => x.strategy === ID).address;
const sh = await pub.readContract({ address: vault, abi: RipaVaultAbi, functionName: "balanceOf", args: [acct.address] });
const liq = await pub.readContract({ address: vault, abi: RipaVaultAbi, functionName: "liquidity" });
console.log("shares", sh, "liquidity", liq);
await new Promise(s => setTimeout(s, 20000));
const v = (await r.vaults()).vaults.find(x => x.strategy === ID); console.log("engine sees", v?.address, v?.tvlUsd);
const [wd] = await r.withdrawAll(vault, acct.address); await send(wd, "withdraw");
const b1 = await pub.getBalance({ address: acct.address });
console.log("shares left", await pub.readContract({ address: vault, abi: RipaVaultAbi, functionName: "balanceOf", args: [acct.address] }), "ETH after", formatEther(b1), "net cost", formatEther(b0 - b1));
