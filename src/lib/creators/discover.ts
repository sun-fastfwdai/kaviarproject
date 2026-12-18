import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { fpCompetitorAds, fpCredits, fpUsage, fpDiscover, fpReady, type FpAd } from "../research/foreplay";
import { thHot, thReady, thTop, thVideos, type ThPost } from "../research/tikhub";
import { getCompete } from "../seo/bench";
import type { LibAd, RivalAds } from "../research/types";
import type { BrandPortal } from "../db/schema";
import { uniqueAds, type RefAd } from "./types";

/**
 * Discover: ads and videos worth copying the idea of, mixed on one wall. From the ad library Kaviar rents: the brand's competitors' ads
 * (or, with none yet, the longest-running ads in its category), else the Meta Ad Library read Iris already made (words only). From
 * TikTok: the videos people are watching, for the same search. Nothing invented fills the gap.
 */
/** "" both; or only ads, or only TikTok videos. */
export type Source = "" | "library" | "tt";
export type Filters = { q?: string; format?: "video" | "image" | "carousel" | null; platform?: string | null; minDays?: number | null; source?: Source; lang?: "en" | null; script?: "yes" | "no" | null };
type LibMore = { kind: "search"; cursor: string; q?: string } | { kind: "rivals"; page: number };
/** Where the next ads come from, for each place that has more. Null when none has. */
export type More = { lib?: LibMore; ttv?: { offset: number; q: string }[] } | null;
/** `total`: how many ads match across every page, when the ad library says; null when it is not known. */
type LibFound = { ads: RefAd[]; source: RefAd["source"]; credits: number | null; searched: boolean; more: LibMore | null; connected: boolean; topic: string | null; total: number | null };
/** `topic`: no competitors yet, so these are the top ads for what the brand sells. `tiktok`: TikTok was asked too, and `about` says for what. */
export type Found = Omit<LibFound, "more"> & { more: More; tiktok: boolean; about: string[] };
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

const fromTh = (p: ThPost): RefAd => ({
  id: `tt-${p.id}`, brand: `@${p.author}`, text: p.text, headline: null, cta: null, format: "video", image: p.cover, video: p.video, transcript: p.said ?? null,
  days: null, live: true, platforms: ["tiktok"], link: p.link, kinds: p.paid ? ["TikTok", "Paid partnership"] : ["TikTok"], hook: firstLine(p.said?.split("\n").slice(0, 2).map((l) => l.replace(/^[\d.]+s:\s*/, "")).join(" ")) ?? firstLine(p.text), source: "tiktok", stats: { views: p.views, likes: p.likes, posted: p.posted ?? null }, lang: p.lang, script: p.script,
});
/** English only, and whether TikTok has a script, apply to videos. A video with no language is left out of English. */
const keepTh = (p: ThPost, f: Filters) => (f.lang !== "en" || p.lang === "en") && (f.script !== "yes" || p.script) && (f.script !== "no" || !p.script);
const byViews = (a: RefAd, b: RefAd) => (b.stats?.views ?? 0) - (a.stats?.views ?? 0);
const HANDLE_Q = /^@?[A-Za-z0-9._]{2,32}$/;
/** One from each list in turn, so the wall is mixed. */
const deal = (lists: RefAd[][]) => { const out: RefAd[] = []; for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) out.push(l[i]); return out; };
/** TikTok has videos only, with no running time and no other platform. */
const tiktokFits = (f: Filters) => (!f.format || f.format === "video") && (!f.platform || f.platform === "tiktok") && !f.minDays;

