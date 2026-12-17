"use client";
// Sections rise into place as they enter the screen (.rv elements get .in), as the design does. Nothing is ever left
// hidden waiting for it: an element is only held back while the page is being shown and the browser can tell when it
// scrolls into view, and anything still waiting two seconds after it should have appeared is simply shown. With
// reduced motion, or without IntersectionObserver, everything is shown from the start.
import { usePathname } from "next/navigation";
import { useEffect } from "react";

export function Reveal() {
  const path = usePathname();
  useEffect(() => {
    const root = document.documentElement;
    const showAll = () => document.querySelectorAll(".rv:not(.in)").forEach((e) => e.classList.add("in"));
    if (!("IntersectionObserver" in window) || !root.classList.contains("js")) {
      showAll();
      return;
    }
    const els = Array.from(document.querySelectorAll(".rv:not(.in)"));
    const io = new IntersectionObserver(
      (es) => es.forEach((e) => {
        if (e.isIntersecting) {
          e.target.classList.add("in");
          io.unobserve(e.target);
        }
      }),
      { rootMargin: "0px 0px -6% 0px", threshold: 0 },
    );
    els.forEach((e) => io.observe(e));
    // the safety net: whatever is on screen and still waiting is shown
    const sweep = () => {
      const h = window.innerHeight;
      for (const e of document.querySelectorAll(".rv:not(.in)")) {
        const r = e.getBoundingClientRect();
        if (r.top < h && r.bottom > 0) e.classList.add("in");
      }
    };
    const t = setTimeout(sweep, 2000);
    const vis = () => document.visibilityState === "visible" && setTimeout(sweep, 400);
    document.addEventListener("visibilitychange", vis);
    return () => {
      io.disconnect();
      clearTimeout(t);
      document.removeEventListener("visibilitychange", vis);
    };
  }, [path]);
  return null;
}
