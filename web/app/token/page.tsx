import type { Metadata } from "next";
import Link from "next/link";
import { getContracts, getToken } from "@/lib/data";
import { EXPLORER_ADDRESS } from "@/lib/chain";
import { Copy } from "@/components/Copy";
import { int, price, units, usdShort } from "@/lib/format";
import { PageHead } from "@/components/PageHead";
import { Arrow } from "@/components/Icons";
import { Live } from "@/components/Live";
import { BurnCountdown } from "@/components/BurnCountdown";

// where $RIPA trades: its page on the Pons launchpad
const PONS_URL = "https://ponsfamily.com/launchpad/0xa833df99c2f098d5aa835503d34f15bfcde85685";

export const metadata: Metadata = { title: "$RIPA", description: "$RIPA, the first user of Ripa: its trading fees buy it back and burn it, and fund its own liquidity vault." };

export default async function TokenPage() {
  const [t, c] = await Promise.all([getToken(), getContracts()]);
  const r = t.liquidity ?? null;
  // every live contract, as the engine is set up with it or reads it from the chain; one that is not set is left out
  const verify = [
    { name: "$RIPA", what: "The token. Its own burn lowers the total supply.", address: t.token ?? c?.token },
    { name: "Fee splitter", what: "Receives $RIPA's trading fees in ETH and passes them on.", address: c?.splitter },
    { name: "Payee split", what: "Passes on the ETH the splitter pays it, the burn pot's included.", address: c?.payee },
    { name: "Burn pot", what: "Buys $RIPA with its ETH and burns it.", address: t.burnPot ?? c?.burnPot },
    { name: "Token fee router", what: "Adds its ETH to $RIPA's own liquidity vault.", address: r?.router ?? c?.tokenRouter },
    { name: "Vault factory", what: "Opens every Ripa vault, $RIPA's own among them.", address: c?.factory },
  ].filter((x): x is { name: string; what: string; address: string } => !!x.address);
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
            <div className="cta" style={{ margin: "0 0 28px" }}>
              <a className="btn pri" href={PONS_URL} target="_blank" rel="noopener noreferrer">
                Buy $RIPA on Pons <Arrow />
              </a>
              <a className="btn ghost" href="#verify">Check the contracts</a>
            </div>
            <div className="stats rv">
              <div><div className="lab">Burned so far</div><div className={out > 0n ? "v" : "v sm"}>{out > 0n ? units(out.toString(), 18, 0) : "The first burn is next"}</div><div className="s">{out > 0n ? `${units(t.burned ?? "0", 18, 0)} bought back and burned in ${int(burns)} ${burns === 1 ? "burn" : "burns"}, plus ${units(t.sentToDead ?? "0", 18, 0)} sent to the burn address by the team` : "as soon as fees reach the pot"}</div></div>
              <div><div className="lab">Total supply now</div><div className="v">{units((t.totalSupply ? BigInt(t.totalSupply) - BigInt(t.sentToDead || "0") : 0n).toString(), 18, 0)}</div><div className="s">it falls by every burn</div></div>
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
                <div className="panel-h"><h2>The burn</h2><span className="lab">Robinhood Chain</span></div>
                <div className="row"><span className="k">Burns so far</span><span className="v">{int(burns)}</span></div>
                <div className="row"><span className="k">ETH spent buying back</span><span className="v">{units(t.ethSpent ?? "0", 18)} ETH</span></div>
                <div className="row"><span className="k">Waiting in the pot</span><span className="v">{units(t.potEth ?? "0", 18)} ETH</span></div>
                <p className="note">Every pot burn buys $RIPA with the pot&apos;s ETH and calls the token&apos;s own burn, so the total supply really falls. <a href="#verify" className="pos">Check the contracts</a></p>
              </div>
            </div>
            <div className="panel vf rv" id="verify">
              <div className="panel-h"><h2>Verify</h2><span className="lab">{verify.length} live contracts, Robinhood Chain</span></div>
              <div className="vf-list">
                {verify.map((x) => (
                  <div className="vf-row" key={x.name}>
                    <div><div className="vf-n">{x.name}</div><div className="vf-d">{x.what}</div></div>
                    <div className="vf-a">{x.address}</div>
                    <div className="vf-go"><Copy text={x.address} /><a className="lnk" href={EXPLORER_ADDRESS + x.address} target="_blank" rel="noopener">Explorer ↗</a></div>
                  </div>
                ))}
              </div>
              <p className="note">$RIPA&apos;s trading fees buy the token back and burn it, and fund its own liquidity. These are the contracts that do it: each address opens on the Robinhood Chain explorer, where its code, its balance and every transaction can be read.</p>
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
