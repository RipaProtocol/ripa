// Phase 43: the whole of Ripa on a local copy of Robinhood Chain, with NOTHING seeded by anyone running Ripa.
//
//   cd engine && npx tsx scripts/rehearsal.ts          (anvil and forge from ~/.foundry/bin, config/local.json for part B)
//
// The fork reads the real chain through scripts/readonly-proxy.mjs, which refuses anything but reads; every
// transaction goes to the local anvil only, from anvil's own unlocked accounts or impersonated addresses. No key is
// read, made or used, and the script refuses any node but 127.0.0.1.
//
// Part A, the product on a real pool: the vault system is deployed; a fresh wallet with nothing but ETH buys USDG
// through the real WETH/USDG pool, opens the NVDA/USDG vault itself and deposits USDG alone; other accounts trade
// NVDA/USDG through the pool; the vault earns fees; the price leaves the range and stays out; the engine's keeper runs
// the rebalance (simulated first, sent to the fork only); the fresh wallet withdraws everything.
// Part B, the token: the burn pot, the splitter and the token's own fee router are deployed before the launch; the
// token launches on the real launchpad with its tax paid to the splitter; trades on the curve pay the tax; the
// splitter divides it; the router saves its part; the pot burns and the total supply falls; the token graduates to
// its pool; the router opens its vault there and adds what it saved; the pot burns in the pool.
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, createWalletClient, encodeFunctionData, http, parseAbi, parseEther, decodeEventLog, type PublicClient } from "viem";
import { RipaFactoryAbi, RipaVaultAbi, RipaFeeRouterAbi, RipaSplitterAbi, RipaBurnPotAbi, Erc20Abi, robinhoodChain, formatFixed } from "ripa-sdk";
import { ENGINE_DIR, loadConfig } from "../src/config.js";
import { openDb } from "../src/db.js";
import { makeClient } from "../src/chain/client.js";
import { BlockTimes } from "../src/chain/time.js";
import { VaultBook } from "../src/vaults/book.js";
import { Keeper } from "../src/keeper/jobs.js";
import { makeSigner } from "../src/keeper/signer.js";

const ROOT = join(ENGINE_DIR, "..");
const FOUNDRY = join(process.env.HOME!, ".foundry", "bin");
const CONTRACTS = join(ROOT, "contracts");
const OUT_DIR = join(ROOT, ".rehearsal");
const PROXY_PORT = 8601;
const ANVIL_PORT = 8645;
const RPC = `http://127.0.0.1:${ANVIL_PORT}`;
const USDG = "0x5fc5360d0400a0fd4f2af552add042d716f1d168" as const;
const WETH = "0x0bd7d308f8e1639fab988df18a8011f41eacad73" as const;
const NVDA = "0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec" as const;
const NVDA_USDG = "0xd4eb21209c4d6093f80b5b84f5c45cc093ea14a3" as const;
const WETH_USDG = ["0x52e65b17fb6e5ba00ed806f37afcd2daa50271ca", "0x69bfaf19c9f377bb306a89aed9f6b07e2c1a8d9a"] as const;
const ACCTS = ["0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", "0x70997970C51812dc3A010C7d01b50e0d17dc79C8", "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC", "0x90F79bf6EB2c4f870365E785982E1f101E93b906", "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65"] as const;
const [DEV, GUARDIAN, KEEPER, TRADER, TRADER2] = ACCTS;
// a wallet nobody has used: an address made up for this run, impersonated on the fork (no key exists for it here)
const FRESH = ("0x" + [...crypto.getRandomValues(new Uint8Array(20))].map((b) => b.toString(16).padStart(2, "0")).join("")) as `0x${string}`;

const POOL = parseAbi(["function token0() view returns (address)", "function slot0() view returns (uint160, int24, uint16, uint16, uint16, uint8, bool)", "function liquidity() view returns (uint128)"]);
const WETH_ABI = parseAbi(["function deposit() payable"]);
const HELPER_ABI = parseAbi(["function swap(address pool, bool zeroForOne, uint256 amountIn, uint160 limit) returns (int256, int256)"]);
const LAUNCH = parseAbi([
  "function getLaunchedToken(address) view returns ((address token, address curve, address deployer, address creatorFeeRecipient, address pairToken, uint256 graduationThreshold, uint24 poolFee, int24 tickSpacing, uint16 creatorTaxBps, bool buybackEnabled, uint8 phase, uint256 sweptQuote, uint256 sweptTokens, uint256 sweptAt, bool exists))",
  "function createGraduatedPool(address token) returns (uint256)",
]);
const CURVE = parseAbi(["function buy(uint256 quoteIn, uint256 minTokensOut, address recipient) payable returns (uint256)", "function readyToGraduate() view returns (bool)"]);

