import { Suspense, type ReactNode } from "react";
import { redirect } from "next/navigation";
import { requireMember } from "@/lib/auth";
import { getBrand, getConnections } from "@/lib/queries/brands";
import { counts, steps, thisMonth } from "@/lib/portal/setup";
import { missingCosts } from "@/lib/portal/products";
import { daysUntil } from "@/lib/format";
import { OpenButton, Setup, type PortalCtx } from "./ui";
import { MonthChart } from "./month";
import { scanRunning, voiceOf } from "@/lib/portal/scan";
import { ScanOnce } from "./refresh";
import { RefreshWhile } from "./refresh";
import { Audience } from "./audience";
import { ConnectAction } from "@/app/(brand)/brands/[slug]/integrations/connect-ui";
import { env } from "@/lib/env";
import { shopifyAppFor, shopifyReadyFor, shopifyStartFor } from "@/lib/shopify/apps";
import { readInstagram } from "@/lib/meta/instagram";
import { Icon } from "@/components/icon";
import { SourceTile, type Source } from "@/components/logos";
import "../portal.css";

export const metadata = { title: "Today" };

/** Brands can't connect Meta Ads themselves until Meta approves the app for it (Sun, Dec 24 2026). The team connects it; the brand sees it once it is on. */
const META_SELF_CONNECT = false;

const first = (name: string) => name.split(/\s+/)[0];
type AdAccount = { id: string; name: string; currency: string; timezone_name: string; account_status: number };
/** Why the Facebook login didn't finish, and what to do next. */
const META_ERRORS: Record<string, string> = {
  denied: "Facebook didn’t give Kaviar access. Connect again and allow every item.",
  token: "Facebook blocked this login. Your Kaviar contact has to add your Facebook account first.",
  no_accounts: "This Facebook login has no ad account. Use the login that runs your ads.",
  config: "Meta Ads isn’t switched on yet.",
  meta_account: "That ad account is no longer in the list. Connect again.",
};

