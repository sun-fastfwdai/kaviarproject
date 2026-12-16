"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** The two places a creator has: the campaigns assigned to them, and their account. */
export function CreatorNav() {
  const path = usePathname(), account = path.startsWith("/creator/account");
  return (
    <nav className="cr-nav" aria-label="Creator portal">
      <Link href="/creator" className={account ? undefined : "on"} aria-current={account ? undefined : "page"}>Campaigns</Link>
      <Link href="/creator/account" className={account ? "on" : undefined} aria-current={account ? "page" : undefined}>Account</Link>
    </nav>
  );
}
