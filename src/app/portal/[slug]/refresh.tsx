"use client";
import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { checkSite } from "./actions";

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

/** A brand with a website Cleo hasn't checked yet (it joined before the check existed): start the check once. */
export function ScanOnce({ slug }: { slug: string }) {
  const router = useRouter();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void checkSite(slug).then(() => router.refresh());
  }, [slug, router]);
  return null;
}
