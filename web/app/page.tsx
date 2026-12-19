// The homepage: design A, with every figure read from the engine. Where something is not live yet (no vault opened,
// the token not launched), the section says so plainly or shows what is live instead; nothing is made up.
import Link from "next/link";
import { getContracts, getFeeFunded, getPoolHours, getPools, getPractice, getSparks, getStrategies, getToken, getVaults } from "@/lib/data";
import { int, price, units, usdShort } from "@/lib/format";
import { Arrow } from "@/components/Icons";
import { StrategyCard } from "@/components/StrategyCard";
import { Rail } from "@/components/Rail";
import { BacktestLab, type LabPool } from "@/components/BacktestLab";
import { StoryFigure, type StoryData } from "@/components/StoryFigure";
import { DepthFigure, type DepthHour } from "@/components/DepthFigure";
import { Warmup } from "@/components/Warmup";
import { mainWindow } from "@/lib/rows";
import { Plate } from "@/components/Plate";
import { Boundary } from "@/components/Boundary";
import { Copy } from "@/components/Copy";
import { Live } from "@/components/Live";
import type { Strategy } from "@/lib/types";

function heroStats(vaults: Awaited<ReturnType<typeof getVaults>>, pools: Awaited<ReturnType<typeof getPools>>, total: number) {
  const tvl = vaults.vaults.reduce((s, v) => s + Number(v.tvlUsd), 0);
  if (tvl > 0) {
    return [
      { v: usdShort(tvl), k: "In vaults" },
      { v: usdShort(vaults.vaults.reduce((s, v) => s + Number(v.feesUsd), 0)), k: "Fees earned" },
      { v: int(vaults.vaults.reduce((s, v) => s + v.rebalances, 0)), k: "Rebalances run" },
    ];
  }
  // before anyone has deposited, the pools themselves are what is live
  // in the first minute of a new database nothing is listed yet, and the hero says nothing rather than noughts
  if (!pools.pools.length) return [];
  // and while the engine is still building the first strategies, what those pools paid in fees stands in their place
  return [
    { v: usdShort(pools.pools.reduce((s, p) => s + Number(p.volume24hUsd), 0)), k: "Traded today" },
    { v: int(pools.pools.length), k: "Real pools read" },
    total > 0 ? { v: int(total), k: "Live strategies" } : { v: usdShort(pools.pools.reduce((s, p) => s + Number(p.fees24hUsd), 0)), k: "Fees paid today" },
  ];
}

/** The strategy the "how it works" figure replays: a well ranked one on a dollar pair whose rules rebalanced a few
 *  times in the window, so all four steps can be seen in it. The replay itself is the engine's, hour by hour. */
async function story(strategies: Strategy[]): Promise<StoryData | null> {
  const pool = strategies.slice(0, 80);
  const fit = (s: Strategy, usd: boolean, min: number, max: number) => {
    const b = mainWindow(s);
    return !!b && (!usd || s.quote === "USDG") && s.range.side === 0 && b.rebalances >= min && b.rebalances <= max && b.inRange > 0.6;
  };
  const pick = pool.find((s) => fit(s, true, 1, 5)) ?? pool.find((s) => fit(s, false, 1, 6)) ?? pool.find((s) => fit(s, false, 0, 99)) ?? pool[0];
  if (!pick) return null;
  const b = mainWindow(pick);
  if (!b) return null;
  const r = (await getPractice(pick.pool, pick.presetId, b.from)).body;
  const points = r?.ready && r.points && r.points.length >= 8 ? r.points : null;
  if (!points || !r) return null;
  return { pair: pick.pair, base: pick.base, quote: pick.quote, rule: pick.name, href: `/strategies/${pick.pool}/${pick.presetId}`, days: r.days ?? b.days, rebalances: r.rebalances ?? 0, inRange: r.inRange ?? 0, points: points.map((p) => ({ t: p.t, price: p.price, lower: p.lower, upper: p.upper, fees: p.fees })) };
}

