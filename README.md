<img src=".github/readme/masthead.jpg" alt="Ripa. Liquidity between two banks." width="100%">

<p align="center">
  <a href="https://ripaprotocol.fun"><b>ripaprotocol.fun</b></a> &nbsp;·&nbsp;
  <a href="web/content/docs/overview.md">Docs</a> &nbsp;·&nbsp;
  <a href="web/content/docs/api.md">Engine API</a> &nbsp;·&nbsp;
  <a href="packages/sdk">SDK</a> &nbsp;·&nbsp;
  <a href="packages/mcp">MCP</a> &nbsp;·&nbsp;
  <a href="https://x.com/RipaProtocol">@RipaProtocol</a>
</p>

<br>

<table>
<tr>
<td width="33%" valign="top">

**Earn between two banks**<br>
<sub>Deposit into a vault that keeps your tokens inside a price range on a Uniswap pool that already trades. Every swap through the range pays a fee, and the fees go back into your position.</sub>

</td>
<td width="33%" valign="top">

**Every range, ranked**<br>
<sub>The engine reads every pool on Robinhood Chain, drops the fakes, and runs five fixed rules on each real pool against its own hour by hour history. Each strategy is scored against simply holding.</sub>

</td>
<td width="33%" valign="top">

**A token that funds its own depth**<br>
<sub>Any token can send its creator fees to a fee router that turns them into liquidity around its own price. The router has no way to take the money out.</sub>

</td>
</tr>
</table>

Nothing has to be seeded and nothing has to be waited for. Pools that already trade pay fees from the first block, the first depositor can open a strategy's vault in one transaction, and a fresh engine lists the live pools within a minute and has ranked strategies a few minutes later, each one saying how long a window its numbers cover.

<br>

