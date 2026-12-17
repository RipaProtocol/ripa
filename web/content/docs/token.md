# $RIPA

$RIPA launches on Robinhood Chain's launchpad. Its trading fees are paid in ETH to `RipaSplitter`. The splitter divides every amount by shares fixed when it is deployed:

- to the team's wallet,
- to $RIPA's own fee router, which builds liquidity around its price (see [Fee-funded liquidity](/docs/fee-funded)),
- to `RipaBurnPot`, which buys $RIPA and burns it.

Nobody can change the shares, the router or the pot after deployment. The team's wallet can hand its part to another address in two steps.

## The burn

`RipaBurnPot.burn(minTokensOut)` buys $RIPA with the pot's ETH, on the launch curve while the token trades there and in its v4 pool afterwards, and calls the token's own `burn`. The total supply falls by exactly what was burned; the contract checks it on every burn. Nothing is sent to a dead address. A burn may run at most every 30 minutes and spends at most 1% of the market's ETH depth; anyone may call it.

## What the site shows

The token page reads from the chain: what has been burned, the total supply now, the liquidity its fees have added, and its own vault.
