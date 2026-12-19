// Every release of Ripa, newest first, in the words of someone using it. Written from the history of the public
// repository: each entry names the commits it covers, and a release is added here in the same commit that ships it.
export interface Release {
  /** the day it went live (UTC), as YYYY-MM-DD */
  date: string;
  title: string;
  changes: string[];
  /** the commits on main this entry covers, oldest first; the newest entry is the commit that adds it */
  commits: string[];
}

export const RELEASES: Release[] = [
  {
    date: "2026-12-19",
    title: "The Ripa roadmap",
    changes: [
      "A roadmap page with ten phases, each built in four stages, from market-hours ranges for stock pools to an open keeper anyone can run.",
      "Each phase has its own drawing of what it does, and the roadmap is linked from the foot of every page.",
    ],
    commits: [],
  },
  {
    date: "2026-12-19",
    title: "A status page with a record, this changelog, and contracts to check",
    changes: [
      "The status page now keeps a record: how much of each day every part of the engine ran on time over the last 30 days, how fast the engine answers and how far it is behind the chain by the hour, what the keeper sent on chain each day with a link to every transaction, and how much of the chain has been read per day.",
      "The token page lists every live $RIPA contract with its address and a link to the Robinhood Chain explorer.",
      "The keeper sends a v4 vault's price record once the vault's five-minute gap has passed on chain, and every keeper transaction has a gas floor.",
      "The $RIPA docs say plainly what each contract does, with the addresses to check.",
      "This changelog.",
    ],
    commits: [],
  },
  {
    date: "2026-12-18",
    title: "$RIPA's burn is live",
    changes: [
      "$RIPA's burn pot buys the token back with its fees and burns it with the token's own burn, so the total supply falls.",
      "The token page counts down to the next burn.",
      "Burned so far also counts the tokens the team sent to the burn address, shown apart from the pot's burns.",
    ],
    commits: ["34f9645", "b460d76", "5577b02", "9a5002e"],
  },
  {
    date: "2026-12-18",
    title: "Easier deposits",
    changes: [
      "A deposit into a WETH vault wraps the ETH your wallet is short, in the same flow.",
      "Deposits are sent with more gas room, so one does not run out when the pool moves.",
      "A newly opened v4 vault says when its deposits open instead of showing a raw error.",
    ],
    commits: ["5b2ade3", "35c3da1"],
  },
  {
    date: "2026-12-18",
    title: "SDK and MCP work with no setup",
    changes: [
      "The SDK and the MCP server read the public engine by default.",
      "Practice opens on the highest ranked strategy.",
      "Pools with a fee close to zero stay out of the lists.",
    ],
    commits: ["4ae51fe", "ecce1c4"],
  },
  {
    date: "2026-12-18",
    title: "ripaprotocol.fun",
    changes: ["The site lives at ripaprotocol.fun.", "The deploy scripts run on the older bash that macOS ships with."],
    commits: ["3633dad", "d2899da", "cf60964", "8f6cf26"],
  },
  {
    date: "2026-12-17",
    title: "Ripa is public",
    changes: [
      "Ready-made liquidity strategies on the busiest Uniswap pools on Robinhood Chain, each with its rules, its reason and a backtest on real history.",
      "Vaults that hold a deposit inside a range and move it by fixed on-chain rules.",
      "Practice mode, a portfolio, and fee-funded liquidity for any token.",
      "An SDK, an MCP server and an open engine API for builders.",
    ],
    commits: ["8b2e13e"],
  },
];
