# Strategies and rules

A strategy is one preset on one pool. Each preset is a fixed rule, the same in the vault contract (`RipaRules.sol`) and in the SDK (`rules.ts`); a test checks that both give the same answer on hundreds of shared cases.

## The presets

| Preset | Half width | Moves when |
|---|---|---|
| Wide | 12 typical hourly moves, between 400 and 6,000 ticks | the price leaves the range |
| Tight | 4 typical hourly moves, between 60 and 2,000 ticks | the price leaves the range |
| Follow the price | 7 typical hourly moves, between 200 and 4,000 ticks | the price drifts a quarter of the range from its middle |
| One sided | 8 typical hourly moves, between 200 and 5,000 ticks, all on one side of the price | the price crosses the whole range, or leaves it far behind |
| Stable pair | 10 to 50 ticks | the price leaves the range |

A tick is a 0.01% step in price. The typical hourly move is the mean change between consecutive hourly average ticks over the last 12 hours, read from the pool's own price record, so ranges widen when the price is wild and tighten when it is calm. Every width is rounded up to the pool's tick spacing.

## When a rebalance runs

A rebalance needs all of these, checked on chain:

1. The preset says the range is out of place.
2. At least 10 minutes have passed since the last one.
3. The price now is within 150 ticks (about 1.5%) of its 30 minute average.

It then places the new range around the 30 minute average, swaps to fit it with a price limit inside the same band, and adds the liquidity back. Anyone can call it and keeps 2% of the fees it collects.

## How strategies are built

The engine reads every swap of every listed pool into hourly rows: volume, fees, the price path and the liquidity in range. A pool's strategies are built as soon as 18 hours of its trading are read (12 to measure how much the price moves, and 6 of test), and rebuilt whenever a new hour of its data closes or more of its past has been read, never on a timer. Each one carries:

- the range the rules would place now, in prices,
- backtests over the last 7 and 30 days (and 90 and 180 once the history reaches that far): the fees earned, the loss from price moves, and the result against holding. A backtest covers what has been read, and says how long that is: a few hours for a pool the engine has only just started on, growing from there,
- a plain reason written from those numbers,
- a score and a rank.

The score is the result against holding a year at the pace of the longest backtest, weighted by how much history backs it (full weight at 30 days) and by the pool's depth (full weight at $250,000 within 2% of the price), plus a little for time in range.

Every version of every strategy is kept. The database refuses to delete or change a version, and a new one is written only when what the strategy says has changed.

## The backtest

The backtester replays the preset hour by hour with a $10,000 deposit: the range from the rules, a rebalance whenever the preset reacts, the pool's fee charged on the rebalance swap, and fees earned in proportion to the vault's share of the liquidity in range for the part of each hour the price spent inside it. It is a model, and past results say nothing certain about future ones.
