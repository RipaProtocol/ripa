// Plain EIP-1193 wallet access, no wallet SDK. The provider is read at the moment of the tap, never during render.
// The site only hands prepared, unsigned transactions to the visitor's wallet; it holds no key and sends nothing.
import { ADD_CHAIN_PARAMS, CHAIN_ID, EXPLORER, type Tx } from "ripa-sdk";

export interface Eip1193 {
  request(args: { method: string; params?: unknown[] | object }): Promise<unknown>;
  on?(event: string, fn: (...a: unknown[]) => void): void;
  removeListener?(event: string, fn: (...a: unknown[]) => void): void;
}

export const CHAIN_HEX = "0x" + CHAIN_ID.toString(16);
export const EXPLORER_TX = EXPLORER + "/tx/";
export const EXPLORER_ADDRESS = EXPLORER + "/address/";

export function injected(): Eip1193 | null {
  if (typeof window === "undefined") return null;
  return ((window as unknown as { ethereum?: Eip1193 }).ethereum ?? null) as Eip1193 | null;
}

/** A phone: a coarse pointer AND a phone user agent (coarse alone would catch a touchscreen laptop). */
export function isPhone(): boolean {
  if (typeof window === "undefined") return false;
  const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  return coarse && /Android|iPhone|iPod|Mobile|Windows Phone|webOS/i.test(navigator.userAgent || "");
}

/** The MetaMask app's own browser, opened on this exact page (path, query and anchor kept). */
export function metamaskDeepLink(loc: Pick<Location, "host" | "pathname" | "search" | "hash"> = window.location): string {
  return `https://metamask.app.link/dapp/${loc.host}${loc.pathname}${loc.search}${loc.hash}`;
}

export type ConnectResult = { kind: "connected"; address: `0x${string}`; chainOk: boolean } | { kind: "redirected" } | { kind: "error"; message: string };

export async function ensureChain(p: Eip1193): Promise<boolean> {
  const id = (await p.request({ method: "eth_chainId" })) as string;
  if (id?.toLowerCase() === CHAIN_HEX) return true;
  try {
    await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN_HEX }] });
    return true;
  } catch (e) {
    const err = e as { code?: number; message?: string; data?: { originalError?: { code?: number } } };
    const code = err?.code ?? err?.data?.originalError?.code;
    if (code === 4902 || /unrecognized|not added|unknown chain/i.test(String(err?.message))) {
      await p.request({ method: "wallet_addEthereumChain", params: [ADD_CHAIN_PARAMS] });
      return true;
    }
    return false;
  }
}

/** From a tap on Connect. No wallet in a phone browser: the page opens in the MetaMask app. No wallet on a computer:
 *  MetaMask's download page. Never a button that does nothing. */
export async function connect(): Promise<ConnectResult> {
  const p = injected();
  if (!p) {
    if (isPhone()) {
      window.location.href = metamaskDeepLink();
      return { kind: "redirected" };
    }
    window.open("https://metamask.io/download/", "_blank", "noopener");
    return { kind: "error", message: "No wallet in this browser. MetaMask's download page has opened." };
  }
  try {
    const accounts = (await p.request({ method: "eth_requestAccounts" })) as string[];
    const address = accounts?.[0] as `0x${string}` | undefined;
    if (!address) return { kind: "error", message: "The wallet did not share an account." };
    const chainOk = await ensureChain(p).catch(() => false);
    return { kind: "connected", address, chainOk };
  } catch (e) {
    const code = (e as { code?: number })?.code;
    return { kind: "error", message: code === 4001 ? "The request was declined in the wallet." : "The wallet could not connect." };
  }
}

const hex = (v: bigint) => "0x" + v.toString(16);
// a deposit swaps inside the vault, so its gas moves with the pool between the estimate and the block: half again,
// plus a margin (a deposit that ran out at its bare estimate was seen on mainnet; the unused gas is never charged)
const withRoom = (est: bigint) => (est * 3n) / 2n + 50_000n;

async function gasLimit(p: Eip1193, account: `0x${string}`, t: Tx): Promise<{ gas?: string }> {
  try {
    const est = BigInt((await p.request({ method: "eth_estimateGas", params: [{ from: account, to: t.to, data: t.data, value: hex(t.value) }] })) as string);
    return est > 0n ? { gas: hex(withRoom(est)) } : {};
  } catch {
    return {};
  }
}

/** Hands prepared transactions to the wallet one by one, waiting for each to be mined. */
export async function sendAll(p: Eip1193, account: `0x${string}`, txs: Tx[], onStep: (s: string) => void): Promise<string[]> {
  const hashes: string[] = [];
  for (const [i, t] of txs.entries()) {
    const n = txs.length > 1 ? `Step ${i + 1} of ${txs.length}: ${t.description}. ` : `${t.description}. `;
    onStep(`${n}Confirm in your wallet.`);
    const hash = (await p.request({ method: "eth_sendTransaction", params: [{ from: account, to: t.to, data: t.data, value: hex(t.value), ...(await gasLimit(p, account, t)) }] })) as string;
    onStep(`${n}Waiting for Robinhood Chain.`);
    let mined: { status?: string } | null = null;
    for (let k = 0; k < 120 && !mined; k++) {
      await new Promise((r) => setTimeout(r, 1000));
      mined = (await p.request({ method: "eth_getTransactionReceipt", params: [hash] })) as { status?: string } | null;
    }
    if (!mined) throw new Error("The transaction has not been mined yet. Check your wallet.");
    if (mined.status !== "0x1") throw new Error(`${t.description} failed on chain.`);
    hashes.push(hash);
  }
  return hashes;
}

/** A read through the wallet's own node (or the public one when no wallet is connected). */
export async function ethCall(to: string, data: string): Promise<string> {
  const p = injected();
  if (p) return (await p.request({ method: "eth_call", params: [{ to, data }, "latest"] })) as string;
  const rpc = process.env.NEXT_PUBLIC_RPC_URL || "https://rpc.mainnet.chain.robinhood.com";
  const r = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to, data }, "latest"] }) });
  const j = (await r.json()) as { result?: string; error?: { message: string } };
  if (j.error) throw new Error(j.error.message);
  return j.result!;
}
