# ripa-sdk

Typed client for Ripa on Robinhood Chain: real pools, ranked liquidity strategies, backtests on real history, vaults
and fee-funded liquidity, with transactions ready to sign. It never holds a key and never sends anything.

```
npm i ripa-sdk
```

```ts
import { Ripa } from "ripa-sdk";

const ripa = new Ripa(); // the public engine; pass { engine } or set RIPA_ENGINE_URL for your own
const [best] = await ripa.strategies({ pool: "NVDA/USDG" });
const test = await ripa.backtest(best.id, { days: 30 });
const txs = await ripa.deposit(best.id, { USDG: "2500" }, { from: "0xYourWallet" });
```

The strategy rules (`PRESETS`, `halfWidth`, `placeRange`, `outOfPlace`, `volatility`) are the same as the vault
contracts', checked against them on shared vectors. Amounts are bigint raw units everywhere.

MIT licensed. Use at your own risk.