const left = async (fresh = false) => (await fpUsage(fresh).catch(() => null))?.left ?? fpCredits();
const RIVALS = 5;
/** One page of the competitors' ads: page 0 is each one's 30 longest-running, page 1 the 30 after those, and so on. */
async function rivalAds(brand: Brand, f: Filters, page: number): Promise<{ ads: RefAd[]; more: boolean; total: number | null }> {
  const rivals = (await getCompete(brand.id).catch(() => null))?.rivals.slice(0, RIVALS) ?? [];
  const sets = await Promise.all(rivals.map((r) => fpCompetitorAds(brand.id, r.name, r.url, page).catch(() => null)));
  const ads = uniqueAds(sets.flatMap((s) => s?.ads ?? []).map(fromFp).filter((a) => match(a, { ...f, q: "" })).sort((a, b) => (b.days ?? 0) - (a.days ?? 0)));
  // The library counts each competitor's ads without our filters, so a total is shown only when nothing is filtered.
  const counts = sets.map((s) => s?.total), total = !f.format && !f.platform && !f.minDays && counts.length && counts.every((n) => typeof n === "number") ? (counts as number[]).reduce((a, b) => a + b, 0) : null;
  return { ads, more: page < 8 && sets.some((s) => s && s.next !== null), total };
}

async function library(brand: Brand, f: Filters): Promise<LibFound> {
  const q = f.q?.trim() ?? "";
  if (fpReady()) {
    if (q) {
      const r = await fpDiscover(brand.id, { q, format: f.format, platform: f.platform, minDays: f.minDays });
      if (r) return { ads: uniqueAds(r.ads.map(fromFp)), source: "live", credits: await left(), searched: true, more: r.next ? { kind: "search", cursor: r.next } : null, connected: true, topic: null, total: r.total };
    } else {
      // Nothing typed: the brand's own competitors, the ads each has kept running longest.
      const r = await rivalAds(brand, f, 0);
      if (r.ads.length) return { ads: r.ads, source: "live", credits: await left(), searched: false, more: r.more ? { kind: "rivals", page: 1 } : null, connected: true, topic: null, total: r.total };
    }
  }
  const R = schema.marketResearch;
  const rows = await db.select({ rivals: R.rivals }).from(R).where(and(eq(R.brandId, brand.id), sql`jsonb_array_length(${R.rivals}) > 0`)).orderBy(desc(R.updatedAt)).limit(2).catch(() => []);
  const seen = new Set<string>(), lib: RefAd[] = [];
  for (const r of rows) for (const rv of (r.rivals as RivalAds[]) ?? []) for (const a of rv.ads ?? []) if (!seen.has(a.id) && (a.bodies?.[0] || a.titles?.[0])) { seen.add(a.id); lib.push(fromLib(a)); }
  if (lib.length) { const ads = lib.filter((a) => match(a, f)).sort((a, b) => (b.days ?? 0) - (a.days ?? 0)); return { ads, source: "library", credits: null, searched: Boolean(q), more: null, connected: fpReady(), topic: null, total: ads.length }; }
  // A new brand: no competitors and no research yet. The ads that have run longest for what it sells, until its competitors are added.
  if (!q && fpReady()) for (const topic of topicsOf(brand)) {
    const r = await fpDiscover(brand.id, { q: topic, format: f.format, platform: f.platform, minDays: f.minDays }).catch(() => null);
    if (r?.ads.length) return { ads: uniqueAds(r.ads.map(fromFp)), source: "live", credits: await left(), searched: false, more: r.next ? { kind: "search", cursor: r.next, q: topic } : null, connected: true, topic, total: r.total };
  }
  return { ads: [], source: "live", credits: null, searched: Boolean(q), more: null, connected: fpReady(), topic: null, total: 0 };
}

/** What to look for on TikTok when nothing is typed: what the brand sells, else its competitors. */
async function aboutOf(brand: Brand): Promise<string[]> {
  const t = topicsOf(brand);
  return t.length ? t : ((await getCompete(brand.id).catch(() => null))?.rivals ?? []).map((r) => r.name.trim().slice(0, 60)).filter(Boolean).slice(0, 3);
}

