"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Icon } from "../icon";

const SIDE = "kv-side";

/** Full-canvas tools (Store build/review, Shoots, Editor) collapse the sidebar to the icon rail, as on boards 05, 06, 17b, 17c. Anywhere else, the person can fold it themselves. */
export function SideSwitch({ full, rail }: { full: React.ReactNode; rail: React.ReactNode }) {
  const path = usePathname();
  const step = useSearchParams().get("step");
  const canvas = /\/creative\/(shoots|editor)(\/|$)/.test(path) || (/\/store$/.test(path) && (step === "build" || step === "review"));
  const [open, setOpen] = useState(true);
  useEffect(() => { if (localStorage.getItem(SIDE) === "closed") setOpen(false); }, []);
  const toggle = () => setOpen((now) => {
    const next = !now;
    localStorage.setItem(SIDE, next ? "open" : "closed");
    return next;
  });
  const shown = canvas ? false : open;
  return (
    <div style={{ display: "flex", flexShrink: 0, minHeight: 0, position: "relative" }}>
      {shown ? full : rail}
      {!canvas && (
        <button type="button" aria-label={shown ? "Hide navigation" : "Show navigation"} title={shown ? "Hide navigation" : "Show navigation"} onClick={toggle}
          style={{ position: "absolute", top: 16, right: shown ? 10 : 12, zIndex: 3, width: 32, height: 32, display: "flex", alignItems: "center", justifyContent: "center", color: "#8B8883", background: "transparent" }}>
          <Icon name={shown ? "chev-l" : "chev-r"} size={16} />
        </button>
      )}
    </div>
  );
}

/** One icon on the rail; white tile when it's the current page. */
export function RailLink({ href, label, children, match }: { href: string; label: string; children: React.ReactNode; match?: string[] }) {
  const path = usePathname();
  const step = useSearchParams().get("step");
  const [p, q] = href.split("?");
  const on = match ? match.some((m) => path === m || path.startsWith(`${m}/`)) && (!q || q === `step=${step}`) : path === p; // match: every page that belongs to this tab
  return (
    <Link href={href} title={label} aria-label={label} aria-current={on ? "page" : undefined} className={on ? "" : "hv-2"}
      style={{ color: on ? "#121212" : "#8B8883", width: 36, height: 36, borderRadius: 9, display: "flex", alignItems: "center", justifyContent: "center", ...(on ? { background: "#fff", boxShadow: "0 0 0 1px var(--line), 0 1px 2px rgba(18,18,18,.05)" } : {}) }}>
      {children}
    </Link>
  );
}
