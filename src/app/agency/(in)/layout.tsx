import { Suspense } from "react";
import { requireAgency } from "@/lib/auth";
import { Wordmark } from "@/components/shell/parts";
import { Icon } from "@/components/icon";
import { agencySignOut } from "../actions";
import "../../creator/creator.css";
import "../../portal/portal.css";

const initials = (n: string) => n.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();

async function Me() {
  const me = await requireAgency();
  return (
    <>
      <span className="row g8" style={{ minWidth: 0 }}><span className="av l k">{initials(me.name)}</span><span className="sm w5 i1 ell cr-me-name" style={{ maxWidth: 160 }}>{me.name}</span></span>
      <form action={agencySignOut}><button className="btn quiet sm ic" title="Sign out" aria-label="Sign out"><Icon name="signout" size={15} color="#8B8883" /></button></form>
    </>
  );
}

/** An agency's own dashboard: the brands it looks after. Its own sign-in; nothing here leads to the admin. */
export default function AgencyLayout({ children }: LayoutProps<"/agency">) {
  return (
    <div className="cr">
      <header className="cr-top"><div>
        <Wordmark href="/agency" />
        <span className="pill" style={{ height: 20, fontSize: 11 }}>Agency</span>
        <span className="fill" />
        <Suspense fallback={<span className="skel" style={{ width: 120, height: 28 }} />}><Me /></Suspense>
      </div></header>
      <main className="cr-main">{children}</main>
    </div>
  );
}
