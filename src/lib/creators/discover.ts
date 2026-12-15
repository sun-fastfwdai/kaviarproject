import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { fpCompetitorAds, fpCredits, fpUsage, fpDiscover, fpReady, type FpAd } from "../research/foreplay";
import { getCompete } from "../seo/bench";
import type { LibAd, RivalAds } from "../research/types";
import { uniqueAds, type RefAd } from "./types";

/**
 * Discover: competitor ads worth copying the idea of. Three places they come from, best first — the ad library Kaviar rents (every
 * advertiser, with the video), the Meta Ad Library read Iris already made for this brand (words only), and example ads so the screen
 * and the brief flow can be used before either is there.
 */
export type Filters = { q?: string; format?: "video" | "image" | "carousel" | null; platform?: string | null; minDays?: number | null };
/** Where the next ads come from: the next page of a search, or the next page of each competitor's ads. Null when there are no more. */
export type More = { kind: "search"; cursor: string } | { kind: "rivals"; page: number } | null;
export type Found = { ads: RefAd[]; source: RefAd["source"]; credits: number | null; searched: boolean; more: More; connected: boolean };

const firstLine = (t: string | null | undefined) => { const l = (t ?? "").split(/(?<=[.!?])\s|\n/)[0]?.trim() ?? ""; return l ? (l.length > 90 ? `${l.slice(0, 88)}…` : l) : null; };
const fromFp = (a: FpAd): RefAd => ({
  id: a.id, fid: a.fid ?? null, brand: a.brand, text: a.text, headline: a.headline, cta: a.cta, format: a.format, image: a.image, video: a.video, transcript: a.timed ?? a.transcript,
  days: a.days, live: a.live, platforms: a.platforms, link: a.link, kinds: a.tags?.content ?? [], hook: firstLine(a.transcript) ?? a.headline ?? firstLine(a.text), source: "live",
  read: a.tags || a.productAt != null || a.seconds != null ? { emotions: a.tags?.emotions ?? [], persona: a.tags?.persona ?? null, targeting: a.tags?.targeting ?? null, category: a.tags?.category ?? null, niches: a.tags?.niches ?? [], productAt: a.productAt ?? null, seconds: a.seconds ?? null } : null,
});
const fromLib = (a: LibAd): RefAd => {
  const start = a.start ? Date.parse(a.start) : NaN, text = a.bodies?.[0] ?? "";
  return {
    id: `lib-${a.id}`, brand: a.page, text: text.slice(0, 800), headline: a.titles?.[0] ?? null, cta: null, format: "other", image: null, video: null, transcript: a.captions?.[0] ?? null,
    days: Number.isFinite(start) ? Math.max(0, Math.floor(((a.stop ? Date.parse(a.stop) : Date.now()) - start) / 86_400_000)) : null, live: !a.stop, platforms: a.platforms ?? [], link: null,
    kinds: [], hook: a.titles?.[0] ?? firstLine(text), source: "library",
  };
};

const match = (a: RefAd, f: Filters) =>
  (!f.format || a.format === f.format) && (!f.platform || !a.platforms.length || a.platforms.some((p) => p.toLowerCase().includes(f.platform!))) && (!f.minDays || (a.days ?? 0) >= f.minDays)
  && (!f.q || `${a.brand} ${a.text} ${a.headline ?? ""} ${a.transcript ?? ""} ${a.kinds.join(" ")}`.toLowerCase().includes(f.q.toLowerCase()));

const left = async (fresh = false) => (await fpUsage(fresh).catch(() => null))?.left ?? fpCredits();
const RIVALS = 5;
/** One page of the competitors' ads: page 0 is each one's 30 longest-running, page 1 the 30 after those, and so on. */
async function rivalAds(brand: { id: string }, f: Filters, page: number): Promise<{ ads: RefAd[]; more: boolean }> {
  const rivals = (await getCompete(brand.id).catch(() => null))?.rivals.slice(0, RIVALS) ?? [];
  const sets = await Promise.all(rivals.map((r) => fpCompetitorAds(brand.id, r.name, r.url, page).catch(() => null)));
  const ads = uniqueAds(sets.flatMap((s) => s?.ads ?? []).map(fromFp).filter((a) => match(a, { ...f, q: "" })).sort((a, b) => (b.days ?? 0) - (a.days ?? 0)));
  return { ads, more: page < 8 && sets.some((s) => s && s.next !== null) };
}

