import "server-only";
import { after } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "../db";
import type { BrandPortal } from "../db/schema";
import { slugify } from "../format";
import { freshScan, runScan } from "./scan";

async function freeSlug(name: string) {
  const base0 = slugify(name).slice(0, 40) || "brand";
  // Words the portal uses as pages can't be a brand's address.
  const base = ["login", "join", "setup", "start", "api"].includes(base0) ? `${base0}-brand` : base0;
  for (let n = 1; n < 100; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    const [hit] = await db.select({ id: schema.brands.id }).from(schema.brands).where(eq(schema.brands.slug, slug)).limit(1);
    if (!hit) return slug;
  }
  return `${base}-${Date.now().toString(36)}`;
}

/**
 * A brand made in the portal, by the brand itself or by its agency. With a website, Cleo checks it after the answer is sent: what the
 * brand is, its products (Shopify or not), photos, voice and socials. Whoever made it still has to be put on it (member_brands).
 */
/** A brand the team adds. No signup flag, so the brand does not see the first-run setup when they sign in. */
export async function createTeamBrand(v: { name: string; site: string | null; memberId: string }): Promise<{ id: string; slug: string }> {
  const [b] = await db.insert(schema.brands).values({ slug: await freeSlug(v.name), name: v.name, website: v.site, createdBy: v.memberId }).returning({ id: schema.brands.id, slug: schema.brands.slug });
  return b;
}

export async function newBrand(v: { name: string; site: string | null; memberId: string; by: string; invited: boolean }): Promise<{ id: string; slug: string }> {
  const portal: BrandPortal = { signup: { at: new Date().toISOString(), by: v.by, invited: v.invited }, ...(v.site ? { scan: freshScan(v.site) } : {}) };
  const [b] = await db.insert(schema.brands).values({ slug: await freeSlug(v.name), name: v.name, website: v.site, createdBy: v.memberId, portal }).returning({ id: schema.brands.id, slug: schema.brands.slug });
  const site = v.site;
  if (site) after(() => runScan(b.id, v.name, site, { setCurrency: true }).catch((e) => console.error("scan", (e as Error).message)));
  return b;
}
