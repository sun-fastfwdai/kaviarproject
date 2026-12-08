import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { ask, type Block } from "../ai/client";
import { readAssets } from "../assets/storage";
import { readPage } from "../ai/site";
import type { Field, Profile } from "../onboarding/types";
import { db, schema } from "../db";
import { pullImages, scanSite } from "../onboarding/iris";
import { shopifyProducts } from "../ai/site";
import { findLogo, pickPhotos, saveLogo, savePhotos } from "./photos";
import { readWebsite } from "./website";
import { discoverSocials } from "./social-read";
import type { Item } from "./items";

export type ScanStep = "running" | "done" | "none";
/** What Cleo found on a brand's website when it joined: what the brand is, its products, its photos. Socials go to portal.socials. */
export type Scan = {
  at: string; site: string;
  info: { status: ScanStep; platform: string | null; category: string | null; currency: string | null; markets: string[] };
  products: { status: ScanStep; shopify: boolean; count: number; items: Item[]; imported?: number; brands?: string[] };
  photos: { status: ScanStep; urls: string[]; kept?: number };
  logo?: { status: ScanStep; url: string | null; saved?: boolean };
  voice: { status: ScanStep }; // the profile itself lives in brands.onboarding.profile, shared with the admin
};

export const freshScan = (site: string): Scan => ({
  at: new Date().toISOString(), site,
  info: { status: "running", platform: null, category: null, currency: null, markets: [] },
  products: { status: "running", shopify: false, count: 0, items: [] },
  photos: { status: "running", urls: [] },
  logo: { status: "running", url: null },
  voice: { status: "running" },
});

/** Sets one part of the scan in place — the parts finish at different times, so each writes only its own key. */
export async function setScanPart<K extends "info" | "products" | "photos" | "logo" | "voice">(brandId: string, key: K, value: Scan[K]) {
  await db.update(schema.brands)
    .set({ portal: sql`jsonb_set(coalesce(${schema.brands.portal}, '{}'::jsonb), ${`{scan,${key}}`}::text[], ${JSON.stringify(value)}::jsonb)` })
    .where(eq(schema.brands.id, brandId));
}
export async function startScan(brandId: string, site: string) {
  await db.update(schema.brands).set({ portal: sql`coalesce(${schema.brands.portal}, '{}'::jsonb) || ${JSON.stringify({ scan: freshScan(site) })}::jsonb` }).where(eq(schema.brands.id, brandId));
}

/** How many files of a kind the brand already has of its own (not made by Kaviar's AI, not finished ads). */
async function owned(brandId: string, kind: "logo" | "imagery") {
  const r = await db.execute(sql`select count(*)::int as n from brand_assets a where a.brand_id = ${brandId} and a.kind = ${kind}
    and coalesce(a.meta->>'ai', 'false') <> 'true' and a.meta->>'finished' is null and a.meta->>'source' is null`);
  return (r.rows[0] as { n: number }).n;
}

const products = (items: Item[]) => new Set(items.map((i) => i.name.toLowerCase())).size;

/**
 * Cleo checks the brand's website, all at once: what the brand is (platform, category, markets, currency), the products on the site
 * (and whether it's a Shopify store), product photos, and the social profiles it links to. Each part is saved as soon as it's done.
 */
export async function runScan(brandId: string, brand: string, site: string, opts: { setCurrency?: boolean } = {}) {
  await Promise.all([
    (async () => {
      const s = await scanSite(site, { name: brand }).catch(() => null);
      await setScanPart(brandId, "info", s?.ok
        ? { status: "done", platform: s.platform, category: s.category, currency: s.currency, markets: (s.markets ?? []).slice(0, 3).map(String) }
        : { status: "none", platform: null, category: null, currency: null, markets: [] });
      // A brand that just joined prices in its site's currency until it says otherwise.
      if (opts.setCurrency && s?.currency && /^[A-Z]{3}$/.test(s.currency)) await db.update(schema.brands).set({ currency: s.currency }).where(eq(schema.brands.id, brandId));
    })(),
    (async () => {
      const [r, shop] = await Promise.all([readWebsite(site).catch(() => null), shopifyProducts(site).catch(() => null)]);
      const items = (r?.items ?? []).slice(0, 300);
      await setScanPart(brandId, "products", { status: items.length ? "done" : "none", shopify: Boolean(shop), count: products(items), items, brands: (r?.brands ?? []).slice(0, 30) });
    })(),
    // Photos and the logo go straight into the brand's files (marked "from website") when it has none yet; the brand removes or replaces them.
    (async () => {
      const urls = await pickPhotos(brand, await pullImages(site).catch(() => [])).catch(() => []);
      const kept = urls.length && !(await owned(brandId, "imagery")) ? await savePhotos(brandId, urls, null).catch(() => 0) : 0;
      await setScanPart(brandId, "photos", { status: urls.length ? "done" : "none", urls, ...(kept ? { kept } : {}) });
    })(),
    (async () => {
      const logo = await findLogo(site, brand).catch(() => null);
      const saved = Boolean(logo && !(await owned(brandId, "logo")) && (await saveLogo(brandId, logo, null).then(() => true, () => false)));
      await setScanPart(brandId, "logo", { status: logo ? "done" : "none", url: logo?.url ?? null, saved });
    })(),
    readVoice(brandId, brand, site).catch(async (e) => { console.error("voice", (e as Error).message); await setScanPart(brandId, "voice", { status: "none" }); }),
    discoverSocials(brandId, brand, site).catch((e) => console.error("socials", (e as Error).message)),
  ]);
}

