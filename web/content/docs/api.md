# Engine API

The engine answers JSON over HTTP, read-only, from its database and memory. Amounts are strings of raw units.

| Route | What it returns |
|---|---|
| `GET /api/pools` | Listed pools (`?all=1` for every pool checked, with the reasons) |
| `GET /api/pools/:id` | One pool |
| `GET /api/pools/:id/history?days=30` | Hourly rows: price path, volume, fees, liquidity |
| `GET /api/presets` | The six presets |
| `GET /api/strategies` | Live strategies, ranked (`?pool=`, `?preset=`, `?points=1`) |
| `GET /api/strategies/:pool/:preset` | One strategy with its pool (`?hourly=1` adds its backtest hour by hour) |
| `GET /api/sparks?hours=96&points=48` | Every listed pool's hourly closes, thinned, for small price lines |
| `GET /api/strategies/:pool/:preset/versions` | Every version it has had |
| `GET /api/backtest?pool=&below=&above=&days=` | Your own banks, in basis points, on real history |
| `GET /api/practice?pool=&preset=&from=` | A strategy's rules since a moment, hour by hour |
| `GET /api/vaults` | Every vault with its value, range and readiness |
| `GET /api/vaults/:address` | One vault and its events |
| `GET /api/wallet/:address` | A wallet's positions, against holding |
| `GET /api/feefunded`, `GET /api/feefunded/:token` | Fee routers and their vaults |
| `GET /api/token` | $RIPA: burned, supply, its liquidity |
| `GET /api/keeper` | The keeper's mode and its recent runs |
| `GET /api/status` | The engine, the keeper and any alert |
| `GET /api/history` | The engine's record: uptime per part by the day, response time and head age by the hour, the keeper's sends per day, the chain covered per day |
| `GET /api/contracts` | The deployed addresses |
| `GET /api/stream` | Server-sent events: swaps, blocks, strategies, vaults, keeper |
