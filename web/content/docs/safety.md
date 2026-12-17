# Safety

## What the contracts never allow

- Anyone but a share's holder (or someone it approved) taking a deposit out. There is no owner, admin function or protocol fee.
- A withdrawal being stopped: no pause, no price check, no waiting time, and no v4 hook that can touch liquidity.
- A rebalance or deposit at a pushed price: both need the price within 150 ticks of its 30 minute average, and swaps stop at that band.

## How it is tested

- Unit tests on a real Uniswap v3 deployment (from its published bytecode) and a local v4 pool manager: deposits in one token or both, withdrawals in one token or both, pausing, rebalancing, sandwiches, inflation attacks, native ETH, hook refusal.
- Fuzzing: a deposit and a withdrawal never return more than was put in.
- Invariants over thousands of random calls (deposits, withdrawals, trades that push the price, time passing, rebalances, compounds, pauses, and a thief): every holder can always withdraw everything, shares always add up, and the thief only ever gets tips from fees.
- The rules on chain and in the SDK agree on shared vectors.
- A rehearsal on a local copy of Robinhood Chain with nothing seeded: a fresh wallet deposits into a real pool's vault, other wallets trade, it earns fees, a rebalance runs, and it withdraws.

## The fake pool filter

A pool is listed only when its contract is the factory's own, neither token imitates USDG, WETH or a stock token (by symbol, name, look-alike letters or decorations), it holds enough within 2% of its price, its price agrees with Chainlink within 5%, its volume is not wash trading, and it pays its liquidity a fee.

## Limits

A v4 vault's price record is its own, written at most every five minutes and moving at most 200 ticks a reading. It is harder to push than a single block, but weaker than a v3 pool's oracle, which every swap writes. Report anything that looks wrong through the project's GitHub.