export async function discover(brand: { id: string; name: string }, f: Filters): Promise<Found> {
  const q = f.q?.trim() ?? "";
  if (fpReady()) {
    if (q) {
      const r = await fpDiscover(brand.id, { q, format: f.format, platform: f.platform, minDays: f.minDays });
      if (r) return { ads: uniqueAds(r.ads.map(fromFp)), source: "live", credits: await left(), searched: true, more: r.next ? { kind: "search", cursor: r.next } : null, connected: true };
    } else {
      // Nothing typed: the brand's own competitors, the ads each has kept running longest.
      const r = await rivalAds(brand, f, 0);
      if (r.ads.length) return { ads: r.ads, source: "live", credits: await left(), searched: false, more: r.more ? { kind: "rivals", page: 1 } : null, connected: true };
    }
  }
  const R = schema.marketResearch;
  const rows = await db.select({ rivals: R.rivals }).from(R).where(and(eq(R.brandId, brand.id), sql`jsonb_array_length(${R.rivals}) > 0`)).orderBy(desc(R.updatedAt)).limit(2).catch(() => []);
  const seen = new Set<string>(), lib: RefAd[] = [];
  for (const r of rows) for (const rv of (r.rivals as RivalAds[]) ?? []) for (const a of rv.ads ?? []) if (!seen.has(a.id) && (a.bodies?.[0] || a.titles?.[0])) { seen.add(a.id); lib.push(fromLib(a)); }
  if (lib.length) return { ads: lib.filter((a) => match(a, f)).sort((a, b) => (b.days ?? 0) - (a.days ?? 0)), source: "library", credits: null, searched: Boolean(q), more: null, connected: fpReady() };
  return { ads: SAMPLE_ADS.filter((a) => match(a, f)), source: "sample", credits: null, searched: Boolean(q), more: null, connected: fpReady() };
}

/** The ads after the ones already shown. Each new ad costs a credit; a page already read is kept and costs nothing. */
export async function discoverMore(brand: { id: string; name: string }, f: Filters, more: NonNullable<More>): Promise<{ ads: RefAd[]; more: More; credits: number | null } | null> {
  if (!fpReady()) return null;
  if (more.kind === "search") {
    const q = f.q?.trim() ?? "";
    const r = q ? await fpDiscover(brand.id, { q, format: f.format, platform: f.platform, minDays: f.minDays }, more.cursor) : null;
    return r ? { ads: uniqueAds(r.ads.map(fromFp)), more: r.next ? { kind: "search", cursor: r.next } : null, credits: await left(true) } : null;
  }
  const r = await rivalAds(brand, f, more.page);
  return { ads: r.ads, more: r.more ? { kind: "rivals", page: more.page + 1 } : null, credits: await left(true) };
}

/** Find one ad again by its id, wherever Discover got it from. */
export async function findAd(brand: { id: string; name: string }, id: string): Promise<RefAd | null> {
  const s = SAMPLE_ADS.find((a) => a.id === id);
  if (s) return s;
  return (await discover(brand, {})).ads.find((a) => a.id === id) ?? null;
}