export const scanRunning = (s: Scan | null | undefined) => Boolean(s && [s.info, s.products, s.photos, s.logo ?? { status: "done" }, s.voice ?? { status: "done" }].some((p) => p.status === "running") && Date.now() - Date.parse(s.at) < 10 * 60_000);

const F = z.object({ value: z.string(), note: z.string().describe("Where on the site it came from, e.g. 'home page hero'; empty if obvious") });
const VoiceOut = z.object({ tagline: F, positioning: F, tone: F, audience: F, heroProducts: F });
export const VOICE_KEYS = ["tagline", "positioning", "tone", "audience", "heroProducts"] as const;
export type Voice = Record<(typeof VOICE_KEYS)[number], string>;
/** The voice fields of a brand profile, for the brand to read and edit; null when nothing is known yet. */
export const voiceOf = (profile: Profile | undefined): Voice | null =>
  profile && VOICE_KEYS.some((k) => profile[k]?.value) ? Object.fromEntries(VOICE_KEYS.map((k) => [k, profile[k]?.value ?? ""])) as Voice : null;

type Src = { id: string; name: string; website: string | null; socials?: import("./socials").Social[] };

/**
 * Everything Kaviar already has that says how the brand speaks: its website, its Shopify products, its social profiles
 * (bios, themes, who follows) and its latest brand book. Each source is named, so Iris can say where a value came from.
 */
async function voiceSources(b: Src): Promise<{ blocks: Block[]; from: string[] }> {
  const parts: string[] = [], from: string[] = [], blocks: Block[] = [];
  const [page, products, book] = await Promise.all([
    b.website ? readPage(b.website).catch(() => null) : null,
    db.execute(sql`select title, product_type as type from shop_products where brand_id = ${b.id} and status = 'ACTIVE' order by updated_at desc nulls last limit 40`).then((r) => r.rows as { title: string; type: string | null }[]).catch(() => []),
    readAssets(and(eq(schema.brandAssets.brandId, b.id), inArray(schema.brandAssets.kind, ["guidelines", "deck"]), eq(schema.brandAssets.mime, "application/pdf")), 1).catch(() => []),
  ]);
  if (page) { from.push("website"); parts.push(`WEBSITE ${page.url}\nTitle: ${page.title ?? ""}\nDescription: ${page.description ?? ""}\n${page.text.slice(0, 12_000)}`); }
  if (products.length) { from.push("products"); parts.push(`SHOPIFY PRODUCTS\n${products.map((p) => `- ${p.title}${p.type ? ` (${p.type})` : ""}`).join("\n")}`); }
  const social = (b.socials ?? []).filter((x) => x.read);
  if (social.length) { from.push("socials"); parts.push(`SOCIAL PROFILES\n${social.map((x) => `- ${x.platform} ${x.handle ?? ""}: ${x.read!.bio ?? ""} · themes: ${x.read!.themes.join(", ")} · followers: ${x.read!.audience?.who ?? ""}`).join("\n")}`); }
  const pdf = book[0];
  if (pdf && pdf.data.length < 8 * 1024 * 1024) { from.push("brand book"); blocks.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: Buffer.from(pdf.data).toString("base64") } }); }
  if (parts.length) blocks.push({ type: "text", text: parts.join("\n\n") });
  return { blocks, from };
}

/** Iris drafts the brand voice from those sources. Null when Kaviar has nothing to read yet. */
export async function draftVoice(b: Src): Promise<{ voice: Voice; from: string[] } | null> {
  const { blocks, from } = await voiceSources(b);
  if (!blocks.length) return null;
  const out = await ask("iris", {
    effort: "low",
    system: `You are Iris, Kaviar's brand analyst. From what ${b.name} publishes (website, products, social profiles, brand book), write a short brand profile. Prefer the brand's own words. Each value under 25 words, plain, no hype.
tone: 3–5 adjectives, then a short line on how it speaks (e.g. "Calm, clinical, warm — explains like a dermatologist friend").
audience: who buys, in one phrase. heroProducts: up to 3 product names, comma separated.
Tone, audience and positioning may be inferred from the products and categories when nothing else says. The tagline must be the brand's own words — leave it empty if no source has one.`,
    content: blocks,
    schema: VoiceOut,
  });
  if (!out) return null;
  return { voice: Object.fromEntries(VOICE_KEYS.map((k) => [k, out[k].value.trim()])) as Voice, from };
}

/** The scan's voice part: Iris's draft fills only blank fields of the brand profile the Kaviar team and the agents use. */
async function readVoice(brandId: string, brand: string, site: string) {
  const [b] = await db.select({ o: schema.brands.onboarding, portal: schema.brands.portal }).from(schema.brands).where(eq(schema.brands.id, brandId));
  const d = await draftVoice({ id: brandId, name: brand, website: site, socials: b?.portal?.socials });
  if (d) {
    const prev: Profile = b?.o?.profile ?? {};
    const merged: Profile = { ...prev };
    // Only blanks are filled: a profile the team confirmed, or the brand edited, is never replaced.
    for (const k of VOICE_KEYS) if (!prev[k]?.value?.trim() && d.voice[k]) merged[k] = { value: d.voice[k], from: "website", note: `Iris, from the ${d.from.join(", ")}` } as Field;
    await db.update(schema.brands).set({ onboarding: sql`${schema.brands.onboarding} || ${JSON.stringify({ profile: merged })}::jsonb` }).where(eq(schema.brands.id, brandId));
  }
  await setScanPart(brandId, "voice", { status: d ? "done" : "none" });
}

