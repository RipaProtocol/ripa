# SDK

`ripa-sdk` reads every strategy, runs backtests, and builds the transactions for deposits, withdrawals, rebalances and fee routers. It never holds a key and never sends anything: every function that changes something returns unsigned calls for a wallet to sign.

```
npm i ripa-sdk
```

```ts
import { Ripa } from "ripa-sdk";

// reads the public engine; pass { engine } or set RIPA_ENGINE_URL for your own
const ripa = new Ripa();

// every live strategy on one pool, best first
const [best] = await ripa.strategies({ pool: "NVDA/USDG" });

// fees, loss from price moves, result against holding
const test = await ripa.backtest(best.id, { days: 30 });

// transactions the wallet can sign (opening the vault first if nobody has)
const txs = await ripa.deposit(best.id, { USDG: "2500" }, { from: "0xYourWallet" });
```

## What it has

| Area | Functions |
|---|---|
| Engine | `pools`, `pool`, `strategies`, `strategy`, `backtest`, `customBacktest`, `vaults`, `vault`, `wallet`, `feeFunded`, `token`, `status`, `contracts` |
| Transactions | `prepareOpenVault`, `prepareDeposit`, `prepareWithdraw`, `prepareWithdrawOne`, `prepareRebalance`, `prepareCompound`, `prepareCreateRouter`, `prepareBindLaunch`, `prepareBindV3`, `prepareBindV4`, `prepareSweep`, `prepareApprove` |
| Rules | `PRESETS`, `halfWidth`, `placeRange`, `outOfPlace`, `volatility`, the same as the contracts |
| Backtest | `backtest`, `nextRange`, `fillHours` |
| Money | `parseFixed`, `formatFixed`, `quoteShares`, `expectedFees`, `lessBps`, all in bigint raw units |
| Chain | `robinhoodChain`, `CHAIN_ID`, `UNISWAP`, `KNOWN_TOKENS`, `USD_FEEDS`, the ABIs |

Amounts are always bigint raw units; a decimal string is parsed by its digits, never through a float.
