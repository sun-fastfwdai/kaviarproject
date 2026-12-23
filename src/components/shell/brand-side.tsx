import { requireMember } from "@/lib/auth";
import { brandIndex, brandThumb, getBrand } from "@/lib/queries/brands";
import { BrandSwitcher } from "./brand-switcher";
import { SearchBox } from "./search";
import { searchItems } from "./search-items";
import { Icon } from "../icon";
import { NavGroup, NavLink, NavNest } from "./nav-link";
import { waiting } from "@/lib/growth/flow";
import { storeWaiting } from "@/lib/seo/run";
import { reviewCount } from "@/lib/creators/data";
import { BrandThumb, MemberFoot, Wordmark } from "./parts";
import { RailLink, SideSwitch } from "./side-switch";
import { ViewNav, ViewSwitch } from "./view-nav";
import Link from "next/link";
import { redirect } from "next/navigation";
import { KaviarMark } from "../logo";

export async function BrandSide({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const member = await requireMember();
  if (member.brands) redirect(`/portal/${slug}`); // brands use the brand portal, never the admin
  const brand = await getBrand(slug);
  const [thumb, all, wait, store, videos] = await Promise.all([brand.imageUrl ?? brandThumb(brand.id), brandIndex(), waiting(brand.id).catch(() => ({ review: 0, changes: 0 })), storeWaiting(brand.id).catch(() => null), reviewCount(brand.id).catch(() => 0)]);
  const builder = Boolean(brand.features?.storeBuilder); // switched on per brand by the Kaviar team, from the Brands list
  const base = `/brands/${slug}`;
  // Brand: who it is and its own pictures. Today: the store's status and what is ready. Campaigns: every campaign, and a new one — a chat
  // with Remy that opens the campaign's ads pipeline (this is where ads are made now). Store: its health and stock. Market: reference.
  const ADS = ["campaigns", "creative", "opportunities", "signals", "plan", "audience", "run", "performance", "optimize", "meta"].map((p) => `${base}/${p}`);
  const CREATORS = [`${base}/creators`];
  const SHOPIFY = ["seo", "inventory", "shopify"].map((p) => `${base}/${p}`);
  const STORE = [...SHOPIFY, `${base}/tiktok`, `${base}/amazon`];
  const retailOn = brand.portal?.dropship?.status === "approved" && brand.portal.dropship.stage === "live";
  const BRAND = ["brand", "assets", "reviews", "docs"].map((p) => `${base}/${p}`);
  const MARKET = ["competitors", "research"].map((p) => `${base}/${p}`);
  const SET = ["integrations", "sync", "store", "launch"].map((p) => `${base}/${p}`);
  const railItems: [string, string, Parameters<typeof Icon>[0]["name"], string[]?][] = [
    [base, "Overview", "home"], [`${base}/today`, "Today", "lightning", [`${base}/today`]], [`${base}/brand`, "Brand", "swatches", BRAND], ...(retailOn ? [[`${base}/retail/linesheet`, "Line sheet", "file"] as (typeof railItems)[number]] : []), [`${base}/campaigns`, "Ad Campaigns", "megaphone", ADS], [`${base}/creators`, "UGC", "video", CREATORS], [`${base}/online-retail`, "Online Retail", "rows"], [`${base}/offline-retail`, "Offline Retail", "bag"], [`${base}/customer-service`, "Customer Service", "mail"], [`${base}/seo`, "Store", "store", STORE],
    ...(builder ? [[`${base}/store?step=build`, "Store builder", "layers", [`${base}/store`]], [`${base}/store?step=review`, "Store preview", "eye", [`${base}/store`]]] as typeof railItems : []),
    [`${base}/competitors`, "Market", "globe", MARKET], [`${base}/integrations`, "Settings", "settings", SET.filter((p) => !p.endsWith("/store"))],
  ];
  const rail = (
    <aside className="col rail" style={{ width: 60, flexShrink: 0, alignItems: "center", padding: "14px 0 12px", gap: 12 }} aria-label="Navigation">
      <Link href="/brands" className="wordmark" style={{ padding: 0 }} title="All brands" aria-label="All brands">
        <KaviarMark size={16} />
      </Link>
      <Link href={base} title={brand.name} style={{ marginTop: 4 }}><BrandThumb name={brand.name} imageUrl={thumb} size={30} /></Link>
      <div className="hr" style={{ width: 24, alignSelf: "center" }} />
      <div className="col g4" style={{ alignItems: "center" }}>
        {railItems.map(([href, label, icon, match], i) => (
          <RailLink key={i} href={href} label={label} match={match}><Icon name={icon} size={17} /></RailLink>
        ))}
      </div>
      <div style={{ marginTop: "auto" }} className="av l k" title={member.name}>{member.name.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase()}</div>
    </aside>
  );
  return <SideSwitch rail={rail} full={(
    <aside className="side">
      <Wordmark />
      <BrandSwitcher current={{ slug: brand.slug, name: brand.name, category: brand.category ?? (brand.isSample ? "Sample data" : null), thumb }} brands={all} />
      <SearchBox items={searchItems(all, { slug: brand.slug, name: brand.name, storeBuilder: builder, onlineRetail: retailOn })} />
      <nav className="nav">
        {all.length > 1 && <NavLink href="/brands" exact muted icon={<Icon name="chev-l" />} label="All brands" />}
        <div className="nav-h ell">{brand.name}</div>
        <ViewSwitch slug={slug} />
        <ViewNav slug={slug} admin={<>
        {/* The page a brand opens on: it has its own item, so there is always a way back to it. */}
        <NavLink href={base} exact icon={<Icon name="home" />} label="Overview" />
        <NavLink href={`${base}/today`} icon={<Icon name="lightning" />} label="Today" />
        {/* Who the brand is and how it looks — read from its store, website, Instagram and research; every ad is made from it. Named after where most of it comes from (Jina, Dec 18 2026). */}
        <NavGroup href={`${base}/brand`} match={BRAND} icon={<Icon name="swatches" />} label="Brand">
          <NavLink href={`${base}/brand`} label="Brand" />
          <NavLink href={`${base}/assets`} label="Brand Assets" />
          <NavLink href={`${base}/reviews`} label="Customer Reviews" />
          <NavLink href={`${base}/docs`} label="Docs" />
        </NavGroup>
        {retailOn && <NavLink href={`${base}/retail/linesheet`} icon={<Icon name="file" />} label="Line sheet" />}
        {/* A number always means "this many things are waiting for you" — never a step number. */}
        <NavGroup href={`${base}/campaigns`} match={ADS} icon={<Icon name="megaphone" />} label="Ad Campaigns" count={wait.changes || undefined}>
          {/* Ads: every ad, in a campaign or unassigned, to add to a campaign or a new one. Each campaign shows its own results on its page. */}
          <NavLink href={`${base}/campaigns`} not={[`${base}/campaigns/new`, `${base}/campaigns/*/create`, `${base}/campaigns/ads`, `${base}/campaigns/ugc`]} also={[`${base}/opportunities`, `${base}/signals`, `${base}/audience`, `${base}/run`, `${base}/performance`, `${base}/optimize`, `${base}/meta`, `${base}/creative`]} label="All campaigns" />
          <NavLink href={`${base}/campaigns/new`} also={[`${base}/campaigns/*/create`]} label="New campaign" />
          <NavLink href={`${base}/campaigns/ads`} label="Ads" />
          <NavLink href={`${base}/campaigns/ugc`} label="UGC ads" />
        </NavGroup>
        {/* Creators: Creative Studio finds the references and writes briefs. A campaign runs those briefs. The pool is the people. The library is what they sent back. */}
        <NavGroup href={`${base}/creators`} match={CREATORS} icon={<Icon name="video" />} label="UGC" count={videos || undefined}>
          <NavLink href={`${base}/creators`} label="Creative Studio" not={[`${base}/creators/campaigns`, `${base}/creators/roster`, `${base}/creators/content`]} />
          <NavLink href={`${base}/creators/campaigns`} label="Creator Campaigns" />
          <NavLink href={`${base}/creators/roster`} label="Creator Pool" />
          <NavLink href={`${base}/creators/content`} label="Content Library" count={videos || undefined} />
        </NavGroup>
        <NavLink href={`${base}/online-retail`} icon={<Icon name="rows" />} label="Online Retail" />
        <NavLink href={`${base}/offline-retail`} icon={<Icon name="bag" />} label="Offline Retail" />
        <NavLink href={`${base}/customer-service`} icon={<Icon name="mail" />} label="Customer Service" />
        <NavGroup href={`${base}/seo`} match={STORE} icon={<Icon name="store" />} label="Store" count={store?.open || undefined}>
          <NavNest href={`${base}/seo`} label="Shopify Store" match={SHOPIFY}>
            <NavLink href={`${base}/seo`} label="Health" count={store?.open || undefined} />
            <NavLink href={`${base}/inventory`} label="Inventory" />
            <NavLink href={`${base}/shopify`} label="Orders & products" />
          </NavNest>
          <NavLink href={`${base}/tiktok`} label="TikTok Shop" />
          <NavLink href={`${base}/amazon`} label="Amazon Store" />
        </NavGroup>
        <NavGroup href={`${base}/competitors`} match={MARKET} icon={<Icon name="globe" />} label="Market">
          <NavLink href={`${base}/competitors`} label="Competitors" />
          <NavLink href={`${base}/research`} label="Market research" />
        </NavGroup>
        <NavGroup href={`${base}/integrations`} match={SET} icon={<Icon name="settings" />} label="Settings">
          <NavLink href={`${base}/integrations`} label="Integrations" />
          {!member.brands && <NavLink href={`${base}/sync`} label="Data sync" />}
          {builder && <NavLink href={`${base}/store`} also={[`${base}/launch`]} label="Store builder" />}
        </NavGroup>
        </>} brand={<NavLink href={`/portal/${slug}`} icon={<Icon name="store" />} label="Online Retail" />} />
        <div className="nav-h">Workspace</div>
        {!member.brands && <NavLink href="/mail" icon={<Icon name="mail" />} label="Mail" />}
        {!member.brands && <NavLink href="/crawl" icon={<Icon name="activity" />} label="Creators" />}
        {!member.brands && <NavLink href="/retailers" icon={<Icon name="store" />} label="Retailers" />}
        <NavLink href="/team" icon={<Icon name="users" />} label={member.brands ? "Account" : "Team"} />
      </nav>
      <MemberFoot member={member} />
    </aside>
  )} />;
}
