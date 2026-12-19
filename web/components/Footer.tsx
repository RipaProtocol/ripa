import Link from "next/link";
import { SITE } from "@/lib/site";
import { Logo } from "./Logo";

export function Footer() {
  return (
    <footer>
      <div className="wrap">
        <div className="foot-in">
          <div>
            <Link className="brand" href="/" aria-label="Ripa">
              <Logo />
            </Link>
            <p className="foot-tag">Liquidity between <em>two banks,</em> on Robinhood Chain.</p>
          </div>
          <nav className="foot-cols" aria-label="Footer">
            <div>
              <span className="lab">The app</span>
              <Link href="/strategies">Strategies</Link>
              <Link href="/pools">Pools</Link>
              <Link href="/practice">Practice</Link>
              <Link href="/portfolio">Portfolio</Link>
            </div>
            <div>
              <span className="lab">More</span>
              <Link href="/fee-funded">Fee-funded liquidity</Link>
              <Link href="/token">$RIPA</Link>
              <Link href="/docs">Docs</Link>
              <Link href="/status">Status</Link>
            </div>
            <div>
              <span className="lab">Elsewhere</span>
              <a href={SITE.github} rel="noopener">GitHub</a>
              <a href={SITE.x} rel="noopener">X</a>
              <Link href="/changelog">Changelog</Link>
              <Link href="/own-risk">Own risk</Link>
            </div>
          </nav>
        </div>
        <div className="risk">
          <p>
            Ripa is software you use at your own risk. Liquidity positions can lose value against simply holding, tokens can lose all of their value, and past results do not promise future ones. Nothing on this site is financial advice. <Link href="/own-risk">Read the own risk page.</Link>
          </p>
          <span className="mono">Built on Robinhood Chain</span>
        </div>
      </div>
    </footer>
  );
}
