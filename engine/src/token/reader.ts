// Part 7 as the engine sees it: the token's burn pot and its own fee router, read each turn. What the site shows is
// what was burned (the total supply falls by it), the liquidity its fees have added, and its own vault. The split of
// the tax is never read out or shown.
import { parseAbi, type PublicClient } from "viem";
import { RipaBurnPotAbi } from "ripa-sdk";

const ERC20 = parseAbi(["function totalSupply() view returns (uint256)", "function symbol() view returns (string)", "function balanceOf(address) view returns (uint256)"]);
// tokens the team sent to the burn address by hand; out of circulation, but the total supply does not fall by them
const DEAD = "0x000000000000000000000000000000000000dEaD";

export interface TokenState {
  configured: boolean;
  token: string | null;
  burnPot: string | null;
  router: string | null;
  totalSupply: string | null;
  burned: string;
  /** held by the burn address (sent there by hand, not through the pot) */
  sentToDead: string;
  burns: number;
  ethSpent: string;
  potEth: string;
  nextBurnAt: number | null;
  burnReady: boolean;
  readAt: number;
}

export async function readToken(client: PublicClient, c: { token: string | null; burnPot: string | null; tokenRouter: string | null }): Promise<TokenState> {
  const now = Math.floor(Date.now() / 1000);
  const base: TokenState = { configured: !!(c.burnPot || c.token), token: c.token, burnPot: c.burnPot, router: c.tokenRouter, totalSupply: null, burned: "0", sentToDead: "0", burns: 0, ethSpent: "0", potEth: "0", nextBurnAt: null, burnReady: false, readAt: now };
  if (!c.burnPot) return base;
  const pot = c.burnPot as `0x${string}`;
  const r = (await client.multicall({
    contracts: [
      { address: pot, abi: RipaBurnPotAbi, functionName: "totalBurned" },
      { address: pot, abi: RipaBurnPotAbi, functionName: "burnCount" },
      { address: pot, abi: RipaBurnPotAbi, functionName: "totalEthSpent" },
      { address: pot, abi: RipaBurnPotAbi, functionName: "preview" },
      { address: pot, abi: RipaBurnPotAbi, functionName: "token" },
    ] as never,
    allowFailure: true,
  })) as { status: string; result?: unknown }[];
  const token = r[4]!.status === "success" ? String(r[4]!.result).toLowerCase() : c.token;
  const live = token && token !== "0x0000000000000000000000000000000000000000" ? token : null;
  const supply = live ? ((await client.readContract({ address: live as `0x${string}`, abi: ERC20, functionName: "totalSupply" }).catch(() => null)) as bigint | null) : null;
  const dead = live ? ((await client.readContract({ address: live as `0x${string}`, abi: ERC20, functionName: "balanceOf", args: [DEAD] }).catch(() => 0n)) as bigint) : 0n;
  const preview = r[3]!.status === "success" ? (r[3]!.result as [bigint, bigint, boolean, bigint]) : null;
  return {
    ...base,
    token: live,
    totalSupply: supply === null ? null : supply.toString(),
    burned: String(r[0]!.result ?? 0n),
    sentToDead: dead.toString(),
    burns: Number(r[1]!.result ?? 0),
    ethSpent: String(r[2]!.result ?? 0n),
    potEth: String(await client.getBalance({ address: pot })),
    nextBurnAt: preview && preview[1] > 0n ? Number(preview[1]) : null,
    burnReady: !!preview?.[2],
  };
}
