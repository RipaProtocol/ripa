# Fee-funded liquidity

Any token can point its creator fees at a `RipaFeeRouter`. The router turns them into liquidity around the token's own price, in a fee-funded vault only the router can deposit into, and has no way to take it out.

## The stages

1. **On the launch curve.** The token has no pool yet, so the router saves what arrives: it releases its fees from the curve and claims them from the launchpad's fee escrow.
2. **After graduation.** Once the token has its Uniswap v4 pool, the first sweep opens the router's vault there. The vault's price record needs half an hour; then every sweep adds what was saved and every new fee, at most once every 30 minutes and at most a tenth of the pool's ETH depth each time.

The fee-funded vault never swaps, since a launchpad pool can charge a tax on every swap. Holding only ETH, it sits as bids just under the price; once it holds the token too, it places both around the price. It runs the same deviation checks as every vault.

## Setting it up

1. Create a router with `RipaRouterFactory.create(creator)`.
2. Give the router's address as the token's creator fee recipient when launching.
3. Bind it once the token exists: `bindLaunch(token)` for a launchpad token, or `bindV3(pool, token)` / `bindV4(key, token)` for a token that already has a pool.

After that, anyone can call `sweep()`; the engine's keeper does it on a schedule.

## What nobody can do

The router has no owner over the money and no withdraw function. Its creator can bind it to a token, once, and nothing else.
