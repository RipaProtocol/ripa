"use client";
// The next burn, counted down to the second; once the pot's 30-minute rule allows it, the keeper sends it.
import { useEffect, useState } from "react";

export function BurnCountdown({ at, ready }: { at: number | null; ready: boolean }) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  if (ready) return <>Ready now</>;
  if (!at) return <>When fees arrive</>;
  const left = at - now;
  if (left <= 0) return <>Due now</>;
  const h = Math.floor(left / 3600), m = Math.floor((left % 3600) / 60), s = left % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return <>{h > 0 ? `${h}h ${pad(m)}m` : `${m}m ${pad(s)}s`}</>;
}
