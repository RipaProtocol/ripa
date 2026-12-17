import type { Metadata } from "next";
import Link from "next/link";
import { PageHead } from "@/components/PageHead";

export const metadata: Metadata = { title: "Own risk", description: "Ripa is software you use at your own risk. What that means, plainly." };

export default function OwnRisk() {
  return (
    <div className="page" data-crop="a">
      <div className="wrap">
        <PageHead eyebrow="Own risk" title={<>Read this <em>first.</em></>} lead="Ripa is open software running on Robinhood Chain. You use it at your own risk. Nothing on this site, in the SDK, the MCP server or the docs is financial, investment, legal or tax advice, and nothing here is a promise of any result." />
        <div className="risk-cols">
          <div className="prose rv">
            <h2>What can go wrong</h2>
            <ul>
              <li>A liquidity position can be worth less than simply holding the two tokens you put in. When the price moves, a range sells the token that rises and buys the one that falls. Fees may not make up for that.</li>
              <li>Backtests and practice mode replay real history. Past results say nothing certain about future ones.</li>
              <li>Tokens can lose all of their value, including stock tokens, ETH, dollar tokens and $RIPA.</li>
              <li>Smart contracts can have bugs, however carefully they are written and tested. Uniswap&apos;s pools, the tokens in them and Robinhood Chain itself are outside Ripa&apos;s control.</li>
              <li>A rebalance swaps part of a vault&apos;s tokens through its pool, which costs the pool&apos;s fee and some price impact.</li>
              <li>Fee-funded liquidity can never be taken out. That is the point of it, and it means the money is gone from whoever sent the fees.</li>
            </ul>
            <h2>Your part</h2>
            <p>Check what you sign in your own wallet. Use Ripa only where using it is allowed for you. Only put in what you can afford to lose.</p>
          </div>
          <div className="panel stick rv" style={{ ["--d" as string]: ".08s" }}>
            <div className="panel-h"><h2>What the contracts guarantee</h2></div>
            <ul className="checks">
              <li>No owner, admin or keeper can move anyone&apos;s deposit. Only the holder of a vault&apos;s shares, or someone the holder approved, can redeem them.</li>
              <li>Withdrawals are never paused and never price-checked. The guardian can pause new deposits only.</li>
              <li>A vault&apos;s rules are fixed when it is opened and cannot be changed by anyone.</li>
            </ul>
            <p className="note">How each of these is enforced is in the <Link href="/docs/safety" className="pos">safety docs</Link>.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