async function Today({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const q = await searchParams;
  const me = await requireMember("/portal/login");
  const brand = await getBrand(slug);
  // A brand that just signed up goes through its setup steps first (it can skip to Today any time).
  if (me.brands && brand.portal?.signup && !brand.portal.onboarded) redirect(`/portal/setup/${slug}`);
  const conns = await getConnections(brand.id);
  const shopify = conns.shopify?.status === "connected", meta = conns.meta?.status === "connected", tiktok = conns.tiktok?.status === "connected";
  // The Facebook login worked but sees several ad accounts: the brand picks its own here.
  // A source that was connected and stopped working: the only time a brand is asked to connect it again.
  const lost = (c: { status: string } | null) => c?.status === "needs_reauth";
  const adAccounts = conns.meta?.status === "choose_account" ? ((conns.meta.details as { accounts?: AdAccount[] } | null)?.accounts ?? []) : [];
  const shopifyReady = shopifyReadyFor({ slug, shop: conns.shopify?.externalId }), metaReady = env.metaConfigured(), tiktokReady = env.tiktokShopConfigured();
  const shopifyScopes = shopifyReady ? shopifyAppFor({ slug, shop: conns.shopify?.externalId }).scopes : ["read_orders", "read_all_orders", "read_products", "read_inventory", "read_customers"];
  const host = (conns.shopify?.details as { primaryHost?: unknown } | null)?.primaryHost;
  const shopHost = shopify && typeof host === "string" && host ? host : null; // the store's own address reads better than its Shopify handle
  const [c, month, ig] = await Promise.all([counts(brand.id), thisMonth(brand.id, brand.timezone, shopify, meta), meta ? readInstagram(brand.id).catch(() => null) : null]);
  const socials = brand.portal?.socials ?? [];
  const noCost = await missingCosts(brand.id, shopify && c.shopVariants > 0);
  const list = steps(brand, c);
  const goals = brand.portal?.goals ?? null;
  const cur = brand.currency || "USD";
  const left = list.filter((s) => !s.done).length;
  const start = shopifyStartFor(slug);
  const ctx: PortalCtx = {
    slug, brand: brand.name, currency: cur, website: brand.website, goals, noCost, socials,
    shopify: { connected: shopify, shop: conns.shopify?.externalId ?? null, products: c.shopProducts, start },
    files: { logos: c.logos, books: c.books, photos: c.photos, videos: c.videos, logo: c.logo, logoFrom: c.logoFrom, photosFromSite: c.photosFromSite },
    scan: brand.portal?.scan ?? null, voice: voiceOf(brand.onboarding?.profile),
  };
  const scan = brand.portal?.scan ?? null;
  const reading = socials.some((x) => x.status === "reading") || scanRunning(scan);
  const setup = (
    <div className="col g10">
      <span className="h3">Set up</span>
      <Setup {...ctx} steps={list} />
    </div>
  );
  // Sales only come from a connected store; until then the agent's setup leads the page.
  const shopifySite = Boolean(scan?.products.shopify || /shopify/i.test(scan?.info.platform ?? ""));

  return (
    <div className="scroll">
      <div className="col g24" style={{ padding: "32px 32px 48px" }}>
        <div className="col g4">
          <h1 className="h1">{me.brands ? `Hi ${first(me.name)}` : brand.name}</h1>
          <p className="lead">{left ? `${left} ${left === 1 ? "step" : "steps"} left to set up ${brand.name}` : `${brand.name} is set up`}</p>
        </div>

        <RefreshWhile on={reading} />
        {brand.website && !scan && <ScanOnce slug={slug} />}
        {q.connected === "shopify" && <div className="notice green">Shopify connected · products are coming in</div>}
        {q.connected === "meta" && <div className="notice green">Meta Ads connected</div>}
        {q.connected === "tiktok" && <div className="notice green">TikTok Shop connected</div>}
        {typeof q.error === "string" && <div className="notice red">{(q.from === "meta" && META_ERRORS[q.error]) || "That connection didn’t finish. Try again."}</div>}

        <div className="card">
          <div className="card-h between">
            <span className="h3">Connections</span>
            <span className="xs i3 num">{[shopify, meta, tiktok].filter(Boolean).length} of {META_SELF_CONNECT || meta ? 3 : 2}</span>
          </div>
          {([
            ["shopify", "Shopify", shopify, shopHost ?? conns.shopify?.externalId ?? null, lost(conns.shopify) ? "Needs reconnecting" : null, shopify ? null
              : start.typed ? <ConnectAction key="s" kind="shopify" label={lost(conns.shopify) ? "Reconnect" : "Connect"} slug={slug} dark portal shop={conns.shopify?.externalId} scopes={shopifyScopes} ready={shopifyReady} reconnect={lost(conns.shopify)} />
              : start.listing ? <a key="s" className="btn sm dark" href={start.listing}>{lost(conns.shopify) ? "Reconnect" : "Connect"}</a> : <span key="s" className="xs i3">In review at Shopify</span>],
            ["meta", "Meta Ads", meta, meta ? conns.meta?.displayName ?? conns.meta?.externalId ?? null : null, adAccounts.length ? "Pick your ad account" : lost(conns.meta) ? "Needs reconnecting" : null, meta ? null : adAccounts.length
              ? <ConnectAction key="pick" kind="choose" label="Choose ad account" slug={slug} dark portal ready={metaReady} accounts={adAccounts} startOpen={q.pick === "meta"} />
              : <ConnectAction key="m" kind="meta" label={lost(conns.meta) ? "Reconnect" : "Connect"} slug={slug} dark portal ready={metaReady} reconnect={lost(conns.meta)} />],
            ["tiktok", "TikTok Shop", tiktok, tiktok ? conns.tiktok?.displayName ?? null : null, lost(conns.tiktok) ? "Needs reconnecting" : null,
              tiktok ? null : tiktokReady ? <a key="t" className="btn sm dark" href={`/api/tiktok/shop/install?brand=${encodeURIComponent(slug)}&region=US`}>{lost(conns.tiktok) ? "Reconnect" : "Connect"}</a> : <span key="t" className="xs i3">Not available yet</span>],
          ] as [Source, string, boolean, string | null, string | null, ReactNode][]).filter(([provider, , on]) => provider !== "meta" || on || META_SELF_CONNECT).map(([provider, name, on, what, waiting, action]) => (
            <div key={provider} className="pt-conn">
              <SourceTile provider={provider} size={36} />
              <div className="col g2" style={{ flex: 1, minWidth: 0 }}>
                <span className="sm w5 i1">{name}</span>
                {what || !on ? <span className="xs i3 pt-clip">{what ?? "Not connected"}</span> : null}
              </div>
              {on ? <span className="pill green"><Icon name="check-circle" size={12} />Connected</span> : waiting ? <span className="pill amber">{waiting}</span> : null}
              {action}
            </div>
          ))}
        </div>

        {month ? <>
          <div className="col g10">
            <span className="h3">This month</span>
            <MonthChart {...month} currency={cur} goal={goals?.revenue ?? null} budget={goals?.budget ?? null}
              keyDate={goals?.date ? { label: goals.dateLabel || "Key date", date: goals.date, days: Math.max(0, daysUntil(`${goals.date}T00:00:00`)) } : null} />
          </div>
          <Audience socials={socials} ig={ig} />
          {setup}
        </> : <>
          {setup}
          <Audience socials={socials} ig={ig} />
          <div className="col g10">
            <span className="h3">This month</span>
            <div className="card pt-empty-chart">
              <svg viewBox="0 0 600 160" preserveAspectRatio="none" aria-hidden>
                {[40, 80, 120].map((y) => <line key={y} x1="0" x2="600" y1={y} y2={y} stroke="#EFEEEB" />)}
                <path d="M0 150 C 80 140, 140 120, 210 112 S 330 80, 400 66 S 520 30, 600 18" fill="none" stroke="#E7E5E1" strokeWidth="2" strokeDasharray="5 4" />
              </svg>
              <span className="sm w5 i1">Sales, orders and ad spend show here once your store is connected</span>
              {shopifySite && <OpenButton {...ctx} what="shopify" label="Connect Shopify" dark />}
            </div>
          </div>
        </>}

      </div>
    </div>
  );
}

export default function PortalToday({ params, searchParams }: PageProps<"/portal/[slug]">) {
  return <Suspense fallback={<div className="scroll"><div className="col g16" style={{ padding: 32 }}><div className="skel" style={{ height: 40, width: 240 }} /><div className="skel" style={{ height: 260 }} /></div></div>}><Today params={params} searchParams={searchParams} /></Suspense>;
}
