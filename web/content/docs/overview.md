# Overview

Ripa runs ready-made liquidity strategies on Uniswap pools on Robinhood Chain that already trade: stock token pools such as NVDA/USDG, SPY/USDG or TSLA/USDG, WETH/USDG, and any other real pool with volume. A strategy is a price range, two banks, and a fixed rule for moving it. You deposit your own tokens into the strategy's vault, the vault keeps them in that range, and the trading fees that flow through are added back.

Nothing has to be funded first. A pool that trades pays fees from its first block; the first person to deposit into a strategy can open its vault themselves, in one transaction.

## The parts

| Part | What it does |
|---|---|
| Vaults | One per pool and preset. Shares for deposits, withdrawals any time, fees added back, rebalances by fixed on-chain rules |
| Factory | Anyone opens a vault for any real Uniswap v3 or v4 pool with one of the presets |
| Engine | Reads every pool that trades, checks it for fakes, keeps its hourly history, builds and backtests strategies, runs the keeper |
| Fee routers | A token's creator fees turned into liquidity around its own price, for good |
| SDK and MCP | The same data and the same transactions from code or from an AI agent |

## Where to go next

- [Strategies and rules](/docs/strategies) for how a range is chosen and when it moves.
- [Vaults](/docs/vaults) for what the contracts do and what they never do.
- [SDK](/docs/sdk) and [MCP server](/docs/mcp) to build on it.
- [Safety](/docs/safety) for the checks, the tests and the limits.
