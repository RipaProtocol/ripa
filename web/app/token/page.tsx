import type { Metadata } from "next";
import Link from "next/link";
import { getToken } from "@/lib/data";
import { int, price, units, usdShort } from "@/lib/format";
import { PageHead } from "@/components/PageHead";
import { Arrow } from "@/components/Icons";
import { Live } from "@/components/Live";
import { BurnCountdown } from "@/components/BurnCountdown";

export const metadata: Metadata = { title: "$RIPA", description: "$RIPA, the first user of Ripa: its trading fees buy it back and burn it, and fund its own liquidity vault." };

export default async function TokenPage() {
  const t = await getToken();
  const r = t.liquidity ?? null;
  const v = r?.vault ?? null;
  const burns = t.burns ?? 0;
  const out = BigInt(t.burned || "0") + BigInt(t.sentToDead || "0");
  const added = (r?.deposits ?? 0) > 0;
  return (
    <div className="page" data-crop="f">
      <Live kinds={["vault", "keeper"]} every={30_000} />
      <div className="wrap">
        <PageHead eyebrow="The $RIPA token" title={<>$RIPA is the first user <em>of Ripa.</em></>} lead="Fees from $RIPA trading buy the token back and burn it with the token's own burn, so the total supply falls, and they fund $RIPA's own fee-funded liquidity vault. The token runs on the same product everyone else uses." />
        {t.token ? (
          <>
            <div className="stats rv">
              <div><div className="lab">Burned so far</div><div className={out > 0n ? "v" : "v sm"}>{out > 0n ? units(out.toString(), 18, 0) : "The first burn is next"}</div><div className="s">{out > 0n ? `${units(t.burned ?? "0", 18, 0)} bought back and burned in ${int(burns)} ${burns === 1 ? "burn" : "burns"}, plus ${units(t.sentToDead ?? "0", 18, 0)} sent to the burn address by the team` : "as soon as fees reach the pot"}</div></div>
              <div><div className="lab">Total supply now</div><div className="v">{units(t.totalSupply ?? "0", 18, 0)}</div><div className="s">it falls by every burn</div></div>
              <div><div className="lab">Liquidity added so far</div><div className={added ? "v" : "v sm"}>{added ? usdShort(r?.addedUsd ?? 0) : "Starts with its pool"}</div><div className="s">into $RIPA&apos;s own vault</div></div>
              <div><div className="lab">Next burn</div><div className="v sm"><BurnCountdown at={t.nextBurnAt ?? null} ready={!!t.burnReady} /></div><div className="s">{BigInt(t.potEth || "0") > 0n ? `${units(t.potEth ?? "0", 18)} ETH waiting` : "anyone can run it"}</div></div>
            </div>
            <div className="cols even">
              <div className="panel rv">
                <div className="panel-h"><h2>Its own vault</h2>{v?.range.inRange ? <span className="inr" style={{ marginTop: 0 }}>In range</span> : null}</div>
                {v ? (
                  <>
                    <div className="row"><span className="k">Pair</span><span className="v">{v.pair}</span></div>
                    <div className="row"><span className="k">Range</span><span className="v">{price(v.range.lowerPrice)} to {price(v.range.upperPrice)}</span></div>
                    <div className="row"><span className="k">State</span><span className="v">{v.range.inRange ? "in range" : v.range.empty ? "waiting for its first step" : "out of range"}</span></div>
                    <p className="note"><Link href={`/fee-funded/${t.token}`} className="pos">Its fee-funded liquidity page</Link></p>
                  </>
                ) : (
                  <>
                    <div className="row"><span className="k">Now</span><span className="v">fees are saved in its router</span></div>
                    <div className="row"><span className="k">Opens</span><span className="v">when $RIPA has its pool</span></div>
                    <div className="row"><span className="k">Taking it out</span><span className="v">not possible, for anyone</span></div>
                    <p className="note">The vault opens in $RIPA&apos;s pool once the token graduates from its launch curve. <Link href="/fee-funded" className="pos">How fee-funded liquidity works</Link></p>
                  </>
                )}
              </div>
              <div className="panel rv" style={{ ["--d" as string]: ".08s" }}>
                <div className="panel-h"><h2>The contracts</h2><span className="lab">Robinhood Chain</span></div>
                <div className="row"><span className="k">Token</span><span className="v addr">{t.token}</span></div>
                {t.burnPot ? <div className="row"><span className="k">Burn pot</span><span className="v addr">{t.burnPot}</span></div> : null}
                {r ? <div className="row"><span className="k">Fee router</span><span className="v addr">{r.router}</span></div> : null}
                <p className="note">Every pot burn buys $RIPA with the pot&apos;s ETH and calls the token&apos;s own burn, so the total supply really falls.</p>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="stats three words rv">
              <div><div className="lab">Buyback</div><div className="v">Bought back, <em>then burned.</em></div><div className="s">A burn pot buys $RIPA with its fees and calls the token&apos;s own burn. The total supply falls by exactly what was burned.</div></div>
              <div><div className="lab">Liquidity</div><div className="v">Its own <em>vault.</em></div><div className="s">A fee router adds $RIPA&apos;s fees to liquidity around its price, the same router any token can create. Nobody can take it out.</div></div>
              <div><div className="lab">In the open</div><div className="v">Read from <em>the chain.</em></div><div className="s">What has been burned, the total supply, the liquidity added and the vault&apos;s range, shown here as they happen.</div></div>
            </div>
            <div className="empty rv">
              <span className="lab">Not launched yet</span>
              <h3>$RIPA launches on Robinhood Chain&apos;s launchpad.</h3>
              <p>Once it does, this page shows what has been burned, the total supply, the liquidity its fees have added and its own vault, all read from the chain.</p>
              <div className="cta"><Link className="btn pri" href="/fee-funded">How fee-funded liquidity works <Arrow /></Link><Link className="btn ghost" href="/docs/token">Read the token docs</Link></div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
