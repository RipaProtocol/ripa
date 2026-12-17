"use client";
import { useState } from "react";

export function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="copy"
      onClick={() => {
        const ok = () => {
          setDone(true);
          setTimeout(() => setDone(false), 1400);
        };
        if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(ok, ok);
        else ok();
      }}
    >
      {done ? "Copied" : "Copy"}
    </button>
  );
}
