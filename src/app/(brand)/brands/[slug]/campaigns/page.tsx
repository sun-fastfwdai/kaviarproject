import { getBrand, getConnections } from "@/lib/queries/brands";
import { getPlans } from "@/lib/growth/plans";
import { campaignLines } from "@/lib/queries/growth";
import { parseRange } from "@/lib/queries/common";
import { REASON_NAME } from "@/lib/growth/plans-rules";
import { Bar } from "@/components/shell/parts";
import { db } from "@/lib/db";
import { sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { CampaignsView, type Row } from "./view";

export const metadata = { title: "Ad Campaigns" };

/**
 * Campaigns, the way an ad platform lists them: one row a campaign — Kaviar's own and anything else on the ad account — with its delivery,
 * budget and what it really brought back over the chosen days (spend from Meta, orders and sales from Shopify). Kaviar's suggestions sit
 * in the same table, marked Recommended. Each Kaviar campaign opens its own page; one made elsewhere opens in Ads Manager.
 */
export default async function CampaignsPage({ params, searchParams }: PageProps<"/brands/[slug]/campaigns">) {
  const { slug } = await params, sp = await searchParams;
  const days = parseRange(sp.days);
  if (sp.new === "1") redirect(`/brands/${slug}/campaigns/new`); // older links to the Create campaign window
  const brand = await getBrand(slug), conns = await getConnections(brand.id), base = `/brands/${slug}`;
  const [plans, lines, metaPics] = await Promise.all([getPlans({ id: brand.id, currency: brand.currency ?? null, timezone: brand.timezone }), campaignLines(brand.id, brand.timezone, days).catch(() => []),
    db.execute(sql`select campaign_id as id, thumbnail_url as url from meta_ads where brand_id = ${brand.id} and thumbnail_url is not null order by created_time desc nulls last`).then((r) => r.rows as { id: string; url: string }[]).catch(() => [])]);
  const picsOf = (id: string) => metaPics.filter((x) => x.id === id).map((x) => x.url).slice(0, 4);
  const account = conns.meta?.externalId ? conns.meta.externalId.replace(/^act_/, "") : null;
  const ours = new Set(plans.list.map((p) => p.meta?.campaignId).filter(Boolean) as string[]);
  const rows: Row[] = [];
  for (const p of plans.list) {
    const line = p.meta ? lines.find((l) => l.id === p.meta!.campaignId) : undefined, placed = Object.keys(p.meta?.placed ?? {}).length;
    const status: Row["status"] = p.meta ? (line?.status === "ACTIVE" ? "active" : "paused") : p.stage === "review" ? "review" : p.stage === "ready" ? "ready" : p.stage === "suggested" && p.reason !== "own" ? "recommended" : "draft";
    const ads = p.ads ? p.ads.review + p.ads.approved : 0, page = `${base}/campaigns/${encodeURIComponent(p.key)}`;
    rows.push({
      key: p.key, href: page, name: p.title, sub: p.c.product, image: p.image, status, thumbs: p.ads?.thumbs.length ? p.ads.thumbs : p.meta ? picsOf(p.meta.campaignId) : [],
      reason: p.reason === "own" ? null : REASON_NAME[p.reason], urgent: p.urgent,
      ads, review: p.ads?.review ?? 0, daily: line?.daily ?? p.meta?.daily ?? p.budget / Math.max(1, p.days),
      results: line ? { spend: line.spend, orders: line.orders, revenue: line.revenue, clicks: line.clicks } : null,
      toggle: p.meta && placed ? { on: status === "active", daily: p.meta.daily, days: p.days, spent: line?.spend ?? 0 } : null,
      onMeta: Boolean(p.meta),
      action: status === "recommended" || (status === "draft" && !ads) ? { label: "Create ads", href: `${page}/create` } : status === "review" ? { label: `Review ${p.ads?.review ?? ""}`.trim(), href: page } : status === "ready" ? { label: "Publish", href: page } : null,
    });
  }
  // What runs on the ad account that Kaviar didn't make: listed too, so the table is the whole account.
  for (const l of lines) if (!ours.has(l.id)) rows.push({
    key: `m:${l.id}`, href: `https://adsmanager.facebook.com/adsmanager/manage/campaigns?${account ? `act=${account}&` : ""}selected_campaign_ids=${l.id}`, external: true,
    name: l.name, sub: "Made in Ads Manager", image: null, thumbs: picsOf(l.id), status: l.status === "ACTIVE" ? "active" : "paused", reason: null, urgent: false,
    ads: l.ads, review: 0, daily: l.daily, results: { spend: l.spend, orders: l.orders, revenue: l.revenue, clicks: l.clicks }, toggle: null, action: null,
  });
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: base }, { label: "Ad Campaigns" }]} />
      <CampaignsView slug={slug} currency={brand.currency ?? "USD"} days={days} rows={rows} connected={{ meta: Boolean(conns.meta && ["connected", "sample"].includes(conns.meta.status)), amazon: Boolean(conns.amazonAds && ["connected", "sample"].includes(conns.amazonAds.status)), tiktok: false }} />
    </>
  );
}
