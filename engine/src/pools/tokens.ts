// Token names, symbols and decimals, read once per token in one multicall and kept. A symbol that comes back as
// bytes32 (older tokens) is decoded too; a token that answers nothing is kept as unreadable and never listed.
import { hexToString, parseAbi, type PublicClient } from "viem";
import { NATIVE, knownToken, lookalikeOf } from "ripa-sdk";
import type { DB } from "../db.js";

const ERC20 = parseAbi(["function symbol() view returns (string)", "function name() view returns (string)", "function decimals() view returns (uint8)"]);
const ERC20_B32 = parseAbi(["function symbol() view returns (bytes32)", "function name() view returns (bytes32)"]);

export interface TokenRow {
  address: string;
  symbol: string;
  name: string;
  decimals: number;
  lookalike: string | null;
}

const clean = (s: string) => s.replace(/\0/g, "").replace(/[^\x20-\x7e]/g, "").trim().slice(0, 40);

export function tokenRow(db: DB, address: string): TokenRow | null {
  const a = address.toLowerCase();
  if (a === NATIVE) return { address: a, symbol: "ETH", name: "Ether", decimals: 18, lookalike: null };
  const k = knownToken(a);
  if (k) return { address: a, symbol: k.symbol, name: k.name, decimals: k.decimals, lookalike: null };
  return (db.prepare("SELECT address, symbol, name, decimals, lookalike FROM tokens WHERE address = ?").get(a) as TokenRow | undefined) ?? null;
}

export async function readTokens(db: DB, client: Pick<PublicClient, "multicall">, addresses: string[]): Promise<void> {
  const todo = [...new Set(addresses.map((a) => a.toLowerCase()))].filter((a) => a !== NATIVE && !knownToken(a) && !tokenRow(db, a));
  if (!todo.length) return;
  const calls = todo.flatMap((t) => (["symbol", "name", "decimals"] as const).map((fn) => ({ address: t as `0x${string}`, abi: ERC20, functionName: fn })));
  const res = (await client.multicall({ contracts: calls as never, allowFailure: true, batchSize: 16_384 })) as { status: string; result?: unknown }[];
  const b32 = todo.flatMap((t) => (["symbol", "name"] as const).map((fn) => ({ address: t as `0x${string}`, abi: ERC20_B32, functionName: fn })));
  const res32 = (await client.multicall({ contracts: b32 as never, allowFailure: true, batchSize: 16_384 })) as { status: string; result?: unknown }[];
  const put = db.prepare("INSERT OR REPLACE INTO tokens (address, symbol, name, decimals, lookalike, read_at) VALUES (?,?,?,?,?,?)");
  const now = Math.floor(Date.now() / 1000);
  db.transaction(() => {
    todo.forEach((t, i) => {
      const r = res.slice(i * 3, i * 3 + 3) as { status: string; result?: unknown }[];
      const r32 = res32.slice(i * 2, i * 2 + 2) as { status: string; result?: unknown }[];
      const str = (k: number) => (r[k]!.status === "success" ? clean(String(r[k]!.result)) : r32[k]!.status === "success" ? clean(hexToString(r32[k]!.result as `0x${string}`)) : "");
      const symbol = str(0);
      const name = str(1);
      const decimals = r[2]!.status === "success" ? Number(r[2]!.result) : -1;
      const hit = symbol ? lookalikeOf({ token: t, symbol, name }) : null;
      put.run(t, symbol || "?", name || "", decimals, hit ? `${hit.imitates}: ${hit.reason}` : null, now);
    });
  })();
}
