"use client";
// Page changes fade: each page's content is mounted fresh under its path, so the fade plays on every change of page
// (and never on a data refresh, which keeps the same path). The first page a visitor loads is never faded: a fade
// starts from nothing, and a browser holds an animation at its first frame for as long as the tab is not being shown,
// which would leave the whole page dark under the header.
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

export function PageFade({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [first, setFirst] = useState<string | null>(path);
  useEffect(() => {
    if (first !== null && path !== first) setFirst(null);
  }, [path, first]);
  return (
    <div className={first === path ? undefined : "page-fade"} key={path}>
      {children}
    </div>
  );
}
