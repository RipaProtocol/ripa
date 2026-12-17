"use client";
// The strategy rail's arrow buttons, scrolling one card at a time.
import { useEffect, useRef, useState, type ReactNode } from "react";

export function Rail({ head, children }: { head: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [state, setState] = useState({ prev: true, next: false });
  useEffect(() => {
    const r = ref.current;
    if (!r) return;
    const on = () => setState({ prev: r.scrollLeft < 8, next: r.scrollLeft > r.scrollWidth - r.clientWidth - 8 });
    on();
    r.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    return () => {
      r.removeEventListener("scroll", on);
      window.removeEventListener("resize", on);
    };
  }, []);
  const step = (d: number) => {
    const r = ref.current;
    const c = r?.querySelector(".card");
    if (!r || !c) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    r.scrollBy({ left: d * (c.getBoundingClientRect().width + 20), behavior: reduce ? "auto" : "smooth" });
  };
  return (
    <>
      <div className="wrap">
        <div className="strat-head">
          {head}
          <div className="arrows rv" style={{ ["--d" as string]: ".1s" }}>
            <button aria-label="Previous strategies" disabled={state.prev} onClick={() => step(-1)}>
              <svg viewBox="0 0 18 18"><path d="M15 9H3M7 4L2.5 9 7 14" /></svg>
            </button>
            <button aria-label="More strategies" disabled={state.next} onClick={() => step(1)}>
              <svg viewBox="0 0 18 18"><path d="M3 9h12M11 4l4.5 5-4.5 5" /></svg>
            </button>
          </div>
        </div>
      </div>
      <div className="rail rv" ref={ref} tabIndex={0} aria-label="Strategy cards">
        {children}
      </div>
    </>
  );
}
