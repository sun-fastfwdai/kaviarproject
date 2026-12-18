import { Suspense } from "react";
import { requireMember } from "@/lib/auth";
import { brandThumb, getBrand } from "@/lib/queries/brands";
import { BrandThumb, SideSkeleton, Wordmark } from "@/components/shell/parts";
import { NavFold, NavGroup, NavLink } from "@/components/shell/nav-link";
import { ViewSwitch } from "@/components/shell/view-nav";
import { Icon } from "@/components/icon";
import { openOnlineOrderCount } from "@/lib/portal/dropship-data";
import { portalSignOut } from "../actions";

const initials = (n: string) => n.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();

async function PortalSide({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const me = await requireMember("/portal/login");
  const brand = await getBrand(slug);
  const thumb = brand.imageUrl ?? (await brandThumb(brand.id));
  const base = `/portal/${slug}`;
  const retail = `${base}/online-retail`;
  const live = brand.portal?.dropship?.status === "approved" && brand.portal.dropship.stage === "live";
  const openOrders = live ? await openOnlineOrderCount(brand.id) : 0;
  return (
    <aside className="side">
      <div className="row between" style={{ paddingRight: 8 }}><Wordmark href={base} /><span className="pill" style={{ height: 20, fontSize: 11 }}>Brand portal</span></div>
      <div className="switcher boxed" style={{ width: "100%" }}>
        <BrandThumb name={brand.name} imageUrl={thumb} size={28} />
        <div className="col fill" style={{ minWidth: 0 }}><span className="nm ell">{brand.name}</span><span className="sb ell">{brand.website?.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "") ?? "Brand"}</span></div>
      </div>
      {!me.brands && <ViewSwitch slug={slug} />}
      <nav className="nav">
        {me.role === "agency" && <NavLink href="/agency" exact icon={<Icon name="arrow-l" />} label="All brands" />}
        <NavLink href={base} exact icon={<Icon name="lightning" />} label="Today" />
        <NavGroup href={`${base}/brand`} match={[`${base}/brand`, `${base}/assets`, `${base}/reviews`, `${base}/docs`]} icon={<Icon name="swatches" />} label="Brand">
          <NavLink href={`${base}/brand`} label="Brand" />
          <NavLink href={`${base}/assets`} label="Brand Assets" />
          <NavLink href={`${base}/reviews`} label="Customer Reviews" />
          <NavLink href={`${base}/docs`} label="Docs" />
        </NavGroup>
        <NavLink href={`${base}/creators`} icon={<Icon name="video" />} label="UGC" />
        {live && (
          <NavFold icon={<Icon name="user" />} label="My Brand" match={[`${base}/profile`, `${base}/linesheet`]}>
            <NavLink href={`${base}/profile`} label="Brand Profile" />
            <NavLink href={`${base}/linesheet`} label="Linesheet Upload" />
          </NavFold>
        )}
        {live ? (
          <NavFold icon={<Icon name="store" />} label="Online Retail" match={[retail]}>
            <NavLink href={retail} exact label="Dropshipping" />
            <NavLink href={`${retail}/retailers`} label="My Retailers" />
            <NavLink href={`${retail}/orders`} label="Orders" count={openOrders || undefined} />
            <NavLink href={`${retail}/settings`} label="Settings" />
          </NavFold>
        ) : <NavLink href={retail} icon={<Icon name="store" />} label="Online Retail" />}
        {live && <>
          <NavLink href={`${base}/inventory`} icon={<Icon name="box" />} label="Inventory" />
          <NavLink href={`${base}/billing`} icon={<Icon name="receipt" />} label="Billing" />
          <NavLink href={`${base}/analytics`} icon={<Icon name="chart-bar" />} label="Analytics" />
        </>}
        <NavLink href={`${base}/account`} icon={<Icon name="user" />} label="Account" />
      </nav>
      <div className="side-foot">
        <div className="av l k">{initials(me.name)}</div>
        <div className="col fill" style={{ minWidth: 0 }}>
          <span className="sm w5 i1 ell">{me.name}</span>
          <span className="xs i3 ell">{me.role === "agency" ? "Agency" : me.brands ? brand.name : "Kaviar team"}</span>
        </div>
        <form action={portalSignOut}><button className="btn quiet sm ic" title="Sign out" aria-label="Sign out"><Icon name="signout" size={15} color="#8B8883" /></button></form>
      </div>
    </aside>
  );
}

/** The brand portal: what a brand sees. Its own sign-in (/portal/login), its own brand only; the Kaviar team can open it from the admin. */
export default function PortalLayout({ children, params }: LayoutProps<"/portal/[slug]">) {
  return (
    <div className="frame dark">
      <Suspense fallback={<SideSkeleton />}><PortalSide params={params} /></Suspense>
      <main className="sheet">{children}</main>
    </div>
  );
}
