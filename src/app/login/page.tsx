import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getMember, homeOf } from "@/lib/auth";
import { Icon, type IconName } from "@/components/icon";
import { PortalAuth } from "../portal/auth-shell";

export const metadata = { title: "Sign in" };

const WHO: { href: string; icon: IconName; label: string; sub: string }[] = [
  { href: "/portal/login", icon: "swatches", label: "Brands", sub: "Your brand’s dashboard" },
  { href: "/agency/login", icon: "squares", label: "Agencies", sub: "Every brand you look after" },
  { href: "/creator/login", icon: "video", label: "Creators", sub: "Your briefs and videos" },
];

/** Someone already signed in goes straight to their own dashboard. */
async function Go() {
  const me = await getMember();
  if (me) redirect(homeOf(me));
  return null;
}

/** The public sign-in: brands, agencies and creators each have their own. */
export default function SignInPage() {
  return (
    <PortalAuth label={null}>
      <Suspense fallback={null}><Go /></Suspense>
      <h1 className="h2">Sign in</h1>
      <div className="col g8">
        {WHO.map((w) => (
          <Link key={w.href} href={w.href} className="row g12 hv-2" style={{ padding: "12px 14px", borderRadius: 12, border: "1px solid var(--line)" }}>
            <span style={{ width: 36, height: 36, borderRadius: 10, background: "var(--tray)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Icon name={w.icon} size={16} /></span>
            <span className="col fill" style={{ minWidth: 0 }}><span className="w5 i1">{w.label}</span><span className="xs i3">{w.sub}</span></span>
            <Icon name="chev-r" size={13} color="#B5B2AC" />
          </Link>))}
      </div>
    </PortalAuth>
  );
}