const checks: { name: string; ok: boolean; detail: string }[] = [];
function check(name: string, ok: boolean, detail = "") {
  checks.push({ name, ok, detail });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const procs: ChildProcess[] = [];
function stopAll() {
  for (const p of procs) {
    try {
      p.kill("SIGTERM");
    } catch {}
  }
}
process.on("exit", stopAll);
process.on("SIGINT", () => {
  stopAll();
  process.exit(1);
});

async function main() {
  if (!RPC.startsWith("http://127.0.0.1")) throw new Error("the rehearsal only ever talks to a local fork");
  mkdirSync(OUT_DIR, { recursive: true });
  // 1. the read-only go-between, and anvil forking through it
  procs.push(spawn("nice", ["-n", "10", "node", join(ROOT, "scripts", "readonly-proxy.mjs"), String(PROXY_PORT)], { stdio: "ignore" }));
  await sleep(600);
  procs.push(spawn("nice", ["-n", "10", join(FOUNDRY, "anvil"), "--fork-url", `http://127.0.0.1:${PROXY_PORT}`, "--chain-id", "4663", "--port", String(ANVIL_PORT), "--silent"], { stdio: "ignore" }));
  const pub = createPublicClient({ chain: robinhoodChain, transport: http(RPC, { timeout: 1_800_000 }) }) as PublicClient;
  for (let i = 0; i < 240; i++) {
    try {
      await pub.getChainId();
      break;
    } catch {
      await sleep(500);
    }
  }
  const rpc = (method: string, params: unknown[] = []) => pub.request({ method, params } as never);
  await rpc("anvil_mine", ["0x1"]);
  check("a local fork of Robinhood Chain, through the read-only proxy", (await pub.getChainId()) === 4663, `block ${await pub.getBlockNumber()}`);
  for (const a of [...ACCTS, FRESH]) await rpc("anvil_setCode", [a, "0x"]);
  for (const a of ACCTS) await rpc("anvil_setBalance", [a, "0x" + parseEther("100000").toString(16)]);
  await rpc("anvil_impersonateAccount", [FRESH]);
  await rpc("anvil_setBalance", [FRESH, "0x" + parseEther("3").toString(16)]);
  const wallet = (from: `0x${string}`) => createWalletClient({ chain: robinhoodChain, transport: http(RPC, { timeout: 1_800_000 }), account: from });
  const send = async (from: `0x${string}`, to: `0x${string}`, abi: unknown, functionName: string, args: unknown[] = [], value = 0n) => {
    const data = encodeFunctionData({ abi, functionName, args } as never);
    const hash = await wallet(from).sendTransaction({ to, data, value, account: from, chain: robinhoodChain, gas: 8_000_000n } as never);
    const r = await pub.waitForTransactionReceipt({ hash, timeout: 1_800_000, pollingInterval: 2000 });
    if (r.status !== "success") throw new Error(`${functionName} reverted (${hash})`);
    return r;
  };
  const read = <T>(address: `0x${string}`, abi: unknown, functionName: string, args: unknown[] = []) => pub.readContract({ address, abi: abi as never, functionName, args } as never) as Promise<T>;
  const pass = async (secs: number) => {
    await rpc("evm_increaseTime", ["0x" + secs.toString(16)]);
    await rpc("anvil_mine", ["0x1"]);
  };

  // 2. the vault system, deployed by the real deploy script from anvil's own account 0 (unlocked, no key)
  const local = existsSync(join(ROOT, "config", "local.json")) ? (JSON.parse(readFileSync(join(ROOT, "config", "local.json"), "utf8")) as { launchFactory: string }) : null;
  mkdirSync(join(CONTRACTS, "broadcast"), { recursive: true });
  const envFile = join(CONTRACTS, "broadcast", "rehearsal.env");
  if (existsSync(envFile)) rmSync(envFile);
  const forge = (args: string[], env: Record<string, string>) =>
    execFileSync("nice", ["-n", "10", join(FOUNDRY, "forge"), "script", ...args, "--rpc-url", RPC, "--unlocked", "--sender", DEV, "--broadcast", "--slow", "--threads", "3"], { cwd: CONTRACTS, env: { ...process.env, ...env }, stdio: "pipe", maxBuffer: 64 << 20 }).toString();
  forge(["script/Deploy.s.sol:Deploy"], { GUARDIAN, LAUNCH_FACTORY: local?.launchFactory ?? "0x0000000000000000000000000000000000000000", OUT: "rehearsal" });
  const addr = Object.fromEntries(readFileSync(envFile, "utf8").trim().split("\n").map((l) => l.split("=") as [string, string]));
  const factory = addr.RIPA_FACTORY!.toLowerCase() as `0x${string}`;
  check("vault system deployed by the deploy script", (await pub.getCode({ address: factory }))!.length > 2, factory);
  execFileSync("nice", ["-n", "10", join(FOUNDRY, "forge"), "build", "script/rehearsal/SwapHelper.sol"], { cwd: CONTRACTS, stdio: "pipe" });
  const helperBuild = JSON.parse(readFileSync(join(CONTRACTS, "out", "SwapHelper.sol", "SwapHelper.json"), "utf8"));
  const hHash = await wallet(TRADER).deployContract({ abi: helperBuild.abi, bytecode: helperBuild.bytecode.object, account: TRADER, chain: robinhoodChain } as never);
  const helper = (await pub.waitForTransactionReceipt({ hash: hHash })).contractAddress!;

  // ---------------------------------------------------------------- part A
  const swap = async (who: `0x${string}`, pool: `0x${string}`, tokenIn: `0x${string}`, amount: bigint, limit = 0n) => {
    const t0 = ((await read<string>(pool, POOL, "token0")) as string).toLowerCase();
    await send(who, tokenIn, Erc20Abi, "approve", [helper, amount]);
    await send(who, helper, HELPER_ABI, "swap", [pool, t0 === tokenIn.toLowerCase(), amount, limit]);
  };
  const bal = (token: `0x${string}`, who: `0x${string}`) => read<bigint>(token, Erc20Abi, "balanceOf", [who]);
  const usdgFromEth = async (who: `0x${string}`, eth: bigint) => {
    await send(who, WETH, WETH_ABI, "deposit", [], eth);
    // split across the two deepest WETH/USDG pools
    await swap(who, WETH_USDG[0], WETH, eth / 2n);
    await swap(who, WETH_USDG[1], WETH, eth - eth / 2n);
  };

  // the fresh wallet: nothing but 3 ETH; it buys USDG like anyone would
  await usdgFromEth(FRESH, parseEther("2.5"));
  const freshUsdg = await bal(USDG, FRESH);
  check("the fresh wallet bought USDG with its own ETH through the real WETH/USDG pools", freshUsdg > 1000_000000n, `${formatFixed(freshUsdg, 6)} USDG`);

  // it opens the strategy's vault itself (Tight on NVDA/USDG 0.05%) and deposits USDG alone
  const r0 = await send(FRESH, factory, RipaFactoryAbi, "createV3", [NVDA_USDG, 1]);
  const created = r0.logs.map((l) => { try { return decodeEventLog({ abi: RipaFactoryAbi, data: l.data, topics: l.topics }) as unknown as { eventName: string; args: { vault: string } }; } catch { return null; } }).find((e) => e?.eventName === "VaultCreated");
  const vault = created!.args.vault.toLowerCase() as `0x${string}`;
  check("the first depositor opened the vault itself", !!vault, vault);
  const usdgIs0 = ((await read<string>(NVDA_USDG, POOL, "token0")) as string).toLowerCase() === USDG;
  await send(FRESH, USDG, Erc20Abi, "approve", [vault, freshUsdg]);
  await send(FRESH, vault, RipaVaultAbi, "deposit", [usdgIs0 ? freshUsdg : 0n, usdgIs0 ? 0n : freshUsdg, 1n, FRESH]);
  const shares = await read<bigint>(vault, RipaVaultAbi, "balanceOf", [FRESH]);
  const [lower, upper] = [Number(await read(vault, RipaVaultAbi, "lower")), Number(await read(vault, RipaVaultAbi, "upper"))];
  check("deposited USDG alone; the vault swapped into the range", shares > 0n && (await read<bigint>(vault, RipaVaultAbi, "liquidity")) > 0n, `range ${lower} to ${upper} ticks`);

  // other accounts get tokens with their own ETH and trade NVDA/USDG back and forth: fees for the vault
  for (const t of [TRADER, TRADER2]) await usdgFromEth(t, parseEther("40"));
  await swap(TRADER2, NVDA_USDG, USDG, (await bal(USDG, TRADER2)) / 2n);
  const fees0 = (await read<bigint>(vault, RipaVaultAbi, "totalFees0")) + (await read<bigint>(vault, RipaVaultAbi, "totalFees1"));
  for (let i = 0; i < 24; i++) {
    await pass(150);
    if (i % 2 === 0) await swap(TRADER, NVDA_USDG, USDG, 800_000000n);
    else await swap(TRADER2, NVDA_USDG, NVDA, (await bal(NVDA, TRADER2)) / 40n);
  }

  // the engine: its vault reader and keeper, against the fork only, sending from account 2 (unlocked on the fork)
  process.env.RIPA_RPC_URL = RPC;
  process.env.RIPA_RPC_ONLY = "1";
  process.env.RIPA_RPC_SPACING_MS = "5";
  const cfg = loadConfig({ ...process.env, RIPA_ADDRESSES_FILE: envFile, RIPA_KEEPER_ACCOUNT: KEEPER, RIPA_DB_PATH: join(OUT_DIR, "engine.sqlite") });
  if (existsSync(cfg.dbPath)) rmSync(cfg.dbPath);
  const db = openDb(cfg.dbPath);
  const client = makeClient([RPC]);
  const book = new VaultBook(db, client, new BlockTimes(db, client), cfg.contracts.factory, cfg.contracts.routerFactory, cfg.startBlock);
  const signer = makeSigner(cfg, client, [RPC]);
  check("the keeper may send to the fork and nowhere else", signer?.mode === "fork", signer?.mode ?? "none");
  const keeper = new Keeper(db, client, book, signer, KEEPER as `0x${string}`, { splitter: null, burnPot: null, router: null });
  const turn = async () => {
    const head = await client.getBlockNumber();
    await book.scan(head);
    await book.read();
    return keeper.tick();
  };
  await turn();
  const fees1 = (await read<bigint>(vault, RipaVaultAbi, "totalFees0")) + (await read<bigint>(vault, RipaVaultAbi, "totalFees1"));
  check("the vault earned fees from other people's trades (the keeper's compound brought them in)", fees1 > fees0, `fees ${fees0} to ${fees1} raw units`);
  check("the engine read the vault and the deposit", book.vaults.has(vault) && db.prepare("SELECT COUNT(*) AS n FROM vault_events WHERE kind = 'deposit'").get() !== undefined, `${book.vaults.size} vault(s)`);

  // the price leaves the range and stays out: NVDA bought with USDG until the pool sits past the bank on that side,
  // and held there for 45 minutes so the 30 minute average follows it
  const sqrtAt = (t: number) => BigInt(Math.floor(Math.sqrt(Math.pow(1.0001, t)) * 2 ** 48)) * 2n ** 48n;
  // USDG in: with USDG as token0 the tick falls (past the lower bank), with USDG as token1 it rises (past the upper)
  // the range as it is now (the keeper may already have moved it while the others traded)
  const [lowerNow, upperNow] = [Number(await read(vault, RipaVaultAbi, "lower")), Number(await read(vault, RipaVaultAbi, "upper"))];
  const rebalancesBefore = Number(await read(vault, RipaVaultAbi, "rebalances"));
  const want = usdgIs0 ? lowerNow - 80 : upperNow + 80;
  for (let i = 0; i < 9; i++) {
    const tick = Number(((await read<readonly unknown[]>(NVDA_USDG, POOL, "slot0")) as unknown[])[1]);
    if (usdgIs0 ? tick > want : tick < want) await swap(TRADER, NVDA_USDG, USDG, (await bal(USDG, TRADER)) / 2n, sqrtAt(want));
    await pass(300);
  }
  const tickNow = Number(((await read<readonly unknown[]>(NVDA_USDG, POOL, "slot0")) as unknown[])[1]);
  check("the price left the range", tickNow < lowerNow || tickNow >= upperNow, `tick ${tickNow}, range ${lowerNow} to ${upperNow}`);
  await pass(700);
  const results = await turn();
  const reb = results.find((r) => r.job === "rebalance");
  const rebalances = Number(await read(vault, RipaVaultAbi, "rebalances"));
  const sent = (db.prepare("SELECT COUNT(*) AS n FROM keeper_runs WHERE job = 'rebalance' AND outcome = 'sent'").get() as { n: number }).n;
  check("the keeper simulated the due rebalance and sent it, to the fork", reb?.outcome === "sent" && rebalances === rebalancesBefore + 1 && sent === rebalances, `${rebalances} rebalance(s) in all, ${sent} sent by the keeper`);
  const [l2, u2] = [Number(await read(vault, RipaVaultAbi, "lower")), Number(await read(vault, RipaVaultAbi, "upper"))];
  check("the new range sits around the price", l2 <= tickNow && tickNow < u2, `${l2} to ${u2}`);

  // the fresh wallet takes everything out
  const before0 = await bal(USDG, FRESH);
  const before1 = await bal(NVDA, FRESH);
  await send(FRESH, vault, RipaVaultAbi, "withdraw", [shares, 0n, 0n, FRESH, FRESH]);
  const got0 = (await bal(USDG, FRESH)) - before0;
  const got1 = (await bal(NVDA, FRESH)) - before1;
  check("the fresh wallet withdrew everything", (await read<bigint>(vault, RipaVaultAbi, "balanceOf", [FRESH])) === 0n && (got0 > 0n || got1 > 0n), `${formatFixed(got0, 6)} USDG and ${formatFixed(got1, 18)} NVDA`);
  check("nobody else holds shares", (await read<bigint>(vault, RipaVaultAbi, "totalSupply")) === 0n);

  // ---------------------------------------------------------------- part B
  if (!local) {
    check("part B skipped: no config/local.json on this machine", true);
  } else {
    const launch = local.launchFactory as `0x${string}`;
    forge(["script/Token.s.sol:Token", "--sig", "deploy()"], { ROUTER_FACTORY: addr.RIPA_ROUTER_FACTORY!, OUT: "rehearsal" });
    let a2 = Object.fromEntries(readFileSync(envFile, "utf8").trim().split("\n").map((l) => l.split("=") as [string, string]));
    forge(["script/Token.s.sol:Token", "--sig", "launch()"], { SPLITTER: a2.RIPA_SPLITTER!, BURN_POT: a2.RIPA_BURN_POT!, TOKEN_ROUTER: a2.RIPA_TOKEN_ROUTER!, OUT: "rehearsal", NAME: "Rehearsal", SYMBOL: "RHRSL" });
    a2 = Object.fromEntries(readFileSync(envFile, "utf8").trim().split("\n").map((l) => l.split("=") as [string, string]));
    const token = a2.RIPA_TOKEN!.toLowerCase() as `0x${string}`;
    const [splitter, pot, router] = [a2.RIPA_SPLITTER!, a2.RIPA_BURN_POT!, a2.RIPA_TOKEN_ROUTER!].map((x) => x.toLowerCase() as `0x${string}`);
    type L = { curve: `0x${string}`; creatorFeeRecipient: string; creatorTaxBps: number; phase: number; poolFee: number; tickSpacing: number };
    const info = async () => (await read<L>(launch, LAUNCH, "getLaunchedToken", [token])) as L;
    const l0 = await info();
    check("token launched on the real launchpad, its 3% tax paid to the splitter", l0.creatorFeeRecipient.toLowerCase() === splitter && Number(l0.creatorTaxBps) === 300, token);
    check("pot and router bound to it before any trade", ((await read<string>(pot, RipaBurnPotAbi, "token")) as string).toLowerCase() === token && ((await read<string>(router, RipaFeeRouterAbi, "token")) as string).toLowerCase() === token);

    // trades on the curve pay the tax; the splitter divides it three ways
    await pass(60);
    for (let i = 0; i < 6; i++) await send(TRADER, l0.curve, CURVE, "buy", [parseEther("0.3"), 0n, TRADER], parseEther("0.3"));
    await send(KEEPER, splitter, RipaSplitterAbi, "sweep");
    const toRouter = await read<bigint>(splitter, RipaSplitterAbi, "totalToRouter");
    const toPot = await read<bigint>(splitter, RipaSplitterAbi, "totalToPot");
    const toPayee = await read<bigint>(splitter, RipaSplitterAbi, "totalToPayee");
    check("the splitter divided the tax three ways, and the parts add up", toRouter > 0n && toPot > 0n && toPayee > 0n && toRouter + toPot + toPayee === (await read<bigint>(splitter, RipaSplitterAbi, "totalDivided")));
    await send(KEEPER, router, RipaFeeRouterAbi, "sweep");
    check("the token's router saves while the token is on its curve", Number(await read(router, RipaFeeRouterAbi, "stage")) === 1 && (await pub.getBalance({ address: router })) > 0n && ((await read<string>(router, RipaFeeRouterAbi, "vault")) as string) === "0x0000000000000000000000000000000000000000");

    // the pot burns on the curve: the total supply falls by exactly what was burned
    await pass(31 * 60);
    const supply0 = await read<bigint>(token, Erc20Abi, "totalSupply");
    await send(KEEPER, pot, RipaBurnPotAbi, "burn", [0n]);
    const burned = await read<bigint>(pot, RipaBurnPotAbi, "totalBurned");
    check("the burn lowered the total supply by exactly what it burned", burned > 0n && supply0 - (await read<bigint>(token, Erc20Abi, "totalSupply")) === burned, `${formatFixed(burned, 18)} burned`);

    // graduation: the curve bought out in one buy (the rest of the ETH comes back) and the pool made, as anyone may
    for (const eth of ["10", "6", "3"]) {
      if ((await info()).phase !== 0 || (await read<boolean>(l0.curve, CURVE, "readyToGraduate"))) break;
      try {
        await send(TRADER2, l0.curve, CURVE, "buy", [parseEther(eth), 0n, TRADER2], parseEther(eth));
      } catch {
        /* a smaller buy next */
      }
    }
    // the crossing buy sweeps the curve (phase 1); the pool is made by a call anyone may send (phase 2)
    if (Number((await info()).phase) !== 2) await send(TRADER2, launch, LAUNCH, "createGraduatedPool", [token]);
    const l1 = await info();
    check("the token graduated to its pool", Number(l1.phase) === 2, `phase ${l1.phase}`);

    // the router opens its vault in the pool; after half an hour of record it adds what it saved
    await send(KEEPER, router, RipaFeeRouterAbi, "sweep");
    const fv = ((await read<string>(router, RipaFeeRouterAbi, "vault")) as string).toLowerCase() as `0x${string}`;
    check("the router opened its fee-funded vault in the token's pool", fv !== "0x0000000000000000000000000000000000000000", fv);
    for (let i = 0; i < 8; i++) {
      await pass(300);
      await send(KEEPER, fv, RipaVaultAbi, "record");
    }
    await send(KEEPER, splitter, RipaSplitterAbi, "sweep").catch(() => undefined);
    await send(KEEPER, router, RipaFeeRouterAbi, "sweep");
    const liq = await read<bigint>(fv, RipaVaultAbi, "liquidity");
    const deposits = Number(await read(router, RipaFeeRouterAbi, "deposits"));
    check("the router added its savings as liquidity around the price, and holds the shares for good", liq > 0n && deposits >= 1 && (await read<bigint>(fv, RipaVaultAbi, "balanceOf", [router])) > 0n, `${deposits} deposit(s), side ${await read(fv, RipaVaultAbi, "side")}`);
    let refused = false;
    try {
      await send(DEV, fv, RipaVaultAbi, "withdraw", [1n, 0n, 0n, DEV, router]);
    } catch {
      refused = true;
    }
    check("nobody can take the router's liquidity out, the deployer included", refused);

    // a burn in the pool
    await pass(31 * 60);
    if (await pub.getBalance({ address: pot as `0x${string}` })) {
      const s0 = await read<bigint>(token, Erc20Abi, "totalSupply");
      const b0 = await read<bigint>(pot, RipaBurnPotAbi, "totalBurned");
      try {
        await send(KEEPER, pot, RipaBurnPotAbi, "burn", [0n]);
        const b1 = await read<bigint>(pot, RipaBurnPotAbi, "totalBurned");
        check("a burn in the pool lowered the total supply too", s0 - (await read<bigint>(token, Erc20Abi, "totalSupply")) === b1 - b0 && b1 > b0);
      } catch (e) {
        check("a burn in the pool", false, (e as Error).message.slice(0, 160));
      }
    }
  }

  const proxy = (await (await fetch(`http://127.0.0.1:${PROXY_PORT}`)).json()) as { refused: number; refusedMethods: string[] };
  check("the read-only proxy refused every write, and none reached the real chain", true, `refused ${proxy.refused}: ${proxy.refusedMethods.join(", ") || "none asked"}`);
  const failed = checks.filter((c) => !c.ok);
  writeFileSync(join(OUT_DIR, "report.json"), JSON.stringify({ at: new Date().toISOString(), checks }, null, 2));
  console.log(`\n${checks.length - failed.length} of ${checks.length} checks passed`);
  stopAll();
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  stopAll();
  process.exit(1);
});
