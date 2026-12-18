# ripa-mcp

An MCP server for Ripa on Robinhood Chain. It gives an AI agent the real pools, the ranked strategies and their
backtests, a wallet's positions, vaults and fee-funded liquidity, and prepares unsigned transactions for deposits,
withdrawals, rebalances and fee routers. It never signs or sends anything.

```
npx -y ripa-mcp
```

It reads the public engine at https://ripaprotocol.fun/api/engine. To read your own, set `RIPA_ENGINE_URL`.

Tools: `list_pools`, `list_strategies`, `get_strategy`, `backtest_range`, `wallet_positions`, `vault_status`,
`fee_funded`, `prepare_deposit`, `prepare_withdraw`, `prepare_rebalance`, `prepare_fee_router`.

MIT licensed. Use at your own risk.
