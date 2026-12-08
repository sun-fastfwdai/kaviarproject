"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** While Kaviar is still reading something in the background, the page refreshes itself (every 6 s, for up to 3 minutes). */
export function RefreshWhile({ on }: { on: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!on) return;
    const started = Date.now();
    const t = setInterval(() => { if (Date.now() - started > 180_000) clearInterval(t); else router.refresh(); }, 6000);
    return () => clearInterval(t);
  }, [on, router]);
  return null;
}
