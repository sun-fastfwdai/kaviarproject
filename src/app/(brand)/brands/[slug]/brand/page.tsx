import { getBrand } from "@/lib/queries/brands";
import { getIdentity } from "@/lib/brand/identity";
import { db } from "@/lib/db";
import { sql } from "drizzle-orm";
import { Bar } from "@/components/shell/parts";
import { BrandView } from "./view";

export const metadata = { title: "Shopify Brand" };
export const maxDuration = 120; // Iris reads the store, the website and Instagram while the brand waits

/** Brand: who the brand is (strategy) and how it looks (kit) — read from what it is connected to, edited here, used by every ad. */
export default async function BrandPage({ params, searchParams }: PageProps<"/brands/[slug]/brand">) {
  const { slug } = await params, sp = await searchParams;
  const brand = await getBrand(slug);
  const [identity, hero] = await Promise.all([
    getIdentity(brand.id),
    db.execute(sql`select title, image_url as image from shop_products where brand_id = ${brand.id} and image_url is not null and coalesce(status, 'ACTIVE') = 'ACTIVE' order by total_inventory desc nulls last limit 1`).then((r) => (r.rows[0] as { title: string; image: string } | undefined) ?? null),
  ]);
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Shopify Brand" }]} />
      <BrandView slug={slug} name={brand.name} initial={identity} hero={hero} tab={(["company", "voice", "category", "audiences", "kit"] as const).find((t) => t === sp.tab) ?? "company"} />
    </>
  );
}
