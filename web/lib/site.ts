// The site's own settings and its menus, shared by server and client (a plain module neither side owns).
export const SITE = {
  name: "Ripa",
  title: "Ripa. Liquidity between two banks.",
  description: "Ready-made liquidity strategies on the busiest Uniswap pools on Robinhood Chain. Your deposit sits between two banks and earns the fees that flow through.",
  url: process.env.NEXT_PUBLIC_SITE_URL || "http://127.0.0.1:3500",
  github: process.env.NEXT_PUBLIC_GITHUB_URL || "https://github.com/RipaProtocol/ripa",
  x: process.env.NEXT_PUBLIC_X_URL || "https://x.com/RipaProtocol",
  buy: process.env.NEXT_PUBLIC_BUY_URL || "/token",
};

export const NAV = [
  { href: "/strategies", label: "Strategies" },
  { href: "/pools", label: "Pools" },
  { href: "/practice", label: "Practice" },
  { href: "/portfolio", label: "Portfolio" },
  { href: "/fee-funded", label: "Fee-funded liquidity" },
  { href: "/token", label: "$RIPA" },
  { href: "/docs", label: "Builders" },
];

export const FOOTER = [
  { href: "/docs", label: "Docs" },
  { href: "/roadmap", label: "Roadmap" },
  { href: "/status", label: "Status" },
  { href: "/changelog", label: "Changelog" },
  { href: "/own-risk", label: "Own risk" },
];