const sample = (n: number, brand: string, kinds: string[], days: number, platforms: string[], tone: string, hook: string, transcript: string, text: string, cta = "Shop now"): RefAd => ({
  id: `sample-${n}`, brand, text, headline: null, cta, format: "video", image: null, video: null, transcript, days, live: true, platforms, link: null, kinds, hook, source: "sample", tone,
});
/** Example ads: invented brands, written the way long-running creator ads are. Marked Sample wherever they show. */
export const SAMPLE_ADS: RefAd[] = [
  sample(1, "Luma Skin", ["Before & after", "UGC"], 214, ["instagram", "tiktok"], "#B99A7A", "I stopped wearing foundation after week three.",
    "0.0s: I stopped wearing foundation after week three.\n3.2s: This is my skin in January. Red, flaky, angry.\n7.5s: I changed one thing. This barrier cream, every night.\n12.0s: Week one, less redness. Week three, this.\n17.4s: No filter. Same bathroom light.\n21.0s: If your skin feels tight by lunch, try it.",
    "Three weeks. One cream. Same bathroom light. See what changed for 40,000 people with dry, reactive skin."),
  sample(2, "Dewdrop", ["Problem–solution", "UGC"], 167, ["tiktok"], "#8D9A86", "If your sunscreen pills under makeup, watch this.",
    "0.0s: If your sunscreen pills under makeup, watch this.\n2.8s: It's not your makeup. It's the silicone in your SPF.\n6.4s: This one is water-based. Watch it sink in.\n11.0s: Ten seconds. No white cast. Foundation straight on top.\n16.2s: I've used it every day since March.",
    "Pilling isn't your fault. A water-based SPF 50 that disappears in ten seconds and sits under anything."),
  sample(3, "Rootwell", ["Testimonial"], 301, ["instagram", "facebook"], "#9E8F80", "My hairdresser asked what I was doing differently.",
    "0.0s: My hairdresser asked what I was doing differently.\n3.5s: I'd been losing hair at my temples for a year after my second baby.\n8.1s: I started this scalp serum in the spring. Two pumps, at night.\n13.0s: Month two, baby hairs. Month four, she noticed.\n18.6s: I'm not going back.",
    "\"My hairdresser noticed before I did.\" A nightly scalp serum for thinning at the temples."),
  sample(4, "Kindred Coffee", ["Product demo"], 96, ["instagram"], "#7E6A58", "Barista coffee in forty seconds, no machine.",
    "0.0s: Barista coffee in forty seconds, no machine.\n2.4s: One sachet. Hot water. That's the whole recipe.\n6.0s: It's real espresso, frozen and dried the same day it's pulled.\n11.2s: Stir, add milk if you want.\n15.0s: I take these on every work trip now.",
    "Real espresso, dried the day it's pulled. One sachet, hot water, forty seconds.", "Try it"),
  sample(5, "Veil Beauty", ["Before & after"], 188, ["tiktok", "instagram"], "#C8B8A6", "Half my face, one coat. Look at the difference.",
    "0.0s: Half my face, one coat. Look at the difference.\n3.0s: Left side, nothing. Right side, the tint.\n6.8s: It's skincare first. Niacinamide and SPF 30.\n10.5s: It doesn't settle into lines. I checked at 6pm.\n15.0s: Twelve shades. I'm in Sand.",
    "One coat, half a face. A skin tint with niacinamide and SPF 30 that still looks like skin at 6pm."),
  sample(6, "Softer Days", ["Problem–solution"], 143, ["facebook", "instagram"], "#B8A48C", "Your body wash is why your legs itch in winter.",
    "0.0s: Your body wash is why your legs itch in winter.\n3.1s: Most of them strip the oil your skin makes.\n7.0s: This one is a cream with colloidal oat. No sulfates.\n11.4s: I stopped needing lotion after showers.\n15.8s: It's the big bottle, it lasts two months.",
    "Itchy legs every winter? It may be your body wash. A sulfate-free oat cream wash."),
  sample(7, "Halo Hair", ["Product demo", "UGC"], 122, ["tiktok"], "#7E8B95", "Heatless curls. I slept in this.",
    "0.0s: Heatless curls. I slept in this.\n2.6s: Damp hair, wrap from the front, clip, done.\n7.2s: It's satin so there's no frizz and no dent.\n11.0s: Morning. Take it out. Shake.\n14.5s: These lasted until dinner.",
    "Curls while you sleep. A satin wrap that leaves no dent and no frizz."),
  sample(8, "Nori Glow", ["Testimonial", "UGC"], 256, ["instagram", "tiktok"], "#A3927E", "I've tried every vitamin C. This is the one I finished.",
    "0.0s: I've tried every vitamin C. This is the one I finished.\n3.4s: The others went orange in a month or stung.\n7.8s: This comes as a powder. You mix it fresh.\n12.0s: Dark spots from last summer, mostly gone by week six.\n17.0s: Second bottle now.",
    "A vitamin C you mix fresh, so it never turns. \"The first one I actually finished.\""),
  sample(9, "Plume", ["Before & after", "Product demo"], 77, ["tiktok"], "#C2A59B", "Watch what this does to a lash in thirty seconds.",
    "0.0s: Watch what this does to a lash in thirty seconds.\n2.9s: Bare lash. One coat. Two coats.\n7.5s: It's a tubing mascara, so it comes off with warm water.\n11.6s: No panda eyes at the gym.\n14.8s: Under twenty dollars.",
    "Tubing mascara: two coats on, warm water off. No smudge by evening."),
  sample(10, "Tidewater", ["Problem–solution", "Testimonial"], 199, ["facebook"], "#8AA0A6", "I was washing my hair every day. It was the water.",
    "0.0s: I was washing my hair every day. It was the water.\n3.3s: Hard water leaves minerals on your scalp. That's the grease.\n8.0s: This filter screws on in a minute. No tools.\n12.5s: Day three, I skipped a wash for the first time in years.\n17.2s: Change the cartridge every three months.",
    "Greasy by day two? It may be your water. A shower filter that fits in a minute."),
  sample(11, "Fern & Clay", ["Product demo"], 64, ["instagram"], "#9AA38C", "A clay mask that doesn't crack. Here's why.",
    "0.0s: A clay mask that doesn't crack. Here's why.\n2.7s: Most masks dry out and pull. This one stays creamy.\n6.9s: Ten minutes. Rinse.\n10.2s: Pores on my nose, before and after. Same light.\n14.0s: Once a week is enough.",
    "A clay mask that stays creamy for ten minutes and rinses clean."),
  sample(12, "Sola", ["Testimonial"], 232, ["instagram", "facebook"], "#B79F8A", "I'm forty-six. People ask if I've had something done.",
    "0.0s: I'm forty-six. People ask if I've had something done.\n3.8s: I haven't. I started a retinal serum last year.\n8.2s: Not retinol. Retinal. It works faster and I didn't peel.\n13.0s: Every other night, then every night.\n17.5s: This is ten months.",
    "Retinal, not retinol: faster, with less peeling. \"People ask if I've had something done.\""),
];
