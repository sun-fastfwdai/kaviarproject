import "server-only";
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
  id?: string; ad_id?: string; brand_id?: string; name?: string; description?: string | null; headline?: string | null; cta_title?: string | null;
  display_format?: string | null; image?: string | null; video?: string | null; thumbnail?: string | null; full_transcription?: string | null;
  live?: boolean; started_running?: number | string | null; running_duration?: { days?: number } | number | null; publisher_platform?: string[]; link_url?: string | null; cards?: Card[] | null;
  timestamped_transcription?: unknown;
};
type RawBrand = { id: string; name?: string; url?: string; websites?: string[]; ads_count?: number; active_ads_count?: number };
/** One competitor ad as Kaviar uses it. Media are Foreplay's links. */
export type FpAd = {
  id: string; brand: string; text: string; headline: string | null; cta: string | null; format: "image" | "video" | "carousel" | "other";
  image: string | null; video: string | null; transcript: string | null; days: number | null; live: boolean; platforms: string[]; link: string | null;
  cards?: string[]; // a carousel's card pictures, in order
};
export type FpBrand = { at: string; id: string; name: string; ads: FpAd[] };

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
    return (await r.json()) as T;
  }
  return null;
}
const list = <T,>(j: unknown): T[] => (Array.isArray(j) ? j : Array.isArray((j as { data?: unknown })?.data) ? (j as { data: T[] }).data : []) as T[];

/** Ad words as people read them: Foreplay's text carries HTML line breaks and entities. */
export const plainText = (v: string) => v.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, " ").replace(/<[a-z/][^>]*$/i, " ")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/\uFFFD/g, "").replace(/\s+/g, " ").trim();
const daysOf = (a: RawAd): number | null => {
  const rd = typeof a.running_duration === "number" ? a.running_duration : a.running_duration?.days;
  if (typeof rd === "number" && rd >= 0) return Math.round(rd);
  const s = typeof a.started_running === "string" ? Date.parse(a.started_running) : typeof a.started_running === "number" ? (a.started_running < 1e12 ? a.started_running * 1000 : a.started_running) : NaN;
  return Number.isFinite(s) ? Math.max(0, Math.floor((Date.now() - s) / 86_400_000)) : null;
};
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
export async function fpCompetitorAds(brandId: string, name: string, website?: string | null): Promise<FpBrand | null> {
  if (!fpReady()) return null;
  const k = `foreplay2:${name.toLowerCase().slice(0, 60)}`, was = await read<FpBrand>(brandId, k).catch(() => null);
  if (was?.at && Date.now() - Date.parse(was.at) < KEEP) return was;
  const b = await findBrand(name, website);
  if (!b?.id) return null;
  const raw = list<RawAd>(await get("/api/brand/getAdsByBrandId", { brand_ids: [b.id], order: "longest_running", limit: 30 }));
  const ads = raw.map((a) => toAd(a, b.name ?? name)).filter((a): a is FpAd => Boolean(a && (a.image || a.video || a.text)));
  const out: FpBrand = { at: new Date().toISOString(), id: b.id, name: b.name ?? name, ads };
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

/** One ad, read fresh by its id (1 credit): today's media links, every card of a carousel, and the transcript with times. */
export async function fpAd(id: string): Promise<(FpAd & { timed: string | null }) | null> {
  if (!fpReady() || !/^[\w-]{1,80}$/.test(id)) return null;
  const j = await get<unknown>(`/api/ad/${encodeURIComponent(id)}`, {});
  const raw = (j && typeof j === "object" && "data" in (j as object) ? (j as { data: unknown }).data : j) as RawAd | RawAd[] | null;
  const a = Array.isArray(raw) ? raw[0] : raw;
  if (!a) return null;
  const ad = toAd(a, "");
  return ad ? { ...ad, timed: timed(a.timestamped_transcription) } : null;
}
