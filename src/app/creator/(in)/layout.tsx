import { Suspense } from "react";
import Link from "next/link";
import { requireCreator } from "@/lib/creators/auth";
import { Wordmark } from "@/components/shell/parts";
import { Icon } from "@/components/icon";
import { creatorSignOut } from "../actions";
import { CreatorNav } from "./nav";
import "../creator.css";

const initials = (n: string) => n.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();

async function Me() {
  const me = await requireCreator();
  return (
    <>
      <Link href="/creator/account" className="row g8" title="Account" style={{ minWidth: 0 }}><span className="av l u">{initials(me.name)}</span><span className="sm w5 i1 ell cr-me-name" style={{ maxWidth: 160 }}>{me.name}</span></Link>
      <form action={creatorSignOut}><button className="btn quiet sm ic" title="Sign out" aria-label="Sign out"><Icon name="signout" size={15} color="#8B8883" /></button></form>
    </>
  );
}

/** The creator portal: a creator's briefs and what they send back. Its own sign-in; nothing here leads to the admin or a brand's portal. */
export default function CreatorLayout({ children }: LayoutProps<"/creator">) {
  return (
    <div className="cr">
      <header className="cr-top"><div>
        <Wordmark href="/creator" />
        <Suspense fallback={null}><CreatorNav /></Suspense>
        <span className="fill" />
        <Suspense fallback={<span className="skel" style={{ width: 120, height: 28 }} />}><Me /></Suspense>
      </div></header>
      <main className="cr-main">{children}</main>
    </div>
  );
}
