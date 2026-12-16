"use client";
import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** Sidebar item; highlights itself from the URL so the sidebar can stay a server component. */
export function NavLink({
  href, icon, label, count, exact = false, muted = false, also = [], not = [],
}: { href: string; icon?: React.ReactNode; label: string; count?: React.ReactNode; exact?: boolean; muted?: boolean; also?: string[]; not?: string[] }) {
  const path = usePathname();
  // "also": screens that belong to this step; "not": a sibling's screens under the same path (New campaign under All campaigns).
  // A "*" stands for one part of the path: "/campaigns/*/create" is any campaign's Create ads.
  const at = (h: string) => (h.includes("*") ? new RegExp(`^${h.split("*").map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[^/]+")}(/|$)`).test(path) : path === h || path.startsWith(`${h}/`));
  const on = !not.some(at) && (exact ? path === href : [href, ...also].some(at));
  return (
    <Link href={href} className={on ? "ni on" : "ni"} style={muted ? { color: "var(--ink-3)" } : undefined} aria-current={on ? "page" : undefined}>
      {icon}
      {label}
      {count != null && <span className="ct">{count}</span>}
    </Link>
  );
}

/**
 * One of the few tabs in the sidebar. Its pages are listed under it only while one of them is open, so the sidebar stays short:
 * the tabs, plus the pages of the tab you are in.
 */
/** A folder inside an open section: its own row, then its pages one step further in. */
export function NavNest({ href, label, match, children }: { href: string; label: string; match: string[]; children: React.ReactNode }) {
  const path = usePathname();
  // A trailing "$" matches that URL only, so "/creators$" does not also light up "/creators/campaigns".
  const here = match.some((h) => (h.endsWith("$") ? path === h.slice(0, -1) : path === h || path.startsWith(`${h}/`)));
  return (
    <>
      <Link href={href} className="ni" style={here ? { color: "var(--ink)", fontWeight: 500 } : undefined} aria-current={here ? "page" : undefined}>{label}</Link>
      <div className="nav-sub">{children}</div>
    </>
  );
}

/** Starts closed. A click opens the pages under it; the next click folds them. */
export function NavFold({ icon, label, match, not = [], children }: { icon?: React.ReactNode; label: string; match: string[]; not?: string[]; children: React.ReactNode }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const at = (h: string) => path === h || path.startsWith(`${h}/`);
  const here = !not.some(at) && match.some(at);
  return (
    <>
      <button type="button" className={here ? "ni on" : "ni"} aria-expanded={open} onClick={() => setOpen((v) => !v)} style={{ width: "100%", textAlign: "left" }}>
        {icon}
        {label}
      </button>
      {open && <div className="nav-sub">{children}</div>}
    </>
  );
}

export function NavGroup({ href, icon, label, count, match, children }: { href: string; icon?: React.ReactNode; label: string; count?: React.ReactNode; match: string[]; children?: React.ReactNode }) {
  const path = usePathname();
  const open = match.some((h) => path === h || path.startsWith(`${h}/`));
  return (
    <>
      <Link href={href} className={open && !children ? "ni on" : "ni"} style={open ? { color: "var(--ink)", fontWeight: 500 } : undefined} aria-expanded={children ? open : undefined} aria-current={open && !children ? "page" : undefined}>
        {icon}
        {label}
        {count != null && !open && <span className="ct">{count}</span>}
      </Link>
      {open && children && <div className="nav-sub">{children}</div>}
    </>
  );
}
