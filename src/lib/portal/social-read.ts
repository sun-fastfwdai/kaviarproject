import "server-only";
import { z } from "zod";
import { ask } from "../ai/client";
import { eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { readPage, shopifyProducts } from "../ai/site";
import { detect, platformOf, type Platform, type Social, type SocialRead } from "./socials";
import { igProfile } from "../meta/instagram";

const Read = z.object({
  blocked: z.boolean(), otherOwner: z.boolean(), name: z.string().nullable(), followers: z.number().int().nonnegative().nullable(), posts: z.number().int().nonnegative().nullable(),
  bio: z.string().nullable(), themes: z.array(z.string()).max(4), audience: z.object({ who: z.string(), interests: z.array(z.string()).max(4) }).nullable(),
});
type Result = { read: SocialRead | null; status: "read" | "blocked" | "other" };

/** Kaviar AI's read of a profile: themes and who follows, from what the profile shows. Counts are copied, never estimated. */
async function judge(platform: Platform, brand: string, url: string, text: string) {
  return ask("kaviar", {
    system: `You read a brand's public ${platformOf(platform).name} profile.
Copy what it shows: the display name, the follower (or subscriber) count and the number of posts or videos — as plain numbers ("12.3K" is 12300) and only when shown; otherwise null. Copy the bio.
Then, from the posts, captions and comments: up to 4 short themes they post about (2–4 words each), and who follows — "who" is one short phrase like "Women 25–34 into skincare routines", plus up to 4 interests. Keep it plain; if there isn't enough to tell, audience is null.
If it is a login wall, a cookie wall or doesn't show this profile, set blocked to true.
The brand is ${brand}. If the profile clearly belongs to someone else (another person or business, not ${brand} or its founder), set otherOwner to true.`,
    content: `${url}\n\n${text}`,
    schema: Read,
  });
}

const done = (r: z.infer<typeof Read> | null, exact?: { name: string | null; followers: number | null; posts: number | null; bio: string | null }): Result => {
  if (!exact && (!r || r.blocked)) return { read: null, status: "blocked" };
  if (r?.otherOwner) return { read: null, status: "other" };
  const v = { name: r?.name ?? null, followers: r?.followers ?? null, posts: r?.posts ?? null, bio: r?.bio ?? null, ...(exact ?? {}) };
  return { read: { ...v, bio: v.bio?.slice(0, 300) ?? null, themes: r?.themes ?? [], audience: r?.audience ?? null, at: new Date().toISOString() }, status: "read" };
};

/**
 * Reads a brand's social profile: name, followers, posts and bio, and Kaviar AI's read of what it posts and who follows.
 * Instagram comes through Meta's official Business Discovery when the brand has given Kaviar its Meta login (Instagram shows
 * a login wall to servers); everything else is read from the public page. When neither works the profile is "blocked".
 */
export async function readSocial(url: string, platform: Platform, brand: string, brandId?: string): Promise<Result> {
  if (platform === "instagram" && brandId) {
    const handle = detect(url)?.handle;
    const p = handle ? await igProfile(brandId, handle).catch(() => null) : null;
    if (p && p !== "personal") {
      const posts = p.recent.map((m) => `- ${m.type ?? "post"}${m.at ? ` ${m.at.slice(0, 10)}` : ""} · ${m.likes ?? "?"} likes · ${m.comments ?? "?"} comments: ${m.caption.replace(/\s+/g, " ")}`).join("\n");
      const text = `@${p.username} · ${p.name ?? ""}\nFollowers: ${p.followers ?? "?"} · Posts: ${p.posts ?? "?"}\nBio: ${p.bio ?? ""}\nWebsite: ${p.website ?? ""}\nLatest posts:\n${posts}`;
      const r = await judge(platform, brand, url, text);
      return done(r && p.own ? { ...r, otherOwner: false } : r, { name: p.name, followers: p.followers, posts: p.posts, bio: p.bio });
    }
  }
  const page = await readPage(url).catch(() => null);
  if (!page) return { read: null, status: "blocked" };
  return done(await judge(platform, brand, url, [page.title, page.description, page.siteName, page.text.slice(0, 12_000)].filter(Boolean).join("\n")));
}

// Links on a website that point at a post, a share box or a search, not at the brand's own profile.
const NOT_PROFILE = /sharer|share\?|\/share|intent\/|\/p\/|\/reel\/|\/status\/|watch\?|\/pin\/|\/hashtag\/|\/search|\/explore\/|\/dialog\//i;

/** The social profiles a brand's website links to (its header and footer), one per platform, and whether the site runs on Shopify. */
export async function findSocials(origin: string): Promise<{ socials: Social[]; shopify: boolean }> {
  const [home, shop] = await Promise.all([readPage(origin).catch(() => null), shopifyProducts(origin).catch(() => null)]);
  const seen = new Set<Platform>(), socials: Social[] = [];
  for (const l of home?.links ?? []) {
    const d = detect(l.href);
    if (!d || d.platform === "other" || seen.has(d.platform) || NOT_PROFILE.test(l.href) || new URL(d.url).pathname.length < 2) continue;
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
    const r = await readSocial(s.url, s.platform, brand, brandId).catch(() => ({ read: null, status: "blocked" as const }));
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
