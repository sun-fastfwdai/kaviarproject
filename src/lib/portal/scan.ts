import "server-only";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { ask } from "../ai/client";
import { readPage } from "../ai/site";
import type { Field, Profile } from "../onboarding/types";
import { db, schema } from "../db";
import { pullImages, scanSite } from "../onboarding/iris";
import { shopifyProducts } from "../ai/site";
import { readWebsite } from "./website";
import { discoverSocials } from "./social-read";
import type { Item } from "./items";

export type ScanStep = "running" | "done" | "none";
/** What Cleo found on a brand's website when it joined: what the brand is, its products, its photos. Socials go to portal.socials. */
export type Scan = {
  at: string; site: string;
  info: { status: ScanStep; platform: string | null; category: string | null; currency: string | null; markets: string[] };
  products: { status: ScanStep; shopify: boolean; count: number; items: Item[]; imported?: number };
  photos: { status: ScanStep; urls: string[]; kept?: number };
  voice: { status: ScanStep }; // the profile itself lives in brands.onboarding.profile, shared with the admin
};

export const freshScan = (site: string): Scan => ({
  at: new Date().toISOString(), site,
  info: { status: "running", platform: null, category: null, currency: null, markets: [] },
  products: { status: "running", shopify: false, count: 0, items: [] },
  photos: { status: "running", urls: [] },
  voice: { status: "running" },
});

/** Sets one part of the scan in place — the parts finish at different times, so each writes only its own key. */
export async function setScanPart<K extends "info" | "products" | "photos" | "voice">(brandId: string, key: K, value: Scan[K]) {
  await db.update(schema.brands)
    .set({ portal: sql`jsonb_set(coalesce(${schema.brands.portal}, '{}'::jsonb), ${`{scan,${key}}`}::text[], ${JSON.stringify(value)}::jsonb)` })
    .where(eq(schema.brands.id, brandId));
}
export async function startScan(brandId: string, site: string) {
  await db.update(schema.brands).set({ portal: sql`coalesce(${schema.brands.portal}, '{}'::jsonb) || ${JSON.stringify({ scan: freshScan(site) })}::jsonb` }).where(eq(schema.brands.id, brandId));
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
      await setScanPart(brandId, "products", { status: items.length ? "done" : "none", shopify: Boolean(shop), count: products(items), items });
    })(),
    (async () => {
      const imgs = await pullImages(site).catch(() => []);
      const urls = [...new Set(imgs.filter((i) => i.w == null || i.w >= 500).map((i) => i.url))].filter((u) => !/\.svg(\?|$)|logo|icon|sprite/i.test(u)).slice(0, 12);
      await setScanPart(brandId, "photos", { status: urls.length ? "done" : "none", urls });
    })(),
    readVoice(brandId, brand, site).catch(async (e) => { console.error("voice", (e as Error).message); await setScanPart(brandId, "voice", { status: "none" }); }),
    discoverSocials(brandId, brand, site).catch((e) => console.error("socials", (e as Error).message)),
  ]);
}

export const scanRunning = (s: Scan | null | undefined) => Boolean(s && [s.info, s.products, s.photos, s.voice ?? { status: "done" }].some((p) => p.status === "running") && Date.now() - Date.parse(s.at) < 10 * 60_000);

const F = z.object({ value: z.string(), note: z.string().describe("Where on the site it came from, e.g. 'home page hero'; empty if obvious") });
const VoiceOut = z.object({ tagline: F, positioning: F, tone: F, audience: F, heroProducts: F });
export const VOICE_KEYS = ["tagline", "positioning", "tone", "audience", "heroProducts"] as const;
export type Voice = Record<(typeof VOICE_KEYS)[number], string>;
/** The voice fields of a brand profile, for the brand to read and edit; null when nothing is known yet. */
export const voiceOf = (profile: Profile | undefined): Voice | null =>
  profile && VOICE_KEYS.some((k) => profile[k]?.value) ? Object.fromEntries(VOICE_KEYS.map((k) => [k, profile[k]?.value ?? ""])) as Voice : null;

/**
 * Iris reads the brand's website for its voice: tagline, positioning, tone of voice, audience and hero products, in the brand's own
 * words where it can. Saved to the same brand profile the Kaviar team and the agents use, filling only what's still blank.
 */
async function readVoice(brandId: string, brand: string, site: string) {
  const page = await readPage(site).catch(() => null);
  const out = page ? await ask("iris", {
    effort: "low",
    system: `You are Iris, Kaviar's brand analyst. From ${brand}'s own website, write a short brand profile. Prefer the brand's own words. Each value under 25 words, plain, no hype.
tone: 3–5 adjectives, then a short line on how it speaks (e.g. "Calm, clinical, warm — explains like a dermatologist friend").
audience: who buys, in one phrase. heroProducts: up to 3 product names, comma separated.`,
    content: [`Website: ${page.url}`, `Title: ${page.title ?? ""}`, `Description: ${page.description ?? ""}`, page.text.slice(0, 15_000)].join("\n"),
    schema: VoiceOut,
  }) : null;
  if (out) {
    const [b] = await db.select({ o: schema.brands.onboarding }).from(schema.brands).where(eq(schema.brands.id, brandId));
    const prev: Profile = b?.o?.profile ?? {};
    const merged: Profile = { ...prev };
    // Only blanks are filled: a profile the team confirmed, or the brand edited, is never replaced.
    for (const k of VOICE_KEYS) if (!prev[k]?.value?.trim() && out[k].value.trim()) merged[k] = { value: out[k].value.trim(), from: "website", note: out[k].note || null } as Field;
    await db.update(schema.brands).set({ onboarding: sql`${schema.brands.onboarding} || ${JSON.stringify({ profile: merged })}::jsonb` }).where(eq(schema.brands.id, brandId));
  }
  await setScanPart(brandId, "voice", { status: out ? "done" : "none" });
}
