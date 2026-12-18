# MCP server

`ripa-mcp` gives any AI agent that speaks the Model Context Protocol the same tools as the SDK. It reads; it never signs. Every tool that would change something returns unsigned transactions for the user's own wallet.

```
npx -y ripa-mcp
```

It reads the public engine at `https://ripaprotocol.fun/api/engine`. To read your own engine, set `RIPA_ENGINE_URL`.

## Tools

| Tool | What it does |
|---|---|
| `list_pools` | Listed pools with price, depth, volume and fees |
| `list_strategies` | Live strategies, best first, filtered by pool or kind |
| `get_strategy` | One strategy with its range, backtests and reason |
| `backtest_range` | A backtest of your own banks on a pool's real history |
| `wallet_positions` | A wallet's vault positions against holding |
| `vault_status` | A vault's range, readiness and fees |
| `fee_funded` | Fee-funded liquidity for a token |
| `prepare_deposit` | Unsigned transactions for a deposit |
| `prepare_withdraw` | An unsigned withdrawal |
| `prepare_rebalance` | An unsigned rebalance, for a vault whose rules say it is due |
| `prepare_fee_router` | Unsigned transactions to create and bind a fee router |