export default async function Home() {
  const [pools, strategiesR, vaults, ff, token, contracts] = await Promise.all([getPools(), getStrategies("?points=1&limit=120"), getVaults(), getFeeFunded(), getToken(), getContracts()]);
  const strategies = strategiesR.strategies;
  const byStrategy = new Map(vaults.vaults.map((v) => [v.strategy, v]));
  // the rail: the best strategy of each pair, so one busy pair (or its several fee tiers) does not fill it
  const seen = new Set<string>();
  const rail: Strategy[] = [];
  for (const s of strategies) if (!seen.has(s.pair) && rail.length < 8) (seen.add(s.pair), rail.push(s));
  for (const s of strategies) if (!rail.includes(s) && rail.length < 8) rail.push(s);
  const [sparks, figure] = await Promise.all([getSparks(), story(strategies)]);
  const ticks = new Map([...sparks].map(([id, v]) => [id, v.ticks]));
  // the fee-funded figure is drawn on a real pool's hours: the busiest pool priced in ETH, as a launched token's is
  const ffPool = pools.pools.filter((p) => p.quote.symbol === "WETH" || p.quote.symbol === "ETH").sort((a, b) => Number(b.volume24hUsd) - Number(a.volume24hUsd))[0] ?? pools.pools[0];
  const ffHours: DepthHour[] = ffPool ? (await getPoolHours(ffPool.id, 4)).hours.map((h) => ({ t: h.t, close: h.close, volumeUsd: Number(h.volumeUsd) })) : [];
  const traded = new Map(pools.pools.map((p) => [p.id, p.volume24hUsd]));
  const open = Boolean(contracts?.factory);
  const stats = heroStats(vaults, pools, strategiesR.count ?? strategies.length);
  const heroPools = [...new Set(rail.map((s) => s.pair))].slice(0, 5);
  // the backtest section: the pools with strategies, deepest first
  const lab: LabPool[] = [];
  for (const s of strategies) {
    if (lab.some((l) => l.id === s.pool || l.pair === s.pair) || lab.length >= 5) continue;
    const bt = s.backtests;
    const days = (["7", "30", "90", "180"] as const).filter((d) => bt[d]).map(Number);
    const half = Math.round((Math.pow(1.0001, s.range.half) - 1) * 10_000);
    lab.push({ id: s.pool, pair: s.pair, below: Math.max(60, half), above: Math.max(60, half), days: days.length ? days : [7] });
  }
  const tokenRouter = token.liquidity ?? null;
  const routers = ff.routers.filter((r) => r.stageCode > 0);
  return (
    <>
      <Live kinds={["strategies", "vault"]} every={30_000} />
      <section className="hero" id="hero">
        <div className="hero-media" aria-hidden="true">
          <img className="ph-night" src="/img/hero-night.jpg?v=2" alt="" width={1586} height={992} fetchPriority="high" decoding="async" />
          <img className="ph-day" src="/img/hero-day.jpg?v=2" alt="" width={1586} height={992} decoding="async" />
        </div>
        <div className="hero-shade" aria-hidden="true"></div>
        <div className="hero-copy">
          <div className="eyebrow">Liquidity strategies on Robinhood Chain</div>
          <h1>
            <span>Earn the fees</span> <span>that flow between</span> <em>two banks.</em>
          </h1>
          <p className="lede">
            Ripa puts your deposit inside a price range on the busiest Uniswap pools. Trades pass through, fees collect, and fixed on-chain rules move the range when price reaches a bank.
          </p>
          <div className="cta">
            <Link className="btn pri" href="/strategies">
              See live strategies <Arrow />
            </Link>
            <Link className="btn ghost" href="/practice">
              Try practice mode
            </Link>
          </div>
        </div>
        <div className="hero-stats">
          {stats.map((s) => (
            <div className="hs" key={s.k}>
              <div className="v">{s.v}</div>
              <div className="k">{s.k}</div>
            </div>
          ))}
          <Link className="hero-status" href="/status">
            Status <span aria-hidden="true">→</span>
          </Link>
          {heroPools.length ? (
            <div className="hero-pools mono">
              {heroPools.map((p) => (
                <span key={p}>{p}</span>
              ))}
            </div>
          ) : null}
        </div>
      </section>

      <section className="sec tone" id="how">
        <div className="wrap">
          <div className="sec-head">
            <div className="rv">
              <div className="eyebrow">How it works</div>
              <h2>
                A river needs <em>its banks.</em>
              </h2>
            </div>
            <p className="rv" style={{ ["--d" as string]: ".1s" }}>
              A strategy is a price range. Your money sits between the two banks and earns the trading fees that flow through. Four steps, all of them on chain, shown here on a real pool.
            </p>
          </div>
          <Boundary label="The figure">
            {figure ? (
              <div className="rv" style={{ ["--d" as string]: ".06s" }}>
                <StoryFigure data={figure} />
              </div>
            ) : (
              <ol className="steps-plain rv">
                {STEPS.map((x, i) => (
                  <li key={x.h}><span className="n">{`0${i + 1}`}</span><h3>{x.h}</h3><p>{x.p}</p></li>
                ))}
              </ol>
            )}
          </Boundary>
        </div>
      </section>

      <section className="sec" id="strategies" style={{ paddingTop: 0 }}>
        <Boundary label="The strategies">
          {rail.length ? (
            <Rail
              head={
                <div className="rv">
                  <div className="eyebrow">Live strategies</div>
                  <h2>
                    Ranges on pools that <em>already trade.</em>
                  </h2>
                  <p>Built from on-chain data and refreshed whenever the data changes. Each card says how long a window its numbers cover.</p>
                </div>
              }
            >
              {rail.map((s) => (
                <StrategyCard key={s.id} s={s} vault={byStrategy.get(s.id)} hours={ticks.get(s.pool)} traded={traded.get(s.pool)} open={open} />
              ))}
            </Rail>
          ) : (
            <div className="wrap">
              <div className="strat-head">
                <div className="rv">
                  <div className="eyebrow">Live strategies</div>
                  <h2>
                    Ranges on pools that <em>already trade.</em>
                  </h2>
                </div>
              </div>
              <Warmup want="strategies" pools={pools.pools.length} />
            </div>
          )}
        </Boundary>
      </section>

      {lab.length ? (
        <section className="sec" id="backtest" style={{ paddingTop: 0 }}>
          <div className="wrap">
            <div className="sec-head">
              <div className="rv">
                <div className="eyebrow">Backtest</div>
                <h2>
                  Fees, the loss from price moves, and the result <em>against holding.</em>
                </h2>
              </div>
              <p className="rv" style={{ ["--d" as string]: ".1s" }}>
                Every strategy is tested on real pool history. Pick a pool, drag the two banks, and watch the three numbers move. Practice mode runs the same ranges on live data with a practice balance.
              </p>
            </div>
            <Boundary label="The backtest">
              <BacktestLab pools={lab} />
            </Boundary>
          </div>
        </section>
      ) : null}

      <Plate>
        <div className="plate-txt rv">
          <q>
            Price wanders. <em>The banks hold.</em>
          </q>
          <span>Rules fixed on chain. No owner over the money.</span>
        </div>
      </Plate>

      <section className="sec tone" id="fee-funded">
        <div className="wrap ff">
          <div>
            <div className="rv">
              <div className="eyebrow">Fee-funded liquidity</div>
              <h2>
                Any token can fund <em>its own depth.</em>
              </h2>
            </div>
            <p className="lead rv" style={{ ["--d" as string]: ".08s" }}>
              A token points its creator fees into a Ripa fee router. The router keeps liquidity around the token&apos;s own price, and every trade adds a little more.
            </p>
            <div className="ff-list rv" style={{ ["--d" as string]: ".16s" }}>
              <div className="ff-item"><h3>Point the fees once</h3><p>Name the router as the place creator fees go. While the token is on its launch curve, the router saves.</p></div>
              <div className="ff-item"><h3>Liquidity follows price</h3><p>Once the token has its pool, the savings and every new fee go into a vault that keeps a range around the price.</p></div>
              <div className="ff-item"><h3>It stays in the pool</h3><p>The router has no way to take the money out, so the depth stays where traders need it.</p></div>
            </div>
            <div className="cta rv" style={{ ["--d" as string]: ".2s" }}>
              <Link className="btn ghost" href="/fee-funded">Set it up for a token</Link>
            </div>
          </div>
          <div className="ff-fig rv" style={{ ["--d" as string]: ".12s" }}>
            {ffPool && ffHours.length >= 12 ? <DepthFigure pair={ffPool.pair} quote={`${ffPool.quote.symbol} per ${ffPool.base.symbol}`} hours={ffHours} /> : <div className="fig-wait"><span className="lab">Reading the pool</span><p>The figure is drawn on a real pool&apos;s hours, and appears here once the engine has read half a day of them.</p></div>}
            {routers.length ? (
              <div className="ff-cap">
                <span>Tokens using it<b>{int(routers.length)}</b></span>
                <span>Liquidity added<b>{usdShort(routers.reduce((s, r) => s + Number(r.addedUsd ?? 0), 0))}</b></span>
              </div>
            ) : null}
          </div>
        </div>
      </section>

      <section className="sec" id="ripa">
        <div className="wrap tok">
          <div>
            <div className="rv">
              <div className="eyebrow">The $RIPA token</div>
              <h2>
                $RIPA is the first user <em>of Ripa.</em>
              </h2>
            </div>
            <p className="lead rv" style={{ ["--d" as string]: ".08s" }}>
              Fees from $RIPA trading buy the token back and burn it, and they fund $RIPA&apos;s own liquidity vault. The token runs on the same product everyone else uses.
            </p>
            <div className="cta rv" style={{ ["--d" as string]: ".16s" }}>
              <Link className="btn pri" href="/token">
                {token.token ? "Buy $RIPA" : "About $RIPA"} <Arrow />
              </Link>
              {tokenRouter?.vault ? <Link className="btn ghost" href={`/fee-funded/${token.token}`}>View the vault</Link> : null}
            </div>
          </div>
          <div className="tok-stats rv" style={{ ["--d" as string]: ".12s" }}>
            {token.token ? (
              <>
                {(token.burns ?? 0) > 0 || BigInt(token.sentToDead || "0") > 0n ? (
                  <div className="ts"><div className="k">Burned so far</div><div className="v">{units((BigInt(token.burned || "0") + BigInt(token.sentToDead || "0")).toString(), 18, 0)}</div><div className="s">$RIPA bought back and burned by the pot, plus {units(token.sentToDead ?? "0", 18, 0)} sent to the burn address by the team.</div></div>
                ) : (
                  <div className="ts word"><div className="k">Burned so far</div><div className="v">The first burn <em>is next.</em></div><div className="s">$RIPA is bought back and burned as soon as fees reach the pot.</div></div>
                )}
                {(tokenRouter?.deposits ?? 0) > 0 ? (
                  <div className="ts"><div className="k">Liquidity added so far</div><div className="v">{usdShort(tokenRouter?.addedUsd ?? 0)}</div><div className="s">Paid into $RIPA&apos;s own vault from its trading fees.</div></div>
                ) : (
                  <div className="ts word"><div className="k">Liquidity added so far</div><div className="v">Starts with <em>its pool.</em></div><div className="s">Until $RIPA has its pool, its liquidity fees are saved in its router.</div></div>
                )}
                {tokenRouter?.vault ? (
                  <div className="ts vault">
                    <div>
                      <div className="k">Its own vault</div>
                      <div className="v">{tokenRouter.vault.pair}</div>
                      <div className="s mono" style={{ fontSize: 13 }}>{price(tokenRouter.vault.range.lowerPrice)} to {price(tokenRouter.vault.range.upperPrice)}</div>
                      {tokenRouter.vault.range.inRange ? <div className="inr">In range</div> : null}
                    </div>
                  </div>
                ) : null}
              </>
            ) : (
              <>
                <div className="ts word"><div className="k">Buyback</div><div className="v">Bought back, <em>then burned.</em></div><div className="s">A burn pot buys $RIPA with its fees and calls the token&apos;s own burn. The total supply falls by every burn.</div></div>
                <div className="ts word"><div className="k">Liquidity</div><div className="v">Its own <em>vault.</em></div><div className="s">A fee router adds $RIPA&apos;s fees to liquidity around its price. Nobody can take it out.</div></div>
                <div className="ts soon">
                  <div className="k">Launch</div>
                  <div className="s">$RIPA launches on Robinhood Chain&apos;s launchpad. From then on this shows what has been burned, the liquidity its fees have added and its own vault, read from the chain.</div>
                </div>
              </>
            )}
          </div>
        </div>
      </section>

      <section className="sec tone" id="builders">
        <div className="wrap bld">
          <div>
            <div className="rv">
              <div className="eyebrow">Builders</div>
              <h2>
                Strategies, backtests and vaults <em>in a few lines.</em>
              </h2>
            </div>
            <p className="lead rv" style={{ ["--d" as string]: ".08s" }}>
              The SDK reads every strategy, runs backtests and builds deposits. The MCP server gives the same tools to any AI agent.
            </p>
            <div className="inst rv" style={{ ["--d" as string]: ".16s" }}>
              <div className="cmd"><span className="l">SDK</span><code><i>$</i>npm i ripa-sdk</code><Copy text="npm i ripa-sdk" /></div>
              <div className="cmd"><span className="l">MCP</span><code><i>$</i>npx -y ripa-mcp</code><Copy text="npx -y ripa-mcp" /></div>
            </div>
          </div>
          <div className="code rv" style={{ ["--d" as string]: ".12s" }}>
            <div className="code-h"><span>strategy.ts</span><span>ripa-sdk</span></div>
            <pre dangerouslySetInnerHTML={{ __html: CODE }} />
          </div>
        </div>
      </section>

      <section className="end" id="start">
        <div className="end-media" aria-hidden="true">
          <img className="ph-night" src="/img/hero-night.jpg?v=2" alt="" loading="lazy" decoding="async" />
          <img className="ph-day" src="/img/hero-day.jpg?v=2" alt="" loading="lazy" decoding="async" />
        </div>
        <div className="wrap">
          <h2 className="rv">
            Pick a range. <em>Let the river work.</em>
          </h2>
          <p className="rv" style={{ ["--d" as string]: ".1s" }}>
            Start in practice mode on live pool data, then deposit when the numbers make sense to you. Withdraw any time.
          </p>
          <div className="cta rv" style={{ ["--d" as string]: ".18s" }}>
            <Link className="btn pri" href="/strategies">Open the app <Arrow /></Link>
            <Link className="btn ghost" href="/practice">Try practice mode</Link>
          </div>
        </div>
      </section>
    </>
  );
}

