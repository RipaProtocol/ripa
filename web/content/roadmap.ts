// The Ripa roadmap: ten phases, each built in four stages. Plain words, no dates; a phase moves to the changelog the
// day it ships.
export interface Phase {
  name: string;
  /** the part of the name set in italics */
  em?: string;
  line: string;
  stages: [string, string, string, string];
}

export const PHASES: Phase[] = [
  {
    name: "Market-hours ranges for",
    em: "stock pools",
    line: "Stock-token pools trade around a market that closes at night and over the weekend. Their ranges learn when that market moves.",
    stages: [
      "Mark every stock-token pool and read its trading around the US open, the close, nights and weekends",
      "Learn each pool's own price gaps by hour of the week from its history",
      "A rule that widens the range before the open, the close and weekends, and tightens it during the session",
      "Backtest against the same pool without market hours, then a live strategy with an hour-of-week chart",
    ],
  },
  {
    name: "Ranges that follow",
    em: "volatility",
    line: "Range width set by how much the pool is really moving: tighter when it is calm, wider when it is wild.",
    stages: [
      "Hourly realised volatility for every pool, kept in the engine",
      "A width rule that turns volatility into range width, with limits on how tight or wide it can go",
      "The keeper resizes the range on chain when volatility moves past a set band",
      "A live volatility line on each strategy page, with the reason for the current width",
    ],
  },
  {
    name: "The forward",
    em: "test",
    line: "Not one backtest but a thousand possible futures, built from the pool's own history.",
    stages: [
      "A price path generator built from the pool's own hourly moves, big jumps included",
      "Run 1,000 paths through each strategy's real rules, fees, rebalances and loss",
      "An outcome spread against holding, worst 10%, middle and best 10%, on every strategy",
      "In practice mode too, so any amount and rule gets its own spread",
    ],
  },
  {
    name: "The Range",
    em: "Lab",
    line: "Build your own rule, test it on real history, and publish it as a live vault ranked next to ours.",
    stages: [
      "A rule builder in the browser for width, rebalance trigger, one sided or both, and compounding",
      "A live backtest on the real pool history that answers as you change the rule",
      "Publish the rule as a live ownerless vault, with the rule stored on chain",
      "Published rules ranked next to the built-in strategies, with their own page and version history",
    ],
  },
  {
    name: "Index",
    em: "vaults",
    line: "One deposit spread across the best ranked strategies, moving with the ranking.",
    stages: [
      "One vault contract that holds shares of several strategy vaults",
      "Weights set by the ranking score, with a cap per strategy",
      "The keeper moves money between strategies as the ranking changes, on a set schedule",
      "An index page with the live mix, every move and the result against holding",
    ],
  },
  {
    name: "The loss",
    em: "guard",
    line: "An optional rule that steps out of a breakout into one token and steps back in once the price settles.",
    stages: [
      "A breakout signal from the pool's price and volatility",
      "The vault moves to a single token on a breakout and re-enters once the price settles",
      "Exit and re-entry backtested on every pool, with and without the guard",
      "Every guard move drawn on the strategy chart next to what would have happened without it",
    ],
  },
  {
    name: "A verified",
    em: "track record",
    line: "Every number on the site rebuilt from the chain and fingerprinted on chain every day, so anyone can check it.",
    stages: [
      "Every vault's hourly state rebuilt from chain events only",
      "A daily fingerprint of all vault states, published on chain",
      "One SDK command that recomputes any vault and checks it against the fingerprint",
      "A verified mark on every strategy and vault page, linking to the proof",
    ],
  },
  {
    name: "Deposit in",
    em: "one signature",
    line: "No approve step and no wrapping. Sign once and the deposit is in.",
    stages: [
      "Signed deposits instead of a separate approve step",
      "ETH straight in for WETH vaults, with no wrap step",
      "The keeper bundles signed deposits into one transaction",
      "A deposit flow with one click, one signature and a receipt with the transaction",
    ],
  },
  {
    name: "A liquidity ladder for",
    em: "fee-funded tokens",
    line: "A token's fee-funded liquidity spread over stacked ranges, so the market stays deep when the price moves.",
    stages: [
      "Fee-funded liquidity spread over several stacked ranges around the price",
      "Each step refilled from new fees",
      "The ladder shifts as the price moves, so depth follows the market",
      "A live depth curve on each token's fee-funded page",
    ],
  },
  {
    name: "The open",
    em: "keeper",
    line: "Anyone can run the keeper and be paid for the work, with the Ripa keeper as one of many.",
    stages: [
      "A keeper package anyone can run with one command",
      "Tips paid on chain to whichever keeper acts first, with no permission needed",
      "A live keeper page with every keeper, what it did and how fast",
      "The Ripa keeper runs as one of them, on the same rules as everyone else",
    ],
  },
];
