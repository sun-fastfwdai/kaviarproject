import "server-only";
import { read, write } from "../seo/run";

/**
 * TikHub: TikTok read for us — videos people are watching for a search, and TikTok's own library of top ads. Each answer is kept
 * per brand for a day: TikHub charges per call, and its picture and video links stay good for about that long.
 */
const API = "https://api.tikhub.io", KEEP = 86_400_000, PAGE = 20;
const key = () => process.env.TIKHUB_API_KEY?.trim() ?? "";
export const thReady = () => Boolean(key());

/** One TikTok video. `ad` marks one TikTok lists as an ad. Counts are TikTok's own; ads come without them (their library's figures are ranks, not counts). */
export type ThPost = {
  id: string; author: string; brand: string | null; text: string; cover: string | null; video: string | null; link: string;
  views: number | null; likes: number | null; days: number | null; seconds: number | null; ad: boolean;
  said?: string | null; // the words spoken, "3.2s: line" one a line, from TikTok's own captions
};
export type ThPage = { at: string; posts: ThPost[]; next: number | null };

async function call(path: string, init: { query?: Record<string, string | number>; body?: Record<string, unknown> }): Promise<unknown> {
  const k = key();
  if (!k) return null;
  const q = init.query ? `?${new URLSearchParams(Object.entries(init.query).map(([a, b]) => [a, String(b)]))}` : "";
  const r = await fetch(`${API}${path}${q}`, {
    method: init.body ? "POST" : "GET", headers: { Authorization: `Bearer ${k}`, accept: "application/json", ...(init.body ? { "content-type": "application/json" } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined, cache: "no-store", signal: AbortSignal.timeout(30_000),
  }).catch(() => null);
  if (!r?.ok) { if (r) console.error("tikhub", path, r.status); return null; }
  const j = (await r.json().catch(() => null)) as { code?: number; data?: unknown } | null;
  return j?.code === 200 ? j.data ?? null : null;
}
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
const str = (v: unknown) => (typeof v === "string" ? v : "");
const https = (u: unknown) => { const s = str(u); return s.startsWith("https://") && s.length <= 2000 ? s : null; };
const first = (o: unknown) => https((o as { url_list?: unknown[] } | null)?.url_list?.[0]);

/** A brand's own copy of one answer, fetched again after a day. */
async function kept(brandId: string, k: string, fetchIt: () => Promise<ThPage | null>): Promise<ThPage | null> {
  const was = await read<ThPage>(brandId, k).catch(() => null);
  if (was?.at && Date.now() - Date.parse(was.at) < KEEP) return was;
  const got = await fetchIt();
  if (got) await write(brandId, k, got as unknown as Record<string, unknown>).catch(() => undefined);
  return got ?? was;
}
const slot = (s: string) => s.trim().toLowerCase().slice(0, 60);

type Aweme = { aweme_id?: string; desc?: string; create_time?: number; is_ads?: boolean; author?: { unique_id?: string; nickname?: string }; statistics?: Record<string, unknown>; video?: { cover?: unknown; origin_cover?: unknown; play_addr?: unknown; duration?: number; cla_info?: { caption_infos?: { url?: string; is_original_caption?: boolean | string }[] } }; commerce_info?: { ad_source?: unknown } };
const fromAweme = (a: Aweme): ThPost | null => {
  const id = str(a.aweme_id), author = str(a.author?.unique_id);
  if (!/^\d{5,30}$/.test(id) || !author) return null;
  const s = a.statistics ?? {}, at = num(a.create_time);
  return {
    id, author, brand: null, text: str(a.desc).slice(0, 1200), cover: first(a.video?.cover) ?? first(a.video?.origin_cover), video: first(a.video?.play_addr),
    link: `https://www.tiktok.com/@${encodeURIComponent(author)}/video/${id}`, views: num(s.play_count), likes: num(s.digg_count),
    days: at ? Math.max(0, Math.floor((Date.now() / 1000 - at) / 86_400)) : null, seconds: a.video?.duration ? Math.round(a.video.duration / 1000) : null,
    ad: Boolean(a.is_ads || a.commerce_info?.ad_source),
  };
};

/** A WebVTT caption file as "3.2s: line", one line a caption, the shape the ad library's transcripts have. */
export function vttLines(vtt: string): string | null {
  const out: string[] = [];
  for (const block of vtt.replace(/\r/g, "").split(/\n\n+/)) {
    const m = block.match(/(?:(\d+):)?(\d{1,2}):(\d{2})\.(\d{3})\s*-->/), line = block.split("\n").filter((l) => l && !l.includes("-->") && !/^(WEBVTT|NOTE|\d+$)/.test(l)).join(" ").replace(/<[^>]+>/g, "").trim();
    if (m && line) out.push(`${(Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000).toFixed(1)}s: ${line}`);
  }
  return out.length ? out.join("\n").slice(0, 3200) : null;
}
/** The words of a TikTok video, from its original-language captions. Only TikTok's own caption files are read. */
async function saidIn(a: Aweme): Promise<string | null> {
  const caps = a.video?.cla_info?.caption_infos ?? [], c = caps.find((x) => String(x.is_original_caption).toLowerCase() === "true") ?? caps[0];
  let u: URL; try { u = new URL(c?.url ?? ""); } catch { return null; }
  if (u.protocol !== "https:" || !/(^|\.)tiktokcdn(-[a-z]+)?\.com$/.test(u.hostname)) return null;
  const r = await fetch(u, { cache: "no-store", signal: AbortSignal.timeout(6_000) }).catch(() => null);
  return r?.ok ? vttLines((await r.text().catch(() => "")).slice(0, 60_000)) : null;
}

/** TikTok videos for a search, from the last three months, most watched first. `offset` is where the page starts. */
export async function thVideos(brandId: string, q: string, offset = 0): Promise<ThPage | null> {
  if (!thReady() || !q.trim() || offset < 0 || offset > 200) return null;
  return kept(brandId, `tikhub:v:${slot(q)}:${offset}`, async () => {
    const d = (await call("/api/v1/tiktok/app/v3/fetch_video_search_result", { query: { keyword: q.trim().slice(0, 80), offset, count: PAGE, sort_type: 0, publish_time: 90, region: "US" } })) as { search_item_list?: { aweme_info?: Aweme }[]; has_more?: number | boolean; cursor?: number } | null;
    if (!d) return null;
    const posts = (d.search_item_list ?? []).map((i) => (i.aweme_info ? fromAweme(i.aweme_info) : null)).filter((p): p is ThPost => Boolean(p && (p.cover || p.video) && (p.views ?? 0) >= 2_000)).sort((a, b) => (b.views ?? 0) - (a.views ?? 0));
    const raw = new Map((d.search_item_list ?? []).flatMap((i) => (i.aweme_info?.aweme_id ? [[i.aweme_info.aweme_id, i.aweme_info] as const] : [])));
    await Promise.all(posts.map(async (p) => { const a = raw.get(p.id); p.said = a ? await saidIn(a).catch(() => null) : null; }));
    return { at: new Date().toISOString(), posts, next: d.has_more ? num(d.cursor) ?? offset + PAGE : null };
  });
}

type Material = { id?: string; ad_title?: string; brand_name?: string; video_info?: { cover?: string; duration?: number; video_url?: Record<string, string> } };
/** TikTok's own library of top ads for a search, from the last six months, most liked first. `page` starts at 1. */
export async function thAds(brandId: string, q: string, page = 1): Promise<ThPage | null> {
  if (!thReady() || !q.trim() || page < 1 || page > 10) return null;
  return kept(brandId, `tikhub:a:${slot(q)}:${page}`, async () => {
    const d = (await call("/api/v1/tiktok/ads/search_ads", { body: { keyword: q.trim().slice(0, 80), period: 180, page, limit: PAGE, order_by: "likes", country_code: "US" } })) as { data?: { materials?: Material[]; pagination?: { has_more?: boolean } } } | null;
    if (!d?.data) return null;
    const posts = (d.data.materials ?? []).flatMap((m): ThPost[] => {
      const id = str(m.id), v = m.video_info, video = https(v?.video_url?.["720p"] ?? Object.values(v?.video_url ?? {})[0]);
      if (!/^\d{5,30}$/.test(id) || !(video || v?.cover)) return [];
      return [{ id, author: "", brand: str(m.brand_name) || null, text: str(m.ad_title).slice(0, 1200), cover: https(v?.cover), video, link: `https://ads.tiktok.com/business/creativecenter/topads/${id}/pc/en`, views: null, likes: null, days: null, seconds: v?.duration ? Math.round(v.duration) : null, ad: true }];
    });
    return { at: new Date().toISOString(), posts, next: d.data.pagination?.has_more ? page + 1 : null };
  });
}
