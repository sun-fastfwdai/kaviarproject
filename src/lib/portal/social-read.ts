import "server-only";
import { z } from "zod";
import { ask } from "../ai/client";
import { eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { readPage, shopifyProducts } from "../ai/site";
import { detect, platformOf, type Platform, type Social, type SocialRead } from "./socials";

/**
 * Reads a brand's public social profile: what the page itself shows (name, followers, posts, bio) and Kaviar AI's read of what the brand
 * posts and who follows it. Follower numbers are copied from the page, never estimated; when a platform hides the profile behind a login,
 * the profile is "blocked" and the Kaviar team reads it instead (or Instagram comes in through the brand's Meta login).
 */
export async function readSocial(url: string, platform: Platform, brand: string): Promise<{ read: SocialRead | null; status: "read" | "blocked" | "other" }> {
  const page = await readPage(url).catch(() => null);
  if (!page) return { read: null, status: "blocked" };
  const text = [page.title, page.description, page.siteName, page.text.slice(0, 12_000)].filter(Boolean).join("\n");
  const got = await ask("kaviar", {
    system: `You read a brand's public ${platformOf(platform).name} profile page.
Copy what the page shows: the display name, the follower (or subscriber) count and the number of posts or videos — as plain numbers ("12.3K" is 12300) and only when the page shows them; otherwise null. Copy the bio.
Then, from the posts, captions and comments on the page: up to 4 short themes they post about (2–4 words each), and who follows — "who" is one short phrase like "Women 25–34 into skincare routines", plus up to 4 interests. Keep it plain; if the page doesn't show enough to tell, audience is null.
If the page is a login wall, a cookie wall or doesn't show this profile, set blocked to true.
The brand is ${brand}. If the profile clearly belongs to someone else (another person or business, not ${brand} or its founder), set otherOwner to true.`,
    content: `${url}\n\n${text}`,
    schema: z.object({
      blocked: z.boolean(), otherOwner: z.boolean(), name: z.string().nullable(), followers: z.number().int().nonnegative().nullable(), posts: z.number().int().nonnegative().nullable(),
      bio: z.string().nullable(), themes: z.array(z.string()).max(4), audience: z.object({ who: z.string(), interests: z.array(z.string()).max(4) }).nullable(),
    }),
  });
  if (!got || got.blocked) return { read: null, status: "blocked" };
  if (got.otherOwner) return { read: null, status: "other" };
  const { name, followers, posts, bio, themes, audience } = got;
  return { read: { name, followers, posts, bio: bio?.slice(0, 300) ?? null, themes, audience, at: new Date().toISOString() }, status: "read" };
}

// Links on a website that point at a post, a share box or a search, not at the brand's own profile.
const NOT_PROFILE = /sharer|share\?|\/share|intent\/|\/p\/|\/reel\/|\/status\/|watch\?|\/pin\/|\/hashtag\/|\/search|\/explore\/|\/dialog\//i;

/** The social profiles a brand's website links to (its header and footer), one per platform, and whether the site runs on Shopify. */
export async function findSocials(origin: string): Promise<{ socials: Social[]; shopify: boolean }> {
  const [home, shop] = await Promise.all([readPage(origin).catch(() => null), shopifyProducts(origin).catch(() => null)]);
  const seen = new Set<Platform>(), socials: Social[] = [];
  for (const l of home?.links ?? []) {
    const d = detect(l.href);
    if (!d || d.platform === "other" || !d.handle || seen.has(d.platform) || NOT_PROFILE.test(l.href)) continue;
    seen.add(d.platform);
    socials.push({ ...d, at: new Date().toISOString(), by: "Website", status: "reading", read: null });
    if (socials.length >= 6) break;
  }
  return { socials, shopify: Boolean(shop?.length) };
}

/** Reads every profile still marked "reading", one at a time, saving each as it's done. */
export async function readFoundSocials(brandId: string, brand: string) {
  const [b] = await db.select({ portal: schema.brands.portal }).from(schema.brands).where(eq(schema.brands.id, brandId));
  for (const s of (b?.portal?.socials ?? []).filter((x) => x.status === "reading")) {
    const r = await readSocial(s.url, s.platform, brand).catch(() => ({ read: null, status: "blocked" as const }));
    const [now] = await db.select({ portal: schema.brands.portal }).from(schema.brands).where(eq(schema.brands.id, brandId));
    const socials = (now?.portal?.socials ?? []).map((x) => (x.url === s.url ? { ...x, status: r.status, read: r.read } : x));
    await db.update(schema.brands).set({ portal: sql`${schema.brands.portal} || ${JSON.stringify({ socials })}::jsonb` }).where(eq(schema.brands.id, brandId));
  }
}

/** A new brand's website, scanned once: its social profiles join any the brand already added, then each is read. */
export async function discoverSocials(brandId: string, brand: string, origin: string) {
  const found = await findSocials(origin);
  const [b] = await db.select({ portal: schema.brands.portal }).from(schema.brands).where(eq(schema.brands.id, brandId));
  const have = b?.portal?.socials ?? [];
  const socials = [...have, ...found.socials.filter((f) => !have.some((h) => h.platform === f.platform))];
  await db.update(schema.brands).set({ portal: sql`${schema.brands.portal} || ${JSON.stringify({ socials, site: { shopify: found.shopify } })}::jsonb` }).where(eq(schema.brands.id, brandId));
  if (socials.some((s) => s.status === "reading")) await readFoundSocials(brandId, brand);
}
