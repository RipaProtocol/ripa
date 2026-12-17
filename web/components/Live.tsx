"use client";
// Keeps a page's figures current: listens to the engine's live feed (through the site's own proxy) and refreshes the
// page's data at most every fifteen seconds when something it shows has changed.
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

export function Live({ kinds = ["swap", "strategies", "vault"], every = 15_000 }: { kinds?: string[]; every?: number }) {
  const router = useRouter();
  // keyed by its text, so a new array with the same kinds never reopens the stream
  const key = kinds.join(",");
  const last = useRef(0);
  const want = useRef(false);
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const es = new EventSource("/api/engine/stream");
    const kick = () => {
      want.current = true;
    };
    for (const k of key.split(",")) es.addEventListener(k, kick);
    const t = setInterval(() => {
      if (want.current && Date.now() - last.current > every && document.visibilityState === "visible") {
        want.current = false;
        last.current = Date.now();
        router.refresh();
      }
    }, 2000);
    return () => {
      clearInterval(t);
      es.close();
    };
  }, [router, every, key]);
  return null;
}