**Contents** &nbsp; [The two banks](#the-two-banks) · [Five rules](#five-rules) · [From a swap to a ranked strategy](#from-a-swap-to-a-ranked-strategy) · [The vaults](#the-vaults) · [Fee-funded liquidity](#fee-funded-liquidity) · [Practice](#practice) · [$RIPA](#ripa) · [For builders](#for-builders) · [What protects a deposit](#what-protects-a-deposit) · [Run it](#run-it) · [Tests](#tests) · [Repository](#repository)

<br>

## The two banks

A concentrated liquidity position only earns while the price is inside its range. Ripa calls the two ends of that range the banks. Narrow banks earn more per dollar while the price stays between them; wide banks earn less but leave the water less often. Every Ripa strategy is a precise answer to where the banks go, when they move, and how that would have worked out on the pool's real trading.

<img src=".github/readme/replay.png" alt="A real strategy replayed hour by hour" width="100%">

<sub>From the site: a $10,000 deposit replayed on MU/USDG's real trading over four days. The banks, the fees each hour, the one rebalance when the price reached the upper bank, and the four steps of the product lighting up as the replay reaches them.</sub>

Every number a strategy shows comes from the same three parts, all measured against keeping the two tokens in a wallet:

| Part | What it is |
|---|---|
| Fees earned | The vault's share of the liquidity in range, times the fees the pool really paid, for the part of each hour the price spent between the banks |
| Loss from price moves | What the position lost against holding because the pool sold the rising token on the way up and bought the falling one on the way down |
| Result against holding | The two together. The number the ranking is built on |

<br>

## Five rules

A strategy is one rule on one pool. Each rule lives twice, in the vault contract (`RipaRules.sol`) and in the SDK (`rules.ts`), and a test holds both to the same answer on hundreds of shared cases.

| Rule | Half width of the range | Moves when |
|---|---|---|
| **Wide** | 12 typical hourly moves, 400 to 6,000 ticks | the price leaves the range |
| **Tight** | 4 typical hourly moves, 60 to 2,000 ticks | the price leaves the range |
| **Follow the price** | 7 typical hourly moves, 200 to 4,000 ticks | the price drifts a quarter of the range from its middle |
| **One sided** | 8 typical hourly moves, 200 to 5,000 ticks, all on one side | the price crosses the whole range, or leaves it far behind |
| **Stable pair** | 10 to 50 ticks | the price leaves the range |

A tick is a 0.01% step in price. The typical hourly move is the mean change between consecutive hourly average ticks over the last 12 hours, read from the pool's own price record, so ranges widen when the market is wild and tighten when it is calm. Widths round up to the pool's tick spacing.

A rebalance runs only when every condition holds on chain:

1. The rule says the range is out of place.
2. At least 10 minutes have passed since the last one.
3. The price now is within 150 ticks, about 1.5%, of its 30 minute average.

The new range is placed around the 30 minute average, the swap that fits it carries a price limit inside the same band, and the liquidity goes back in. Anyone can call it. The caller keeps 2% of the fees the rebalance collects, paid only from fees, never from deposits.

<br>

## From a swap to a ranked strategy

```mermaid
flowchart LR
    chain[("Robinhood Chain<br/>every v2, v3 and v4 pool")] --> census{"Listing checks"}
    census -- "fake, thin or unsafe" --> out["Kept with its reasons<br/>/api/pools?all=1"]
    census -- "real and trading" --> hours["Hourly rows<br/>price path, volume,<br/>fees, liquidity in range"]
    hours --> rules["Five rules<br/>range and reaction"]
    rules --> test["Backtest<br/>hour by hour,<br/>$10,000 deposit"]
    test --> score["Score and rank"]
    score --> versions[("Every version kept<br/>never edited")]
    score --> api["Engine API<br/>and live feed"]
    api --> site["ripaprotocol.fun"]
    api --> sdk["ripa-sdk"]
    api --> mcp["ripa-mcp"]
    api --> keeper["Keeper<br/>rebalance, compound, sweep"]
    keeper --> vaults[["Vaults on chain"]]
```

**The listing checks.** A pool is listed only when it passes all of them, and the ones that fail stay in the database with the reason written down:

| Check | Refused when |
|---|---|
| Real tokens | a token cannot be read, or copies the symbol of a known token from another address |
| A real price | neither side has a dollar price, or the pool's price sits too far from the Chainlink price |
| Depth | too little liquidity near the price to fill a deposit |
| Fees | the pool pays nothing to liquidity providers |
| Hooks | a v4 hook can act when liquidity is added or removed |
| Honest volume | a day's volume runs over 200 times the depth, or most swaps undo themselves in the same transaction |

**The score.** The result against holding, carried to a year at the pace of the longest backtest, weighted by how much history backs it (full weight at 30 days) and by the pool's depth (full weight at $250,000 within 2% of the price), plus a little for time in range. Backtests run over 7 and 30 days, and 90 and 180 once the history reaches that far. A pool's strategies are first built once 18 hours of its trading are read and rebuilt whenever a new hour closes, never on a timer.

<img src=".github/readme/strategies.png" alt="The ranked strategy table" width="100%">

<sub>From the site: every live strategy in one table, sortable by fees, price moves, result against holding, time in range and volume.</sub>

<br>

## The vaults

One vault per pool and rule. `RipaVaultV3` sits on a v3 pool, `RipaVaultV4` on a v4 pool with native ETH included, both built on `RipaVault`, and `RipaFactory` opens them. Anyone may open one, so the first depositor never waits for anybody.

```mermaid
sequenceDiagram
    autonumber
    actor You
    participant V as Vault
    participant P as Uniswap pool
    You->>V: deposit(amount0, amount1, minShares, receiver)
    V->>V: price within 150 ticks of its 30 minute average?
    V->>P: collect fees, measure value
    V->>P: swap the part that does not fit the range
    V->>P: add liquidity between the banks
    V->>V: measure again, mint shares for the value added
    V-->>You: shares
    Note over You,P: withdraw(shares, ...) has no pause, no price check and no wait
```

| Contract | Role |
|---|---|
| `RipaVault` | Shares, deposit, withdraw, withdrawOne, rebalance, compound, readiness |
| `RipaVaultV3` / `RipaVaultV4` | The pool adapters. The v4 vault keeps its own price record, since a v4 pool keeps none |
| `RipaFactory` / `RipaDeployers` | Open one vault per pool and rule, check the pool is Uniswap's own, refuse unsafe hooks |
| `RipaRules` | The five rules, identical to the SDK |
| `RipaFeeRouter` / `RipaRouterFactory` | Fee-funded liquidity for any token |
| `RipaSplitter` / `RipaBurnPot` | $RIPA's fees and its burn |

The depositor pays for its own fitting swap, never the other holders. Both measurements use the 30 minute average price, and a fixed virtual share and value make a first-deposit inflation attack cost more than it can take.

<br>

## Fee-funded liquidity

<table>
<tr>
<td width="52%" valign="top">

A token points its creator fees at a `RipaFeeRouter` once, at launch. From then on the depth under it grows with every trade.

```mermaid
stateDiagram-v2
    direction TB
    [*] --> Saving: fees arrive on the launch curve
    Saving --> Bids: token graduates to its v4 pool
    Bids --> BothSides: the vault holds the token too
    BothSides --> BothSides: every sweep adds what came in
```

The router saves while the token is on its launch curve, opens its vault once the token has a pool, and from then on adds what was saved and every new fee, at most every 30 minutes and at most a tenth of the pool's ETH depth each time. The vault never swaps, because a launchpad pool can tax every swap. Holding only ETH it sits as bids just under the price; once it holds the token too, it places both sides.

The router has no owner over the money and no withdraw function. Its creator can bind it to one token, once.

</td>
<td width="48%" valign="top">

<img src=".github/readme/fee-funded.png" alt="Fee-funded liquidity drawn on a real pool" width="100%">

</td>
</tr>
</table>

```
RipaRouterFactory.create(creator)      give the router as the creator fee recipient at launch
router.bindLaunch(token)               or bindV3(pool, token) / bindV4(key, token) for a token that already trades
router.sweep()                         anyone, any time; the keeper runs it on a schedule
```

<br>

## Practice

Any rule on any listed pool, run on the pool's real trading with a practice balance and a start time you pick. The fees the pool really paid, the loss the price really caused, the same rules the vaults run. No wallet needed.

<img src=".github/readme/practice.png" alt="Practice mode on WETH/USDG" width="100%">

<br>

## $RIPA

$RIPA launches on Robinhood Chain's launchpad. Its trading fees are paid in ETH to `RipaSplitter`, which passes every amount on by shares fixed at deployment. The fees buy $RIPA back and burn it, and build liquidity around its price through $RIPA's own fee router. Nobody can change the shares, the router or the pot afterwards.

`RipaBurnPot.burn(minTokensOut)` buys $RIPA with the pot's ETH and calls the token's own `burn`, so the total supply falls by exactly what was burned, checked on every call. Nothing is sent to a dead address. A burn may run at most every 30 minutes, spends at most 1% of the market's ETH depth, and anyone may call it.

<br>

## For builders

Everything the site shows is open to code. The SDK and the MCP server read the engine and build transactions; neither ever holds a key or sends anything.

```ts
import { Ripa } from "ripa-sdk";

const ripa = new Ripa();                                               // the public engine, or { engine } for your own

const [best] = await ripa.strategies({ pool: "NVDA/USDG" });          // live strategies on one pool, best first
const test = await ripa.backtest(best.id, { days: 30 });               // fees, loss from price moves, result against holding
const mine = await ripa.customBacktest(best.pool, { below: 400, above: 400, days: 7 });   // your own banks, in basis points
const txs = await ripa.deposit(best.id, { USDG: "2500" }, { from: "0xYourWallet" });           // unsigned, ready for a wallet
```

<details>
<summary><b>The MCP server</b>, the same tools for any AI agent</summary>

<br>

```json
{
  "mcpServers": {
    "ripa": { "command": "npx", "args": ["-y", "ripa-mcp"] }
  }
}
```

| Tool | What it does |
|---|---|
| `list_pools` | Listed pools with price, depth, volume and fees |
| `list_strategies` | Live strategies, best first, by pool or rule |
| `get_strategy` | One strategy with its range, backtests and reason |
| `backtest_range` | Your own banks on a pool's real history |
| `wallet_positions` | A wallet's vault positions against holding |
| `vault_status` | A vault's range, readiness and fees |
| `fee_funded` | Fee-funded liquidity for a token |
| `prepare_deposit` · `prepare_withdraw` · `prepare_rebalance` · `prepare_fee_router` | Unsigned transactions for the user's own wallet |

</details>

<details>
<summary><b>The engine API</b>, read-only JSON and a live feed</summary>

<br>

| Route | Returns |
|---|---|
| `GET /api/pools` | Listed pools, or every pool checked with its reasons (`?all=1`) |
| `GET /api/pools/:id/history?days=30` | Hourly rows: price path, volume, fees, liquidity |
| `GET /api/strategies` | Live strategies, ranked (`?pool=`, `?preset=`) |
| `GET /api/strategies/:pool/:preset` | One strategy, with its backtest hour by hour (`?hourly=1`) |
| `GET /api/strategies/:pool/:preset/versions` | Every version it has had |
| `GET /api/backtest?pool=&below=&above=&days=` | Your own banks on real history |
| `GET /api/practice?pool=&preset=&from=` | A rule since a moment, hour by hour |
| `GET /api/vaults` · `/api/vaults/:address` | Vaults with value, range, readiness and events |
| `GET /api/wallet/:address` | A wallet's positions against holding |
| `GET /api/feefunded/:token` | A token's fee router and its vault |
| `GET /api/stream` | Server-sent events: swaps, blocks, strategies, vaults, keeper |

All routes are in [`web/content/docs/api.md`](web/content/docs/api.md). Amounts are strings of raw units, and every money calculation in the SDK and the engine runs in bigint raw units, never through a float.

</details>

<br>

## What protects a deposit

| Risk | What stops it |
|---|---|
| Someone takes a deposit out | Only a share's holder, or an address it approved, can withdraw. There is no owner, admin function or protocol fee |
| Deposits get frozen | `withdraw` has no pause, no price check and no waiting time. The guardian can only pause new deposits |
| A rebalance at a pushed price | Rebalances and deposits run only within 150 ticks of the 30 minute average, and the fitting swap carries a price limit inside that band |
| A first-deposit inflation attack | A fixed virtual share and value make it cost more than it can take |
| A hostile v4 hook | The factory refuses any pool whose hook can act on adding or removing liquidity |
| A rebalance spammed for the tip | At least 10 minutes between rebalances, and the tip is 2% of fees only |
| A fake pool in the ranking | The listing checks above, with every refusal kept and explained |

The contracts are tested with unit tests, fuzzing, invariants over thousands of random calls, and fork tests against the live chain. Full detail in [`web/content/docs/safety.md`](web/content/docs/safety.md).

<br>

## Run it

```bash
npm install
scripts/dev.sh            # the engine reading Robinhood Chain (read-only) and the site on http://127.0.0.1:3500
scripts/dev.sh fork       # a local fork with the contracts deployed and the keeper sending to the fork only
```

The engine on its own: `cd engine && npx tsx src/main.ts` after `npm run build -w packages/sdk`. Settings are environment variables, all in `engine/src/config.ts`. With none set it reads the public node, sends nothing, and serves on port 8790. The keeper only ever sends with a key and an explicit switch on its host.

## Tests

```bash
npm test                                          # word check, SDK, MCP, engine, site
cd contracts && forge test                        # contracts; fork tests run when RPC_URL is set
cd engine && npx tsx scripts/rehearsal.ts         # the whole system on a local fork, nothing seeded
```

| Suite | Tests |
|---|---|
| Contracts (unit, fuzz, invariant) | 37, plus fork tests against the live chain |
| Engine | 34 |
| SDK | 19 |
| Site | 13 |
| MCP | 4 |
| Copy and word check | 4 |
| Fork rehearsal | 24 steps, nothing seeded |

## Repository

```
contracts/          Foundry: vaults (v3 and v4), factory, rules, fee routers, splitter, burn pot, deploy scripts, tests
engine/             Node and TypeScript: pool census, hourly history, strategies, backtests, keeper, API, live feed (SQLite)
packages/sdk/       ripa-sdk: the engine from code, the rules, the backtester, transactions ready to sign
packages/mcp/       ripa-mcp: the same as tools for AI agents
web/                Next.js: the site, practice mode and the docs
scripts/            the dev runner, the read-only proxy for forks, the ABI sync, the word check
```

<br>

<sub>Ripa is experimental software, used entirely at your own risk. A liquidity position can lose value against simply holding, tokens can lose all of their value, and a backtest is a model of the past that promises nothing about the future. Nothing here is financial advice. MIT licensed.</sub>