export async function discover(brand: Brand, f: Filters): Promise<Found> {
  const src = f.source ?? "", q = f.q?.trim() ?? "", tt = src !== "library" && thReady() && tiktokFits(f);
  const handle = HANDLE_Q.test(q) ? q.replace(/^@/, "") : "";
  const hot = tt && handle ? await thHot(brand.id, handle).catch(() => null) : null;
  const about = tt ? (hot?.posts.length ? [q] : q ? [q] : await aboutOf(brand)) : [];
  const [lib, ...sets] = await Promise.all([src === "tt" ? null : library(brand, f), ...(hot?.posts.length ? [] : about.map((a) => thVideos(brand.id, a).catch(() => null)))]);
  let vids = (hot?.posts.length ? hot.posts : sets.flatMap((s) => s?.posts ?? [])).filter((p) => keepTh(p, f)).map(fromTh).sort(byViews);
  if (tt && !q && !vids.length) vids = ((await thTop(brand.id).catch(() => null))?.posts ?? []).map(fromTh); // nothing known, or nothing found: what TikTok is watching
  const ttv = sets.flatMap((s, i) => (s?.next != null ? [{ offset: s.next, q: about[i] }] : []));
  const more: NonNullable<More> = { ...(lib?.more ? { lib: lib.more } : {}), ...(ttv.length ? { ttv } : {}) };
  return {
    ads: uniqueAds(deal([lib?.ads ?? [], vids])), source: lib?.source ?? "tiktok", credits: lib?.credits ?? null, searched: Boolean(q),
    more: Object.keys(more).length ? more : null, connected: Boolean(lib?.connected) || thReady(), topic: lib?.topic ?? null, total: lib ? lib.total : 0, tiktok: vids.length > 0, about: q || !sets.some((s) => s?.posts.length) ? [] : about,
  };
}

/** The ads after the ones already shown, from every place that has more. Ad library credits: each new ad costs one; a page already read is kept. */
export async function discoverMore(brand: Brand, f: Filters, more: NonNullable<More>): Promise<{ ads: RefAd[]; more: More; credits: number | null } | null> {
  const asked = more.ttv ?? [];
  const [lib, ...sets] = await Promise.all([more.lib ? libraryMore(brand, f, more.lib) : null, ...asked.map((a) => thVideos(brand.id, a.q, a.offset).catch(() => null))]);
  if (!lib && !sets.some(Boolean)) return null;
  const ttv = sets.flatMap((s, i) => (s?.next != null ? [{ offset: s.next, q: asked[i].q }] : []));
  const next: NonNullable<More> = { ...(lib?.more ? { lib: lib.more } : {}), ...(ttv.length ? { ttv } : {}) };
  const vids = sets.flatMap((s) => s?.posts ?? []).filter((p) => keepTh(p, f)).map(fromTh).sort(byViews);
  return { ads: uniqueAds(deal([lib?.ads ?? [], vids])), more: Object.keys(next).length ? next : null, credits: lib?.credits ?? null };
}

async function libraryMore(brand: Brand, f: Filters, more: LibMore): Promise<{ ads: RefAd[]; more: LibMore | null; credits: number | null } | null> {
  if (!fpReady()) return null;
  if (more.kind === "search") {
    const q = more.q ?? f.q?.trim() ?? "";
    const r = q ? await fpDiscover(brand.id, { q, format: f.format, platform: f.platform, minDays: f.minDays }, more.cursor) : null;
    return r ? { ads: uniqueAds(r.ads.map(fromFp)), more: r.next ? { kind: "search", cursor: r.next, ...(more.q ? { q: more.q } : {}) } : null, credits: await left(true) } : null;
  }
  const r = await rivalAds(brand, f, more.page);
  return { ads: r.ads, more: r.more ? { kind: "rivals", page: more.page + 1 } : null, credits: await left(true) };
}

/** Find one ad again by its id, wherever Discover got it from. */
export async function findAd(brand: Brand, id: string): Promise<RefAd | null> {
  return (await discover(brand, {})).ads.find((a) => a.id === id) ?? null;
}
