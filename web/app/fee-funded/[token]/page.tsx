import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFeeFundedToken } from "@/lib/data";
import { date, int, price, shortAddr, units, usdShort } from "@/lib/format";
import { PageHead } from "@/components/PageHead";

export const metadata: Metadata = { title: "Fee-funded liquidity for a token" };

export default async function FeeFundedToken({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^0x[0-9a-fA-F]{40}$/.test(token)) notFound();
  const r = (await getFeeFundedToken(token)).body;
  if (!r) notFound();
  const t = r.token as { address: string; symbol?: string; decimals?: number } | null;
  const v = r.vault;
  // what is live leads: a router still saving shows its savings first, and nothing is shown as a row of noughts
  const added = { k: "Liquidity added", v: r.deposits > 0 ? usdShort(r.addedUsd ?? 0) : "Starts with the pool", s: r.deposits > 0 ? `${units(r.addedWei, 18)} ETH in ${int(r.deposits)} steps` : "the savings go in first", sm: r.deposits === 0 };
  const saving = BigInt(r.savedWei || "0") > 0n;
  const saved = { k: "Saved, waiting", v: saving ? usdShort(r.savedUsd ?? 0) : r.deposits > 0 ? "All added" : "Waiting for the first fees", s: saving ? `${units(r.savedWei, 18)} ETH` : "fees arrive with every trade", sm: !saving };
  const value = { k: "Vault value", v: v ? usdShort(v.tvlUsd) : "Opens with the pool", s: v ? `${int(v.rebalances)} rebalances` : "once the token leaves its launch curve", sm: !v };
  const last = { k: "Last step", v: r.lastDeposit ? date(r.lastDeposit) : "After the first fees", s: "anyone can run the next one", sm: true };
  const cells = r.deposits > 0 ? [added, value, saved, last] : [saved, added, value, last];
  return (
    <div className="page" data-crop="g">
      <div className="wrap">
        <PageHead
          crumb={<><Link href="/fee-funded">Fee-funded liquidity</Link><span>/</span><span>{t?.symbol ?? shortAddr(t?.address)}</span></>}
          eyebrow={r.stage}
          title={<>{t?.symbol ?? "This token"} <em>funds its own depth.</em></>}
          lead={`Fees from ${t?.symbol ?? "this token"} go to its fee router, which ${r.stageCode === 1 ? "saves them while the token trades on its launch curve" : "adds them to liquidity around the price in its pool"}. Nobody can take that liquidity out.`}
        />
        <div className="stats rv">
          {cells.map((c) => (
            <div key={c.k}><div className="lab">{c.k}</div><div className={c.sm ? "v sm" : "v"}>{c.v}</div><div className="s">{c.s}</div></div>
          ))}
        </div>
        <div className="cols even">
          <div className="panel rv">
            <h2>Its vault</h2>
            {v ? (
              <>
                <div className="row"><span className="k">Pair</span><span className="v">{v.pair}</span></div>
                <div className="row"><span className="k">Range</span><span className="v">{price(v.range.lowerPrice)} to {price(v.range.upperPrice)}</span></div>
                <div className="row"><span className="k">State</span><span className="v">{v.range.empty ? "waiting for its first step" : v.range.inRange ? "in range" : "out of range, waiting for the rules"}</span></div>
                <div className="row"><span className="k">Address</span><span className="v addr">{v.address}</span></div>
              </>
            ) : (
              <p className="msg">The vault opens in the token&apos;s pool once the token graduates from its launch curve.</p>
            )}
          </div>
          <div className="panel rv" style={{ ["--d" as string]: ".08s" }}>
            <h2>The router</h2>
            <div className="row"><span className="k">Router</span><span className="v addr">{r.router}</span></div>
            <div className="row"><span className="k">Created by</span><span className="v addr">{r.creator}</span></div>
            <p className="note">The router has no withdraw function and no owner over the money. Anyone can run its next step.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
