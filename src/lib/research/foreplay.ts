import "server-only";
import { createHash } from "node:crypto";
import { read, write } from "../seo/run";

/**
 * Foreplay's API (public.api.foreplay.co): competitors' ads from Meta's Ad Library — the US included — with the real picture or video,
 * the thumbnail, the transcript of a video and how long each has run. One ad costs one credit. Its terms: an ad's words and details may
 * be kept up to 30 days; pictures and videos are shown from Foreplay's own links, never copied into Kaviar. The key goes in Vercel as
 * FOREPLAY_API_KEY; without it, nothing here runs.
 */
const API = "https://public.api.foreplay.co";
const KEEP = 3 * 86_400_000; // a brand's ads are read again after three days (their media links are Foreplay's, and may change)
export const fpKey = () => process.env.FOREPLAY_API_KEY?.trim() || process.env.FOREPLAY_KEY?.trim() || null;
export const fpReady = () => Boolean(fpKey());

type Card = { image?: string | null; video?: string | null; headline?: string | null; description?: string | null };
type RawAd = {
  id?: string; ad_id?: string; brand_id?: string; name?: string; brand_name?: string | null; brand?: { name?: string | null } | null; description?: string | null; headline?: string | null; cta_title?: string | null;
  display_format?: string | null; image?: string | null; video?: string | null; thumbnail?: string | null; full_transcription?: string | null;
  live?: boolean; started_running?: number | string | null; running_duration?: { days?: number } | number | null; publisher_platform?: string[]; link_url?: string | null; cards?: Card[] | null;
  timestamped_transcription?: unknown;
  niches?: string[] | null; categories?: string[] | null; product_category?: string | null; market_target?: string | null; creative_targeting?: string | null;
  emotional_drivers?: Record<string, number> | null; content_filter?: Record<string, number> | string | boolean | null; persona?: { age?: string; gender?: string } | null;
  time_product_was_mentioned?: number | null; video_duration?: number | null;
};
type RawBrand = { id: string; name?: string; url?: string; websites?: string[]; ads_count?: number; active_ads_count?: number };
/** One competitor ad as Kaviar uses it. Media are Foreplay's links. */
export type FpAd = {
  id: string; brand: string; text: string; headline: string | null; cta: string | null; format: "image" | "video" | "carousel" | "other";
  image: string | null; video: string | null; transcript: string | null; days: number | null; live: boolean; platforms: string[]; link: string | null;
  cards?: string[]; // a carousel's card pictures, in order
  fid?: string | null; // Foreplay's own id for the ad (its single-ad endpoint wants this one; "id" is Meta's Ad Library id)
  tags?: FpTags | null; // how Foreplay categorises the ad
  timed?: string | null; // a video's words with the second each line starts at: "3.2s: line", one a line
  productAt?: number | null; // the second the product is first mentioned
  seconds?: number | null; // how long the video is
};
/**
 * How Foreplay categorises an ad: its niche and product category, the kind of content (testimonial, UGC, promotion, before and after…),
 * the emotions it plays on, the persona it shows and who it targets. Foreplay's own analysis — a reading, not a measurement.
 */
export type FpTags = { niches: string[]; category: string | null; market: string | null; targeting: string | null; content: string[]; emotions: string[]; persona: string | null };
/** `next` is where the following page starts: null when there is none, missing on a read kept from before pages were followed. */
export type FpBrand = { at: string; id: string; name: string; ads: FpAd[]; next?: string | null; total?: number | null };

