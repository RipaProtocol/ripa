import type { Metadata } from "next";
import { getPools, getSparks, getStrategies, getVaults } from "@/lib/data";
import { PageHead } from "@/components/PageHead";
import { Portfolio } from "@/components/Portfolio";
import { strategyRows } from "@/lib/rows";

export const metadata: Metadata = { title: "Portfolio", description: "Your Ripa positions: their value, the result against holding, the fees earned, and withdrawals." };

export default async function PortfolioPage() {
  const [{ strategies }, { pools }, vaults, sparks] = await Promise.all([getStrategies("?limit=40"), getPools(), getVaults(), getSparks()]);
  // the best strategy of each pair, for a wallet with nothing deposited yet
  const rows = strategyRows(strategies, pools, vaults.vaults);
  const top = rows.filter((r, i) => rows.findIndex((o) => o.pair === r.pair) === i).slice(0, 4);
  const lines = Object.fromEntries(top.map((r) => [r.pool, sparks.get(r.pool)?.closes ?? []]));
  return (
    <div className="page" data-crop="d">
      <div className="wrap">
        <PageHead eyebrow="Portfolio" title={<>Your positions, <em>against holding.</em></>} lead="What each position is worth now, what simply holding the tokens you put in would be worth, and the fees it has earned. Withdraw any part, any time." />
        <Portfolio top={top} sparks={lines} />
      </div>
    </div>
  );
}
