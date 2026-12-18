import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { getIdentity } from "@/lib/brand/identity";
import { BrandView } from "@/app/(brand)/brands/[slug]/brand/view";

export const metadata = { title: "Brand" };
export const maxDuration = 120;
export const instant = false;

const TABS = ["company", "voice", "category", "audiences", "kit"] as const;

/** The same brand page the team edits, opened inside the brand portal. */
export default async function PortalBrandPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const sp = await searchParams;
  await requireMember("/portal/login");
  const brand = await getBrand(slug);
  const [identity, hero] = await Promise.all([
    getIdentity(brand.id),
    db.execute(sql`select title, image_url as image from shop_products where brand_id = ${brand.id} and image_url is not null and coalesce(status, 'ACTIVE') = 'ACTIVE' order by total_inventory desc nulls last limit 1`).then((r) => (r.rows[0] as { title: string; image: string } | undefined) ?? null),
  ]);
  const tab = TABS.find((t) => t === sp.tab) ?? "company";
  return <BrandView slug={slug} name={brand.name} initial={identity} hero={hero} tab={tab} />;
}
