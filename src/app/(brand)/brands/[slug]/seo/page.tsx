import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { getBrand } from "@/lib/queries/brands";
import { currentAudit, getStore, storeLine } from "@/lib/seo/run";
import { ago } from "@/lib/format";
import { Bar } from "@/components/shell/parts";
import { NeedsSource } from "@/components/ui";
import { StoreView } from "./view";
import { scores, type Audit, type Fix } from "@/lib/seo/types";
import { benchGaps } from "@/lib/seo/bench";
import { summary } from "@/lib/queries/growth";
import { money, num } from "@/lib/format";
import { pctDelta, type Tile } from "@/lib/growth/trend";
import { searchConsole } from "@/lib/google/search-console";
import { SearchCard } from "./search-ui";

export const metadata = { title: "Store" };
export const maxDuration = 300; // "Check again" reads the whole store and Cleo writes the replacements

/** What stops Google and AI assistants from finding and describing this store, each with its fix — and a switch to let Kaviar fix it. */
export default async function SeoPage({ params }: PageProps<"/brands/[slug]/seo">) {
  const { slug } = await params;
  const brand = await getBrand(slug);
  const base = `/brands/${slug}`, crumbs = [{ label: brand.name, href: base }, { label: "Store" }, { label: "Shopify Store" }];
  const store = await getStore(brand.id);
  if (!store.access.connected) return (<><Bar crumbs={crumbs} /><div className="scroll" style={{ padding: 24 }}><NeedsSource slug={slug} provider="shopify" what="the products, pictures and pages Kaviar checks" /></div></>);
  const F = schema.storeFixes;
  const rows = await db.select().from(F).where(eq(F.brandId, brand.id)).orderBy(asc(F.productTitle), asc(F.kind), asc(F.key)).limit(2000);
  const fixes: Fix[] = rows.map((r) => ({ id: r.id, kind: r.kind, productGid: r.productGid, productTitle: r.productTitle, handle: r.handle, image: r.image, problem: r.problem, before: r.before, after: r.after,
    status: r.status, by: r.by, appliedAt: r.appliedAt ? ago(r.appliedAt) : null, error: r.error }));
  const audit: Audit | null = await currentAudit(brand.id, store.audit);
  const shop = store.access.shop ?? "";
  // The store's last 30 days, from its own orders.
  const [s, bench, g, handles] = await Promise.all([summary(brand.id, brand.timezone, 30), benchGaps(brand.id).catch(() => null), searchConsole(brand.id),
    db.select({ id: schema.shopProducts.id, handle: schema.shopProducts.handle }).from(schema.shopProducts).where(eq(schema.shopProducts.brandId, brand.id))]);
  const admin = shop ? `https://admin.shopify.com/store/${shop.replace(".myshopify.com", "")}` : null;
  const cur = brand.currency ?? "USD", data = `${base}/shopify`;
  const kpis: Tile[] = s.orders || s.prevRevenue ? [
    { label: "Sales · 30 days", icon: "trend-up", value: money(s.revenue, cur), delta: pctDelta(s.revenue, s.prevRevenue), href: data, hint: "From Shopify orders, after refunds — against the 30 days before" },
    { label: "Orders", icon: "bag", value: num(s.orders), sub: "last 30 days", href: data },
    { label: "Average order", icon: "receipt", value: s.orders ? money(s.revenue / s.orders, cur) : "–", sub: "sales ÷ orders", href: data },
    { label: "New customers", icon: "user", value: num(s.newCustomers), sub: "first order in 30 days", href: `${data}?tab=customers` },
  ] : [];
  return (
    <>
      <Bar crumbs={crumbs} />
      <StoreView slug={slug} brand={brand.name} audit={audit} scores={audit ? scores(audit) : null} checked={store.audit ? ago(new Date(store.audit.at)) : null} auto={store.auto} canFix={store.access.canFix}
        allow={`/api/shopify/install?brand=${slug}&shop=${encodeURIComponent(shop)}&write=1`} admin={admin}
        search={<SearchCard g={g} slug={slug} admin={admin} products={Object.fromEntries(handles.filter((h) => h.handle).map((h) => [h.handle!.toLowerCase(), Number(h.id)]))} />}
        kpis={kpis} stands={bench?.stands ?? {}} base={bench ? { sites: bench.sites, gaps: bench.gaps } : null}
        fixes={fixes} runs={store.runs.slice(0, 8).map((r) => ({ when: ago(new Date(r.at)), line: storeLine(r), auto: r.by === "schedule" }))} />
    </>
  );
}
