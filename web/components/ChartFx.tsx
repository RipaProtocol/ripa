"use client";
// What the status page's drawings need from the browser, and no more: a note that follows the pointer over any mark
// carrying one, and a switch between two windows of the same chart. The drawings themselves are made on the server.
import { useEffect, useRef, useState, type ReactNode } from "react";

/** Wraps charts. Any element inside with a data-tip shows it beside the pointer (or the finger): the first line is
 *  the heading, every further line "label|value". */
export function Tips({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = root.current;
    const box = tip.current;
    if (!el || !box) return;
    let on: Element | null = null;
    const hide = () => {
      box.hidden = true;
      on?.classList.remove("hot");
      on = null;
    };
    const move = (e: PointerEvent) => {
      const t = (e.target as Element | null)?.closest?.("[data-tip]") ?? null;
      if (!t || !el.contains(t)) return hide();
      if (t !== on) {
        on?.classList.remove("hot");
        on = t;
        t.classList.add("hot");
        const [head, ...rows] = (t.getAttribute("data-tip") || "").split("\n");
        box.replaceChildren();
        const h = document.createElement("b");
        h.textContent = head ?? "";
        box.append(h);
        for (const r of rows) {
          const [k, v] = r.split("|");
          const line = document.createElement("span");
          const key = document.createElement("i");
          key.textContent = k ?? "";
          line.append(key);
          if (v !== undefined) {
            const val = document.createElement("em");
            val.textContent = v;
            line.append(val);
          }
          box.append(line);
        }
        box.hidden = false;
      }
      const w = box.offsetWidth;
      const hgt = box.offsetHeight;
      const vw = document.documentElement.clientWidth;
      let x = e.clientX + 14;
      if (x + w > vw - 8) x = e.clientX - w - 14;
      x = Math.max(8, Math.min(vw - w - 8, x));
      let y = e.clientY - hgt - 14;
      if (y < 8) y = e.clientY + 18;
      box.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerdown", move);
    el.addEventListener("pointerleave", hide);
    window.addEventListener("scroll", hide, { passive: true });
    return () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerdown", move);
      el.removeEventListener("pointerleave", hide);
      window.removeEventListener("scroll", hide);
    };
  }, []);
  return (
    <div ref={root} className="tips">
      {children}
      <div ref={tip} className="tip" role="status" hidden></div>
    </div>
  );
}

/** Two windows of the same drawings, one shown at a time. */
export function Windows({ labels, first, second, head }: { labels: [string, string]; first: ReactNode; second: ReactNode; head: ReactNode }) {
  const [which, setWhich] = useState(0);
  return (
    <>
      <div className="panel-h">
        {head}
        <div className="seg" role="group" aria-label="Window">
          {labels.map((l, i) => (
            <button key={l} type="button" aria-pressed={which === i} onClick={() => setWhich(i)}>
              {l}
            </button>
          ))}
        </div>
      </div>
      {which === 0 ? first : second}
    </>
  );
}