let credits: { left: number; at: number } | null = null;
/** Credits left this month, as Foreplay last reported them on a reply. Null until a call has been made. */
export const fpCredits = () => credits?.left ?? null;
let bearer: boolean | null = null; // Foreplay's examples send the key bare; its spec says Bearer — whichever it accepts is kept
async function get<T>(path: string, params: Record<string, string | number | boolean | string[]>): Promise<T | null> {
  const key = fpKey();
  if (!key) return null;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (Array.isArray(v)) v.forEach((x) => q.append(k, x)); else q.set(k, String(v));
  for (const b of bearer == null ? [false, true] : [bearer]) {
    const r = await fetch(`${API}${path}?${q}`, { headers: { Authorization: b ? `Bearer ${key}` : key, accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (r?.status === 401 && bearer == null) continue;
    if (!r?.ok) { if (r) console.error("foreplay", path, r.status, (await r.text().catch(() => "")).slice(0, 160)); return null; }
    bearer = b;
    const left = Number(r.headers.get("x-credits-remaining") ?? r.headers.get("x-credit-remaining"));
    if (Number.isFinite(left) && left >= 0) credits = { left, at: Date.now() };
    // Ad ids are larger than a JS number. Parsing them as numbers rounds the last digits, so two ads become one.
    const text = await r.text();
    const safe = text.replace(/([:\[,]\s*)(-?\d{16,})(?=\s*[,}\]])/g, '$1"$2"');
    return JSON.parse(safe) as T;
  }
  return null;
}
/** Where the next page of a list starts, as Foreplay hands it back. Null when the list has ended. */
const cursorOf = (j: unknown): string | null => { const c = (j as { metadata?: { cursor?: unknown } } | null)?.metadata?.cursor; return c == null || c === "" ? null : String(c).slice(0, 2000); };
/** How many results there are across every page, as Foreplay sends it with each page (free). Null when it does not say. */
export const countOf = (j: unknown): number | null => { const c = (j as { metadata?: { count?: unknown } } | null)?.metadata?.count, n = Number(c); return c != null && Number.isInteger(n) && n >= 0 ? n : null; };
const list = <T,>(j: unknown): T[] => (Array.isArray(j) ? j : Array.isArray((j as { data?: unknown })?.data) ? (j as { data: T[] }).data : []) as T[];

let usage: { left: number; total: number; at: number } | null = null;
/** Credits left this billing month, asked from Foreplay (a free call), kept ten minutes. */
export async function fpUsage(fresh = false): Promise<{ left: number; total: number } | null> {
  if (!fresh && usage && Date.now() - usage.at < 600_000) return usage;
  const j = await get<{ data?: { remaining_credits?: number; total_credits?: number } }>("/api/usage", {}).catch(() => null);
  const left = j?.data?.remaining_credits, total = j?.data?.total_credits;
  if (typeof left !== "number") return credits ? { left: credits.left, total: 0 } : null;
  usage = { left, total: typeof total === "number" ? total : 0, at: Date.now() };
  return usage;
}

/** Ad words as people read them: Foreplay's text carries HTML line breaks and entities. */
export const plainText = (v: string) => v.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, " ").replace(/<[a-z/][^>]*$/i, " ")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/\uFFFD/g, "").replace(/\s+/g, " ").trim();
const CONTENT: Record<string, string> = { Facts_and_Stats: "Facts & stats", Features_and_Benefits: "Features & benefits", Promotion_and_Discount: "Promotion", Testimonial_Review: "Testimonial",
  UGC: "UGC", Us_vs_Them: "Us vs them", Before_and_After: "Before & after", Podcast: "Podcast", Reasons_why: "Reasons why", Media_and_Press: "Press", Unboxing: "Unboxing",
  Green_Screen: "Green screen", Holiday_Seasonal: "Seasonal" };
