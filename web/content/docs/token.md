# $RIPA

$RIPA launched on Robinhood Chain's launchpad. Its trading fees are paid in ETH to `RipaSplitter`, which passes every amount on by shares fixed when it was deployed. The fees do two things:

- they buy $RIPA back and burn it, through `RipaFedBurnPot`,
- they build liquidity around $RIPA's price, through its own fee router (see [Fee-funded liquidity](/docs/fee-funded)).

`RipaPayeeSplit` sits between the splitter and the burn pot: it receives ETH from the splitter and passes it on, the burn pot's part included. Nobody can change the splitter's shares, the router or either pot.

The first burn pot, `RipaBurnPot`, accepts only a token launched from one set wallet, and $RIPA was launched from another. It can never buy or burn, and nobody can take out the ETH it holds. `RipaFedBurnPot` does the burning instead.

| Contract | Address |
|---|---|
| $RIPA | `0xa833Df99c2F098d5aa835503d34f15bFCde85685` |
| RipaSplitter | `0x6a3203996b6E26430912892c53f63DBb5161936A` |
| RipaPayeeSplit | `0x7489a0F9bEB7D71B590047D6017B9345f99A503E` |
| RipaFedBurnPot | `0x812581eB7F937414cC4aAE5c3D533BF05cAcD5F8` |
| Fee router | `0x208A93066Fe26a191eA2f331A01073d8A320FBf1` |
| RipaBurnPot (first, holds its ETH) | `0x0DE363ca0596a426FcC8d8126612BBfcfdb29FC6` |

The [token page](/token#verify) lists the live contracts with a link to each on the Robinhood Chain explorer.

## The burn

`RipaFedBurnPot.burn(minTokensOut)` buys $RIPA with the pot's ETH, on the launch curve while the token trades there and in its v4 pool afterwards, and calls the token's own `burn`. The total supply falls by exactly what was burned; the contract checks it on every burn. Nothing is sent to a dead address. A burn may run at most every 30 minutes and spends at most 1% of the market's ETH depth; anyone may call it.

## What the site shows

The token page reads from the chain: what has been burned, the total supply now, the liquidity its fees have added, and its own vault.
