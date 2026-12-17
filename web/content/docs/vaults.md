# Vaults

Each vault holds one strategy on one Uniswap pool: `RipaVaultV3` on a v3 pool, `RipaVaultV4` on a v4 pool (native ETH included). Both share `RipaVault`, and `RipaFactory` opens them.

## Deposit

`deposit(amount0, amount1, minShares, receiver)` takes either token or both. The vault collects its fees first, measures its value, takes the tokens, swaps part of them to fit the range if needed, adds them, and measures again. Shares are minted for the value the deposit added, both measurements at the pool's 30 minute average price. The depositor pays for its own swap, never the other holders.

A deposit runs only while the price now is within 150 ticks of its 30 minute average. A fixed virtual share and value make a first-deposit inflation attack cost more than it can take.

## Withdraw

`withdraw(shares, min0, min1, receiver, owner)` pays the holder's share of every token the vault holds and of its position. It has no pause, no price check and no waiting time. `withdrawOne(shares, want0, minOut, receiver, owner)` sells the other side in the pool; when that swap cannot fill, `withdraw` always can.

## Keeping the position

- `rebalance()` runs when the rules say so (see [Strategies and rules](/docs/strategies)). Anyone may call it.
- `compound()` collects the fees and adds them, and anything idle, to the range without swapping. Anyone may call it.
- `readiness()` says whether a rebalance would run now, why not, and the range it would place.

The caller of a rebalance or a compound keeps 2% of the fees it collects. That tip comes only from fees, never from deposits.

## The guardian

The factory names a guardian, which can pause new deposits into a vault and hand its role over in two steps. That is all: it cannot move funds, change a rule or stop a withdrawal.

## v4 pools

A v4 pool keeps no price record, so a v4 vault keeps its own: a reading at most every five minutes, written by every deposit, withdrawal, rebalance and compound and by anyone through `record()`, each reading at most 200 ticks from the one before. A v4 pool whose hook can act on adding or removing liquidity is refused by the factory, so no hook can ever stand between a holder and a withdrawal.

## Opening a vault

`createV3(pool, preset)` and `createV4(key, preset)` open the vault for a pool and preset, one each. The factory checks that a v3 pool is Uniswap's own (its factory lists it) and that a v4 pool is initialized. Anyone may open one, so the first depositor never waits for anybody.
