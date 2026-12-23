import { Suspense } from "react";
import { redirect } from "next/navigation";
import { requireMember } from "@/lib/auth";
import { getBrand, getConnections } from "@/lib/queries/brands";
import { counts, steps } from "@/lib/portal/setup";
import { dropshipProducts } from "@/lib/portal/dropship-data";
import { listProducts, missingCosts } from "@/lib/portal/products";
import { scanRunning, voiceOf } from "@/lib/portal/scan";
import { env } from "@/lib/env";
import { shopifyAppFor, shopifyReadyFor, shopifyStartFor } from "@/lib/shopify/apps";
import { RefreshWhile, ScanOnce } from "../../[slug]/refresh";
import type { PortalCtx } from "../../[slug]/ui";
import { SetupWizard } from "./wizard";
import "../../portal.css";

export const metadata = { title: "Set up" };

/** A new brand's setup, step by step (like the team's New brand onboarding): source, basics, assets, voice, review. */
async function Setup({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const q = await searchParams;
  await requireMember("/portal/login");
  const brand = await getBrand(slug); // a brand login reaches its own brand only
  const drop = brand.portal?.dropship ?? null;
  if (drop?.status === "approved") redirect(`/portal/${slug}/online-retail`);
  const conns = await getConnections(brand.id);
  const shopify = conns.shopify?.status === "connected";
  const tiktok = conns.tiktok?.status === "connected";
  const c = await counts(brand.id);
  const noCost = await missingCosts(brand.id, shopify && c.shopVariants > 0);
  const socials = brand.portal?.socials ?? [];
  const scan = brand.portal?.scan ?? null;
  const start = shopifyStartFor(slug);
  const ctx: PortalCtx = {
    slug, brand: brand.name, currency: brand.currency || "USD", website: brand.website, goals: brand.portal?.goals ?? null, noCost, socials,
    shopify: { connected: shopify, shop: conns.shopify?.externalId ?? null, products: c.shopProducts, start },
    files: { logos: c.logos, books: c.books, photos: c.photos, videos: c.videos, logo: c.logo, logoFrom: c.logoFrom, photosFromSite: c.photosFromSite },
    scan, voice: voiceOf(brand.onboarding?.profile),
  };
  const retail = drop?.program === "online-retailer";
  const step = Math.min(retail ? 5 : 7, Math.max(1, Number(q.step) || 1));
  const all = !retail && step === 3 ? await listProducts(brand.id) : [];
  const sheet = retail ? await dropshipProducts(brand.id) : [];
  return (
    <>
      <RefreshWhile on={scanRunning(scan) || socials.some((x) => x.status === "reading")} />
      {brand.website && !scan && <ScanOnce slug={slug} />}
      <SetupWizard {...ctx} step={step} products={{ total: all.length, top: all.slice(0, 5) }} list={steps(brand, c)} category={brand.category} shopifyScopes={shopifyReadyFor({ slug }) ? shopifyAppFor({ slug }).scopes : ["read_orders", "read_products", "read_inventory"]}
        notice={q.connected === "shopify" ? "shopify" : q.connected === "tiktok" ? "tiktok" : typeof q.error === "string" ? "error" : null} error={typeof q.error === "string" ? q.error : null}
        tiktok={{ connected: tiktok, name: conns.tiktok?.displayName ?? null, ready: env.tiktokShopConfigured() }} drop={drop} sheet={sheet} />
    </>
  );
}

export default function SetupPage({ params, searchParams }: PageProps<"/portal/setup/[slug]">) {
  return (
    <div className="frame" style={{ padding: 8 }}>
      <Suspense fallback={<div className="sheet" style={{ margin: 0 }}><div className="skel" style={{ margin: 40, height: 320 }} /></div>}>
        <Setup params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