const STEPS = [
  { h: "Deposit", p: "Pick a strategy and deposit into its vault. The vault has no owner over the money, and you can withdraw at any time." },
  { h: "The range", p: "Your deposit sits between two prices, the banks. Every range comes with a plain reason and a backtest on real history." },
  { h: "Fees flow in", p: "Every trade that passes through the range pays a fee. Fees are added back to your position." },
  { h: "Rebalance", p: "When price reaches a bank, fixed rules move the range. Anyone can run a ready rebalance and collect a tip for it." },
];

const CODE = `<span class="a">import</span> { <span class="w">Ripa</span> } <span class="a">from</span> <span class="w">"ripa-sdk"</span>;

<span class="a">const</span> <span class="w">ripa</span> = <span class="a">new</span> <span class="w">Ripa</span>({ engine });

<span class="c">// every live strategy on one pool, best first</span>
<span class="a">const</span> [<span class="w">best</span>] = <span class="a">await</span> ripa.<span class="w">strategies</span>({ pool: <span class="w">"NVDA/USDG"</span> });

<span class="c">// fees, loss from price moves, result against holding</span>
<span class="a">const</span> <span class="w">test</span> = <span class="a">await</span> ripa.<span class="w">backtest</span>(best.id, { days: <span class="w">30</span> });

<span class="c">// transactions the wallet can sign</span>
<span class="a">const</span> <span class="w">txs</span> = <span class="a">await</span> ripa.<span class="w">deposit</span>(best.id, { USDG: <span class="w">"2500"</span> }, { from });`;
