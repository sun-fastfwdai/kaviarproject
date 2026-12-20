import { getBrand, getConnections } from "@/lib/queries/brands";
import { getPlans } from "@/lib/growth/plans";
import { money } from "@/lib/format";
import { adStylesFor } from "@/lib/creative/ad-styles";
import { and, desc, eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { Bar } from "@/components/shell/parts";
import { NewCampaign } from "./chat";

export const metadata = { title: "New campaign" };
export const maxDuration = 800; // an ad style from the gallery is drawn while the brand waits

/**
 * A new campaign, asked for the way you'd ask a person: say it in your own words or type @ for the product, and Remy asks only for what
 * is missing — who sees it, a daily budget, how long it runs. A card shows the campaign; "Create campaign" makes it and opens its ads
 * pipeline. Nothing is spent until the brand publishes it and switches it on.
 */
export default async function NewCampaignPage({ params, searchParams }: PageProps<"/brands/[slug]/campaigns/new">) {
  const { slug } = await params;
  const sp = await searchParams;
  const asked = sp.ads === "meta" || sp.ads === "amazon" || sp.ads === "tiktok" ? sp.ads : null;
  const brand = await getBrand(slug), conns = await getConnections(brand.id), base = `/brands/${slug}`;
  const live = (status?: string) => status === "connected" || status === "sample";
  const connected = { meta: live(conns.meta?.status), amazon: live(conns.amazonAds?.status), tiktok: false };
  const ads = asked && connected[asked] ? asked : (["meta", "amazon", "tiktok"] as const).find((id) => connected[id]) ?? null;
  const A = schema.brandAssets;
  const [plans, gallery, people] = await Promise.all([getPlans({ id: brand.id, currency: brand.currency ?? null, timezone: brand.timezone }), adStylesFor(brand.id),
    db.select({ id: A.id, name: A.name }).from(A).where(and(eq(A.brandId, brand.id), eq(A.kind, "character"))).orderBy(desc(A.createdAt)).limit(6)]);
  const page = (key: string) => `${base}/campaigns/${encodeURIComponent(key)}`;
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: base }, { label: "Ad Campaigns", href: `${base}/campaigns` }, { label: "New campaign" }]} />
      <NewCampaign slug={slug} brand={brand.name} currency={brand.currency ?? "USD"} minBudget={plans.minBudget} styles={gallery.styles} stylePrice={gallery.price}
        connected={connected} ads={ads}
        products={plans.options.products.map((x) => ({ title: x.title, price: money(x.price, plans.currency), stock: x.stock, image: x.image }))}
        audiences={plans.options.audiences} characters={people.map((c) => ({ id: c.id, name: c.name }))}
        suggested={plans.list.filter((q) => q.stage === "suggested" && q.reason !== "own" && !q.ads).slice(0, 2).map((q) => ({ title: q.title, product: q.c.product, image: q.image, href: `${page(q.key)}/create` }))}
        waiting={plans.list.filter((q) => !q.meta && (q.ads?.review ?? 0) > 0).slice(0, 3).map((q) => ({ title: q.title, review: q.ads?.review ?? 0, thumbs: q.ads?.thumbs ?? [], image: q.image, href: page(q.key) }))}
        campaigns={plans.list.map((q) => ({ key: q.key, title: q.title, product: q.c.product, ads: q.ads ? q.ads.review + q.ads.approved : 0, onMeta: Boolean(q.meta), own: q.reason === "own" }))} />
    </>
  );
}
