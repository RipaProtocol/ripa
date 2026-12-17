"use client";
// The photograph between sections, drifting a little slower than the page as it scrolls (the design's parallax).
// Still with reduced motion.
import { useEffect, useRef, type ReactNode } from "react";

export function Plate({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const imgs = Array.from(el.querySelectorAll("img"));
    let raf = 0;
    const run = () => {
      raf = 0;
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight;
      if (r.bottom < 0 || r.top > vh) return;
      const k = (r.top + r.height / 2 - vh / 2) / vh;
      for (const i of imgs) i.style.transform = `translate3d(0,${(k * -38).toFixed(1)}px,0)`;
    };
    const on = () => {
      if (!raf) raf = requestAnimationFrame(run);
    };
    run();
    window.addEventListener("scroll", on, { passive: true });
    return () => {
      window.removeEventListener("scroll", on);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);
  return (
    <section className="plate" id="plate" ref={ref}>
      <img className="ph-night" src="/img/plate-night.jpg?v=2" alt="" decoding="async" />
      <img className="ph-day" src="/img/plate-day.jpg?v=2" alt="" decoding="async" />
      {children}
    </section>
  );
}
