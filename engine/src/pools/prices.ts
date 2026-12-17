// Dollar prices of the tokens pools are measured by: USDG, ETH and WETH, and the stock tokens, from Chainlink's feeds
// on Robinhood Chain. A feed answer is used as long as it is no older than its heartbeat allows (a stock feed stands
// still while its market is closed, and its last price is still the price). Prices are kept as USD with 8 decimals.
import { parseAbi, type PublicClient } from "viem";
import { KNOWN_TOKENS, NATIVE, USD_FEEDS, WETH } from "ripa-sdk";

const FEED = parseAbi(["function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)"]);
/** A feed may be at most four days old (a long weekend with a holiday). */
export const MAX_FEED_AGE = 4 * 86_400;

export interface UsdPrice {
  /** USD per whole token, 8 decimals */
  usd8: bigint;
  updatedAt: number;
}

export async function readUsdPrices(client: Pick<PublicClient, "multicall">, now = Math.floor(Date.now() / 1000)): Promise<Map<string, UsdPrice>> {
  const list = KNOWN_TOKENS.filter((t) => USD_FEEDS[t.symbol]);
  const res = (await client.multicall({ contracts: list.map((t) => ({ address: USD_FEEDS[t.symbol]!, abi: FEED, functionName: "latestRoundData" })) as never, allowFailure: true })) as { status: string; result?: readonly [bigint, bigint, bigint, bigint, bigint] }[];
  const out = new Map<string, UsdPrice>();
  list.forEach((t, i) => {
    const r = res[i]!;
    if (r.status !== "success" || !r.result) return;
    const answer = r.result[1];
    const updatedAt = Number(r.result[3]);
    if (answer <= 0n || now - updatedAt > MAX_FEED_AGE) return;
    out.set(t.token, { usd8: answer, updatedAt });
  });
  const eth = out.get(WETH.token);
  if (eth) out.set(NATIVE, eth);
  return out;
}

/** Cents of `amount` raw units of a token with `decimals` at a USD price with 8 decimals. */
export function centsOf(amount: bigint, decimals: number, usd8: bigint): bigint {
  return (amount * usd8) / 10n ** BigInt(decimals + 6);
}
