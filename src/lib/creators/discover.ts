import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { fpCompetitorAds, fpCredits, fpUsage, fpDiscover, fpReady, type FpAd } from "../research/foreplay";
import { getCompete } from "../seo/bench";
import type { LibAd, RivalAds } from "../research/types";
import type { BrandPortal } from "../db/schema";
import { uniqueAds, type RefAd } from "./types";

/**
 * Discover: competitor ads worth copying the idea of. Two places they come from, best first — the ad library Kaviar rents (every
 * advertiser, with the video), then the Meta Ad Library read Iris already made for this brand (words only). A new brand with neither
 * sees the longest-running ads in its own category. Nothing invented fills the gap.
 */
export type Filters = { q?: string; format?: "video" | "image" | "carousel" | null; platform?: string | null; minDays?: number | null };
/** Where the next ads come from: the next page of a search, or the next page of each competitor's ads. Null when there are no more. */
export type More = { kind: "search"; cursor: string; q?: string } | { kind: "rivals"; page: number } | null;
/** `topic`: no competitors yet, so these are the top ads for what the brand sells. */
export type Found = { ads: RefAd[]; source: RefAd["source"]; credits: number | null; searched: boolean; more: More; connected: boolean; topic: string | null };
type Brand = { id: string; name: string; category?: string | null; portal?: BrandPortal | null };

const NOISE = /(^|\s)(retail|retailer|store|shop|multi-brand|brand|brands|b2b|distribution|wholesale|online|e-?commerce|dermatologist-led|&|and)(?=\s|$)/gi;
/** What a brand sells, in a word or two to search ads by, best guess first: from its category, else from what Cleo read on its website.
 * "Beauty retail · K-Beauty multi-brand store" → "Beauty", then "K-Beauty". */
export function topicsOf(b: Brand): string[] {
  const out: string[] = [];
  for (const c of [b.category, b.portal?.scan?.info?.category]) for (const part of (c ?? "").split(/[·|,/;()]/)) {
    const w = part.replace(NOISE, " ").replace(/\s+/g, " ").trim().slice(0, 40);
    for (const t of [w, w.split(" ")[0]]) if (t.length >= 3 && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out.slice(0, 3);
}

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
async function rivalAds(brand: Brand, f: Filters, page: number): Promise<{ ads: RefAd[]; more: boolean }> {
  const rivals = (await getCompete(brand.id).catch(() => null))?.rivals.slice(0, RIVALS) ?? [];
  const sets = await Promise.all(rivals.map((r) => fpCompetitorAds(brand.id, r.name, r.url, page).catch(() => null)));
  const ads = uniqueAds(sets.flatMap((s) => s?.ads ?? []).map(fromFp).filter((a) => match(a, { ...f, q: "" })).sort((a, b) => (b.days ?? 0) - (a.days ?? 0)));
  return { ads, more: page < 8 && sets.some((s) => s && s.next !== null) };
}

export async function discover(brand: Brand, f: Filters): Promise<Found> {
  const q = f.q?.trim() ?? "";
  if (fpReady()) {
    if (q) {
      const r = await fpDiscover(brand.id, { q, format: f.format, platform: f.platform, minDays: f.minDays });
      if (r) return { ads: uniqueAds(r.ads.map(fromFp)), source: "live", credits: await left(), searched: true, more: r.next ? { kind: "search", cursor: r.next } : null, connected: true, topic: null };
    } else {
      // Nothing typed: the brand's own competitors, the ads each has kept running longest.
      const r = await rivalAds(brand, f, 0);
      if (r.ads.length) return { ads: r.ads, source: "live", credits: await left(), searched: false, more: r.more ? { kind: "rivals", page: 1 } : null, connected: true, topic: null };
    }
  }
  const R = schema.marketResearch;
  const rows = await db.select({ rivals: R.rivals }).from(R).where(and(eq(R.brandId, brand.id), sql`jsonb_array_length(${R.rivals}) > 0`)).orderBy(desc(R.updatedAt)).limit(2).catch(() => []);
  const seen = new Set<string>(), lib: RefAd[] = [];
  for (const r of rows) for (const rv of (r.rivals as RivalAds[]) ?? []) for (const a of rv.ads ?? []) if (!seen.has(a.id) && (a.bodies?.[0] || a.titles?.[0])) { seen.add(a.id); lib.push(fromLib(a)); }
  if (lib.length) return { ads: lib.filter((a) => match(a, f)).sort((a, b) => (b.days ?? 0) - (a.days ?? 0)), source: "library", credits: null, searched: Boolean(q), more: null, connected: fpReady(), topic: null };
  // A new brand: no competitors and no research yet. The ads that have run longest for what it sells, until its competitors are added.
  if (!q && fpReady()) for (const topic of topicsOf(brand)) {
    const r = await fpDiscover(brand.id, { q: topic, format: f.format, platform: f.platform, minDays: f.minDays }).catch(() => null);
    if (r?.ads.length) return { ads: uniqueAds(r.ads.map(fromFp)), source: "live", credits: await left(), searched: false, more: r.next ? { kind: "search", cursor: r.next, q: topic } : null, connected: true, topic };
  }
  return { ads: [], source: "live", credits: null, searched: Boolean(q), more: null, connected: fpReady(), topic: null };
}

/** The ads after the ones already shown. Each new ad costs a credit; a page already read is kept and costs nothing. */
export async function discoverMore(brand: Brand, f: Filters, more: NonNullable<More>): Promise<{ ads: RefAd[]; more: More; credits: number | null } | null> {
  if (!fpReady()) return null;
  if (more.kind === "search") {
    const q = more.q ?? f.q?.trim() ?? "";
    const r = q ? await fpDiscover(brand.id, { q, format: f.format, platform: f.platform, minDays: f.minDays }, more.cursor) : null;
    return r ? { ads: uniqueAds(r.ads.map(fromFp)), more: r.next ? { kind: "search", cursor: r.next } : null, credits: await left(true) } : null;
  }
  const r = await rivalAds(brand, f, more.page);
  return { ads: r.ads, more: r.more ? { kind: "rivals", page: more.page + 1 } : null, credits: await left(true) };
}

/** Find one ad again by its id, wherever Discover got it from. */
export async function findAd(brand: Brand, id: string): Promise<RefAd | null> {
  return (await discover(brand, {})).ads.find((a) => a.id === id) ?? null;
}