const cap = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);
function tagsOf(a: RawAd): FpTags | null {
  const cf = a.content_filter && typeof a.content_filter === "object" ? Object.entries(a.content_filter).filter(([k, v]) => CONTENT[k] && typeof v === "number" && v > 0) : [];
  cf.sort((x, y) => y[1] - x[1]);
  const content = cf.filter(([, v], i) => v >= 0.5 || (i === 0 && v >= 0.2)).slice(0, 3).map(([k]) => CONTENT[k]);
  const ed = a.emotional_drivers && typeof a.emotional_drivers === "object" ? Object.entries(a.emotional_drivers).filter(([, v]) => typeof v === "number") : [];
  const top = Math.max(1, ...ed.map(([, v]) => v));
  const emotions = top > 1 ? ed.filter(([, v]) => v > 1).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([k]) => cap(k)) : [];
  const p = a.persona, persona = p && [p.gender, p.age].some((v) => v && v !== "unknown") ? [p.gender && p.gender !== "unknown" ? cap(p.gender) : null, p.age && p.age !== "unknown" ? p.age : null].filter(Boolean).join(" ") : null;
  const niches = (a.niches ?? []).filter((v) => typeof v === "string" && v).map((v) => cap(v.replace(/[_-]+/g, " "))).slice(0, 3);
  const category = (a.product_category ?? a.categories?.[0] ?? null)?.toString().replace(/[_-]+/g, " ") || null;
  const t: FpTags = { niches, category: category ? cap(category) : null, market: a.market_target ? a.market_target.toUpperCase() : null, targeting: a.creative_targeting ? plainText(a.creative_targeting).slice(0, 200) : null, content, emotions, persona };
  return niches.length || t.category || content.length || emotions.length || persona || t.targeting ? t : null;
}
const daysOf = (a: RawAd): number | null => {
  const rd = typeof a.running_duration === "number" ? a.running_duration : a.running_duration?.days;
  if (typeof rd === "number" && rd >= 0) return Math.round(rd);
  const s = typeof a.started_running === "string" ? Date.parse(a.started_running) : typeof a.started_running === "number" ? (a.started_running < 1e12 ? a.started_running * 1000 : a.started_running) : NaN;
  return Number.isFinite(s) ? Math.max(0, Math.floor((Date.now() - s) / 86_400_000)) : null;
};
/** A video's transcript line by line, each with the second it starts at. */
function timedOf(a: RawAd): string | null {
  const rows = Array.isArray(a.timestamped_transcription) ? (a.timestamped_transcription as unknown[]) : [];
  const lines = rows.map((r) => (r && typeof r === "object" ? (r as { startTime?: number; sentence?: string }) : null))
    .filter((r): r is { startTime: number; sentence: string } => Boolean(r && typeof r.startTime === "number" && typeof r.sentence === "string" && r.sentence.trim()))
    .map((r) => `${Math.max(0, r.startTime).toFixed(1)}s: ${plainText(r.sentence)}`);
  return lines.length ? lines.slice(0, 40).join("\n").slice(0, 3000) : null;
}
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
function toAd(a: RawAd, brand: string): FpAd | null {
  const id = a.ad_id ?? a.id;
  if (!id) return null;
  const card = a.cards?.find((c) => c.image || c.video);
  const f = String(a.display_format ?? "").toLowerCase();
  const video = a.video ?? card?.video ?? null, image = a.image ?? a.thumbnail ?? card?.image ?? null;
  return {
    id: String(id), brand, text: plainText(String(a.description ?? card?.description ?? "")).slice(0, 800), headline: plainText(a.headline ?? card?.headline ?? "") || null, cta: a.cta_title ?? null,
    format: f.includes("video") ? "video" : f.includes("carousel") || f.includes("multi") ? "carousel" : f === "image" ? "image" : video ? "video" : image ? "image" : "other",
    image, video, transcript: a.full_transcription ? plainText(a.full_transcription).slice(0, 1500) : null,
    days: daysOf(a), live: a.live !== false, platforms: a.publisher_platform ?? [], link: a.link_url ?? null,
    cards: (a.cards ?? []).map((c) => c.image).filter((u): u is string => typeof u === "string" && /^https:\/\//.test(u)).slice(0, 8),
    fid: a.id && a.id !== id ? String(a.id) : null, tags: tagsOf(a),
    timed: timedOf(a), productAt: num(a.time_product_was_mentioned), seconds: num(a.video_duration),
  };
}

/** A competitor on Foreplay, by its website when Kaviar knows it, else by name. */
async function findBrand(name: string, website?: string | null): Promise<RawBrand | null> {
  const host = website ? (() => { try { return new URL(/^https?:\/\//.test(website) ? website : `https://${website}`).hostname.replace(/^www\./, ""); } catch { return null; } })() : null;
  if (host) { const b = list<RawBrand>(await get("/api/brand/getBrandsByDomain", { domain: host, limit: 3 }))[0]; if (b?.id) return b; }
  const found = list<RawBrand>(await get("/api/discovery/brands", { query: name, limit: 5 }));
  const n = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  return found.find((b) => (b.name ?? "").toLowerCase().replace(/[^a-z0-9]/g, "") === n) ?? found.sort((a, b) => (b.active_ads_count ?? b.ads_count ?? 0) - (a.active_ads_count ?? a.ads_count ?? 0))[0] ?? null;
}

/**
 * A competitor's ads that have run longest — the ones they kept paying for — with their pictures, videos and transcripts. Kept for three
 * days per brand (about 30 credits each read).
 */
export async function fpCompetitorAds(brandId: string, name: string, website?: string | null, page = 0): Promise<FpBrand | null> {
  if (!fpReady() || page < 0 || page > 8) return null;
  const base = `foreplay3:${name.toLowerCase().slice(0, 60)}`, k = page ? `${base}:p${page}` : base, was = await read<FpBrand>(brandId, k).catch(() => null);
  if (was?.at && Date.now() - Date.parse(was.at) < KEEP) return was;
  // A later page starts where the one before it ended.
  let id: string | null = null, label = name, cursor: string | null = null;
  if (page) {
    let prev = await fpCompetitorAds(brandId, name, website, page - 1);
    if (prev && prev.next === undefined && page === 1) prev = await firstPage(brandId, base, name, website); // kept from before pages were followed: read again for its end
    if (!prev?.next) return prev ? { at: prev.at, id: prev.id, name: prev.name, ads: [], next: null } : null;
    id = prev.id; label = prev.name; cursor = prev.next;
  } else return firstPage(brandId, base, name, website);
  const j = await get<unknown>("/api/brand/getAdsByBrandId", { brand_ids: [id], order: "longest_running", limit: 30, cursor, running_duration_min_days: 1 });
  if (j == null) return null;
  const ads = list<RawAd>(j).map((a) => toAd(a, label)).filter((a): a is FpAd => Boolean(a && (a.image || a.video || a.text)));
  const out: FpBrand = { at: new Date().toISOString(), id, name: label, ads, next: list<RawAd>(j).length < 30 ? null : cursorOf(j), total: countOf(j) };
  await write(brandId, k, out as unknown as Record<string, unknown>);
  return out;
}
async function firstPage(brandId: string, k: string, name: string, website?: string | null): Promise<FpBrand | null> {
  const b = await findBrand(name, website);
  if (!b?.id) return null;
  const j = await get<unknown>("/api/brand/getAdsByBrandId", { brand_ids: [b.id], order: "longest_running", limit: 30, running_duration_min_days: 1 });
  const raw = list<RawAd>(j), ads = raw.map((a) => toAd(a, b.name ?? name)).filter((a): a is FpAd => Boolean(a && (a.image || a.video || a.text)));
  const out: FpBrand = { at: new Date().toISOString(), id: b.id, name: b.name ?? name, ads, next: raw.length < 30 ? null : cursorOf(j), total: countOf(j) };
  await write(brandId, k, out as unknown as Record<string, unknown>);
  return out;
}

/** Whether a picture link opens as a picture now — checked before a model is shown it, so a stale link never fails a whole request. */
export async function imageOk(url: string | null | undefined): Promise<boolean> {
  if (!url || !/^https:\/\//.test(url)) return false;
  const ok = (r: Response | null) => Boolean(r?.ok && (r.headers.get("content-type") ?? "").startsWith("image/"));
  const head = await fetch(url, { method: "HEAD", cache: "no-store", signal: AbortSignal.timeout(6000) }).catch(() => null);
  if (ok(head)) return true;
  const part = await fetch(url, { headers: { Range: "bytes=0-1023" }, cache: "no-store", signal: AbortSignal.timeout(6000) }).catch(() => null);
  return ok(part);
}

/** What a video says with its times ("0.0s: …"), from Foreplay's timestamped transcript, whatever shape it comes in. */
function timed(v: unknown): string | null {
  if (typeof v === "string") return plainText(v).slice(0, 3000) || null;
  if (!Array.isArray(v)) return null;
  const lines = v.map((x) => {
    if (!x || typeof x !== "object") return null;
    const o = x as Record<string, unknown>, t = Number(o.start ?? o.start_time ?? o.time ?? o.from), w = String(o.text ?? o.sentence ?? o.word ?? "").trim();
    return w ? `${Number.isFinite(t) ? `${(t > 1000 ? t / 1000 : t).toFixed(1)}s: ` : ""}${plainText(w)}` : null;
  }).filter(Boolean);
  return lines.length ? lines.join("\n").slice(0, 3000) : null;
}

/**
 * A competitor's Facebook Page as Foreplay has it: its newest live ads with their pictures and videos (about 40 credits), kept three days.
 * Used to put a picture to the Ad Library's ads — Meta's API gives their words and numbers, not the creative; the two share Meta's ad id.
 */
export async function fpPageAds(brandId: string, pageId: string, name: string): Promise<FpAd[]> {
  if (!fpReady() || !/^\d{5,25}$/.test(pageId)) return [];
  const k = `fppage:${pageId}`, was = await read<{ at: string; ads: FpAd[] }>(brandId, k).catch(() => null);
  if (was?.at && Date.now() - Date.parse(was.at) < KEEP) return was.ads ?? [];
  const raw = list<RawAd>(await get("/api/brand/getAdsByPageId", { page_id: pageId, order: "newest", live: true, limit: 40 }));
  const ads = raw.map((a) => toAd(a, name)).filter((a): a is FpAd => Boolean(a && (a.image || a.video)));
  await write(brandId, k, { at: new Date().toISOString(), ads } as unknown as Record<string, unknown>);
  return ads;
}

/** One ad, read fresh by Foreplay's own id (1 credit): today's media links, every card of a carousel, and the transcript with times. */
export async function fpAd(id: string): Promise<(FpAd & { timed: string | null }) | null> {
  if (!fpReady() || !/^[\w-]{1,80}$/.test(id)) return null;
  const j = await get<unknown>(`/api/ad/${encodeURIComponent(id)}`, {});
  const raw = (j && typeof j === "object" && "data" in (j as object) ? (j as { data: unknown }).data : j) as RawAd | RawAd[] | null;
  const a = Array.isArray(raw) ? raw[0] : raw;
  if (!a) return null;
  const ad = toAd(a, "");
  return ad ? { ...ad, timed: timed(a.timestamped_transcription) } : null;
}

export type FpSearch = { q: string; format?: "video" | "image" | "carousel" | null; platform?: string | null; minDays?: number | null };
/**
 * Search every advertiser's ads (Discovery): the ones that have run longest first. One credit an ad; the same search is kept a day.
 * The advertiser's name comes with the ad when Foreplay sends it, else from the page the ad links to.
 */
export async function fpDiscover(brandId: string, s: FpSearch, cursor?: string | null): Promise<{ ads: FpAd[]; next: string | null; total: number | null } | null> {
  if (!fpReady()) return null;
  const q = s.q.trim();
  // TikTok creatives come back with no running time. Sorting those by "longest running" puts them first and the next page is empty.
  // Every other search asks for at least a day, so the long Meta ads stay in order and Show more can follow the cursor.
  const tiktok = s.platform?.toLowerCase() === "tiktok";
  const minDays = s.minDays ?? (tiktok ? null : 1);
  const PAGE = 50, at = cursor ? `|${createHash("sha256").update(cursor).digest("hex").slice(0, 16)}` : "";
  const k = `fpdisc4:${[q.toLowerCase().slice(0, 60), s.format ?? "", s.platform ?? "", minDays ?? ""].join("|")}${at}`, was = await read<{ at: string; ads: FpAd[]; next: string | null; total?: number | null }>(brandId, k).catch(() => null);
  if (was?.at && Date.now() - Date.parse(was.at) < 86_400_000) return { ads: was.ads ?? [], next: was.next ?? null, total: was.total ?? null };
  const j = await get<unknown>("/api/discovery/ads", {
    ...(q ? { query: q } : {}), order: tiktok ? "newest" : "longest_running", live: true, limit: PAGE, ...(cursor ? { cursor } : {}),
    ...(s.format ? { display_format: [s.format] } : {}), ...(s.platform ? { publisher_platform: [s.platform] } : {}), ...(minDays ? { running_duration_min_days: minDays } : {}),
  });
  if (j == null) return null;
  const host = (u?: string | null) => { try { return u ? new URL(u).hostname.replace(/^www\./, "").split(".")[0] : ""; } catch { return ""; } };
  const ads = list<RawAd>(j).map((a) => toAd(a, a.brand_name ?? a.brand?.name ?? a.name ?? cap(host(a.link_url)) ?? "")).filter((a): a is FpAd => Boolean(a && (a.image || a.video || a.text)));
  const next = list<RawAd>(j).length < PAGE ? null : cursorOf(j), total = countOf(j);
  await write(brandId, k, { at: new Date().toISOString(), ads, next, total } as unknown as Record<string, unknown>);
  return { ads, next, total };
}
