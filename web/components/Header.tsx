"use client";
// The header every page carries: the logo top left, the menu, then GitHub, X, Buy $RIPA, the wallet and the theme
// switch top right. It sits at the top of the page and scrolls away with it; it never follows the reader down.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { FOOTER, NAV, SITE } from "@/lib/site";
import { GitHubIcon, XIcon } from "./Icons";
import { Logo } from "./Logo";
import { WalletButton } from "./Wallet";

export function Header() {
  const path = usePathname();
  const home = path === "/";
  // the phone menu is open only on the page it was opened on, so a change of page closes it
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = openAt === path;
  const setOpen = (o: boolean) => setOpenAt(o ? path : null);

  useEffect(() => {
    document.documentElement.classList.toggle("menu-open", open);
    if (!open) return;
    // the menu opens under the header, and the header is at the top of the page
    window.scrollTo(0, 0);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenAt(null);
    };
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
      document.documentElement.classList.remove("menu-open");
    };
  }, [open]);

  const toggleTheme = () => {
    const root = document.documentElement;
    const t = root.getAttribute("data-theme") === "light" ? "dark" : "light";
    root.setAttribute("data-theme", t);
    try {
      localStorage.setItem("ripa-theme", t);
    } catch {}
    window.dispatchEvent(new Event("ripa-theme"));
  };

  const cls = `top${open ? " stuck" : ""}${home ? " over" : ""}`;
  return (
    <>
      <header className={cls} id="top">
        <div className="top-in">
          <Link className="brand" href="/" aria-label="Ripa">
            <Logo id="logo" />
          </Link>
          <nav className="nav" aria-label="Sections">
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} aria-current={path === n.href || path.startsWith(n.href + "/") ? "page" : undefined}>
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="top-r">
            <a className="ib" href={SITE.github} aria-label="GitHub" rel="noopener">
              <GitHubIcon />
            </a>
            <a className="ib" href={SITE.x} aria-label="X" rel="noopener">
              <XIcon />
            </a>
            <Link className="buy" href={SITE.buy}>
              Buy $RIPA
            </Link>
            <WalletButton />
            <button className="ib" id="theme" aria-label="Switch theme" onClick={toggleTheme}>
              <svg className="t-sun" viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.5 1.5M17.2 17.2l1.5 1.5M5.3 18.7l1.5-1.5M17.2 6.8l1.5-1.5" />
              </svg>
              <svg className="t-moon" viewBox="0 0 24 24">
                <path d="M20 14.2A8 8 0 0 1 9.8 4a8 8 0 1 0 10.2 10.2Z" />
              </svg>
            </button>
            <button className="ib menu-b" id="menu" aria-label="Menu" aria-expanded={open} aria-controls="sheet" onClick={() => setOpen(!open)}>
              <svg viewBox="0 0 24 24">
                <path className="m-a" d="M4 8.5h16" />
                <path className="m-b" d="M4 15.5h16" />
              </svg>
            </button>
          </div>
        </div>
      </header>
      <div className={`sheet${open ? " open" : ""}`} id="sheet" aria-hidden={!open}>
        <nav aria-label="Menu">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} tabIndex={open ? 0 : -1} aria-current={path === n.href || path.startsWith(n.href + "/") ? "page" : undefined} onClick={() => setOpen(false)}>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="sheet-foot">
          <WalletButton />
          <div className="sheet-links">
            {FOOTER.map((f) => (
              <Link key={f.href} href={f.href} tabIndex={open ? 0 : -1} onClick={() => setOpen(false)}>
                {f.label}
              </Link>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
