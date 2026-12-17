// The docs pages, read from content/docs at request time (the files ship with the site).
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

export const DOCS = [
  { slug: "overview", title: "Overview" },
  { slug: "strategies", title: "Strategies and rules" },
  { slug: "vaults", title: "Vaults" },
  { slug: "fee-funded", title: "Fee-funded liquidity" },
  { slug: "token", title: "$RIPA" },
  { slug: "sdk", title: "SDK" },
  { slug: "mcp", title: "MCP server" },
  { slug: "api", title: "Engine API" },
  { slug: "safety", title: "Safety" },
] as const;

export function readDoc(slug: string): string | null {
  if (!DOCS.some((d) => d.slug === slug)) return null;
  const p = join(process.cwd(), "content", "docs", `${slug}.md`);
  return existsSync(p) ? readFileSync(p, "utf8") : null;
}
