# $RIPA

$RIPA launched on Robinhood Chain's launchpad. Its trading fees are paid in ETH to `RipaSplitter`, which divides every amount by shares fixed when it was deployed. Of every fee:

- 70% goes to the team's wallet,
- 10% goes to `RipaFedBurnPot`, which buys $RIPA and burns it,
- 10% goes to $RIPA's own fee router, which builds liquidity around its price (see [Fee-funded liquidity](/docs/fee-funded)),
- 10% goes to the first burn pot, `RipaBurnPot`, and stays there. That pot accepts only a token launched from one set wallet, and $RIPA was launched from another, so it can never buy or burn, and nobody can take its ETH out.

The team's 80% part of the splitter is paid to `RipaPayeeSplit`, which passes 70 of it on to the team's wallet and 10 to `RipaFedBurnPot`. Nobody can change the splitter's shares, the router or either pot. The team's wallet can hand its part to another address in two steps, which would end the 10% burn share.

| Contract | Address |
|---|---|
| $RIPA | `0xa833Df99c2F098d5aa835503d34f15bFCde85685` |
| RipaSplitter | `0x6a3203996b6E26430912892c53f63DBb5161936A` |
| RipaPayeeSplit | `0x7489a0F9bEB7D71B590047D6017B9345f99A503E` |
| RipaFedBurnPot | `0x812581eB7F937414cC4aAE5c3D533BF05cAcD5F8` |
| Fee router | `0x208A93066Fe26a191eA2f331A01073d8A320FBf1` |
| RipaBurnPot (first, holds its ETH) | `0x0DE363ca0596a426FcC8d8126612BBfcfdb29FC6` |

## The burn

`RipaFedBurnPot.burn(minTokensOut)` buys $RIPA with the pot's ETH, on the launch curve while the token trades there and in its v4 pool afterwards, and calls the token's own `burn`. The total supply falls by exactly what was burned; the contract checks it on every burn. Nothing is sent to a dead address. A burn may run at most every 30 minutes and spends at most 1% of the market's ETH depth; anyone may call it.

## What the site shows

The token page reads from the chain: what has been burned, the total supply now, the liquidity its fees have added, and its own vault.
