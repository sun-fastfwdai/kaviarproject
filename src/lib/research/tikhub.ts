import "server-only";
import { linkEnds } from "./link-ends";
import { read, write } from "../seo/run";

/**
 * TikHub: TikTok read for us — the videos people are watching for a search. Each answer is kept
 * per brand for a day: TikHub charges per call, and its picture and video links stay good for about that long.
 */
const API = "https://api.tikhub.io", KEEP = 86_400_000, PAGE = 20;
const key = () => process.env.TIKHUB_API_KEY?.trim() ?? "";
export const thReady = () => Boolean(key());

/** One TikTok video, with TikTok's own counts. `paid`: TikTok shows it as a paid partnership. */
export type ThPost = {
  id: string; author: string; text: string; cover: string | null; video: string | null; link: string;
  views: number | null; likes: number | null; days: number | null; seconds: number | null; paid: boolean;
  posted?: string | null; // when it was posted (ISO)
  lang: string | null; // spoken language, "en" when TikTok says English
  script: boolean; // TikTok has a caption track: the video was scripted enough to subtitle
  said?: string | null; // the words spoken, "3.2s: line" one a line, from TikTok's own captions
};
export type ThPage = { at: string; posts: ThPost[]; next: number | null };

async function call(path: string, query: Record<string, string | number>, body?: Record<string, unknown>): Promise<unknown> {
  const k = key();
  if (!k) return null;
  const q = new URLSearchParams(Object.entries(query).map(([a, b]) => [a, String(b)]));
  let r: Response | null = null;
  // TikHub refuses a burst of calls (a page of creators' pictures is one): wait a little and ask again.
  for (let n = 0; n < 4; n++) {
    if (n) await new Promise((ok) => setTimeout(ok, 500 * 2 ** n + Math.random() * 700));
    r = await fetch(`${API}${path}${q.size ? `?${q}` : ""}`, { method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined, headers: { Authorization: `Bearer ${k}`, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) }, cache: "no-store", signal: AbortSignal.timeout(30_000) }).catch(() => null);
    if (r && r.status !== 429 && r.status < 500) break;
  }
  if (!r?.ok) { if (r) console.error("tikhub", path, r.status); return null; }
  const j = (await r.json().catch(() => null)) as { code?: number; data?: unknown } | null;
  return j?.code === 200 ? j.data ?? null : null;
}
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
const str = (v: unknown) => (typeof v === "string" ? v : "");
const https = (u: unknown) => { const s = str(u); return s.startsWith("https://") && s.length <= 2000 ? s : null; };
/** The address in a TikTok list that every browser can show: TikTok often puts an Apple-only HEIC picture first, with the JPEG after it. */
export function first(o: unknown): string | null {
  const list = ((o as { url_list?: unknown[] } | null)?.url_list ?? []).map(https).filter((u): u is string => Boolean(u)), kind = (u: string) => u.split("?")[0].toLowerCase();
  return list.find((u) => /\.jpe?g$/.test(kind(u))) ?? list.find((u) => !/\.(heic|heif)$/.test(kind(u))) ?? null;
}

/**
 * Can a kept page still be shown? For a day at most, and only while its pictures load: TikTok's links stop within hours, all at once,
 * and a page kept past that is a wall of blank cards. One just read is always used, so a link that is nearly over isn't read in a loop.
 */
export function stillGood(page: Pick<ThPage, "at" | "posts">, now = Date.now()): boolean {
  const age = now - Date.parse(page.at);
  if (!(age < KEEP)) return false;
  return age < 600_000 || !(page.posts ?? []).some((p) => { const end = linkEnds(p.cover); return end != null && end < now + 300_000; });
}
/** A brand's own copy of one answer, fetched again after a day or once its pictures stop loading. */
async function kept(brandId: string, k: string, fetchIt: () => Promise<ThPage | null>): Promise<ThPage | null> {
  const was = await read<ThPage>(brandId, k).catch(() => null);
  if (was?.at && stillGood(was)) {
    // Kept from before the date was saved: worked out from how many days old it was when read (right to the day).
    for (const p of was.posts ?? []) if (p.posted === undefined && p.days != null) p.posted = new Date(Date.parse(was.at) - p.days * 86_400_000).toISOString();
    return was;
  }
  const got = await fetchIt();
  if (got) await write(brandId, k, got as unknown as Record<string, unknown>).catch(() => undefined);
  return got ?? was;
}
const slot = (s: string) => s.trim().toLowerCase().slice(0, 60);

type Cap = { url?: string; is_original_caption?: boolean | string; language_code?: string; lang?: string };
type Aweme = { aweme_id?: string; desc?: string; desc_language?: string; create_time?: number; is_ads?: boolean; author?: { unique_id?: string; nickname?: string }; statistics?: Record<string, unknown>; video?: { cover?: unknown; origin_cover?: unknown; dynamic_cover?: unknown; animated_cover?: unknown; play_addr?: unknown; duration?: number; cla_info?: { caption_infos?: Cap[]; original_language_info?: { language_code?: string; lang?: string } } }; commerce_info?: { branded_content_type?: number; bc_label_test_text?: string | null } };
/** TikTok's language codes ("en", "eng-US") down to the short form the filter uses. */
const langOf = (a: Aweme) => {
  const raw = (a.video?.cla_info?.original_language_info?.language_code || a.video?.cla_info?.caption_infos?.find((c) => String(c.is_original_caption).toLowerCase() === "true")?.language_code || a.desc_language || "").toLowerCase();
  if (raw.startsWith("en") || raw.startsWith("eng")) return "en";
  if (raw.startsWith("ko") || raw.startsWith("kor")) return "ko";
  if (raw.startsWith("es") || raw.startsWith("spa")) return "es";
  return raw ? raw.slice(0, 8) : null;
};
const fromAweme = (a: Aweme): ThPost | null => {
  const id = str(a.aweme_id), author = str(a.author?.unique_id);
  if (!/^\d{5,30}$/.test(id) || !author) return null;
  const s = a.statistics ?? {}, at = num(a.create_time), caps = a.video?.cla_info?.caption_infos ?? [];
  return {
    id, author, text: str(a.desc).slice(0, 1200), cover: first(a.video?.cover) ?? first(a.video?.origin_cover) ?? first(a.video?.dynamic_cover) ?? first(a.video?.animated_cover), video: first(a.video?.play_addr),
    link: `https://www.tiktok.com/@${encodeURIComponent(author)}/video/${id}`, views: num(s.play_count), likes: num(s.digg_count),
    days: at ? Math.max(0, Math.floor((Date.now() / 1000 - at) / 86_400)) : null, posted: at ? new Date(at * 1000).toISOString() : null, seconds: a.video?.duration ? Math.round(a.video.duration / 1000) : null,
    paid: Boolean(a.is_ads || a.commerce_info?.branded_content_type || a.commerce_info?.bc_label_test_text),
    lang: langOf(a), script: caps.some((c) => c.url) || Boolean(a.video?.cla_info?.original_language_info?.language_code),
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
/** One of TikTok's own file servers. */
const onTikTok = (u: URL) => u.protocol === "https:" && /(^|\.)tiktokcdn(-[a-z]+)?\.com$/.test(u.hostname);
/** The words of a TikTok video, from its original-language captions. Only TikTok's own caption files are read. */
async function saidIn(a: Aweme): Promise<string | null> {
  const caps = a.video?.cla_info?.caption_infos ?? [], c = caps.find((x) => String(x.is_original_caption).toLowerCase() === "true") ?? caps[0];
  let u: URL; try { u = new URL(c?.url ?? ""); } catch { return null; }
  if (!onTikTok(u)) return null;
  const r = await fetch(u, { cache: "no-store", signal: AbortSignal.timeout(6_000) }).catch(() => null);
  return r?.ok ? vttLines((await r.text().catch(() => "")).slice(0, 60_000)) : null;
}

/** TikTok videos for a search, from the last three months, most watched first. `offset` is where the page starts. */
export async function thVideos(brandId: string, q: string, offset = 0): Promise<ThPage | null> {
  if (!thReady() || !q.trim() || offset < 0 || offset > 200) return null;
  return kept(brandId, `tikhub:v2:${slot(q)}:${offset}`, async () => {
    const d = (await call("/api/v1/tiktok/app/v3/fetch_video_search_result", { keyword: q.trim().slice(0, 80), offset, count: PAGE, sort_type: 0, publish_time: 90, region: "US" })) as { search_item_list?: { aweme_info?: Aweme }[]; has_more?: number | boolean; cursor?: number } | null;
    if (!d) return null;
    const posts = (d.search_item_list ?? []).map((i) => (i.aweme_info ? fromAweme(i.aweme_info) : null)).filter((p): p is ThPost => Boolean(p && (p.cover || p.video) && (p.views ?? 0) >= 2_000)).sort((a, b) => (b.views ?? 0) - (a.views ?? 0));
    const raw = new Map((d.search_item_list ?? []).flatMap((i) => (i.aweme_info?.aweme_id ? [[i.aweme_info.aweme_id, i.aweme_info] as const] : [])));
    await Promise.all(posts.map(async (p) => { const a = raw.get(p.id); const said = a ? await saidIn(a).catch(() => null) : null; if (said) { p.said = said; p.script = true; } }));
    return { at: new Date().toISOString(), posts, next: d.has_more ? num(d.cursor) ?? offset + PAGE : null };
  });
}

type TopItem = { itemInfo?: { itemID?: string; title?: string; coverURL?: string; videoURL?: string; createTime?: string }; itemAuthorInfo?: { handlerName?: string }; itemMetrics?: { videoViewsLifeTime?: string; videoViews?: string } };
/** TikTok's most watched videos of one day in the US, for a brand we know nothing about yet. The chart of two days ago is the newest complete one. */
export async function thTop(brandId: string): Promise<ThPage | null> {
  if (!thReady()) return null;
  return kept(brandId, "tikhub:top", async () => {
    const d = (await call("/api/v1/tiktok/ads/get_top_contents_list", {}, { period_end_timestamp: Math.floor(Date.now() / 1000) - 2 * 86_400, period_dimension: 3, country_code: "US", content_label_ids: "", order_by_metric: 1, organic_only: false, page: 1, limit: 40 })) as { entityInfos?: TopItem[] } | null;
    if (!d) return null;
    const posts = (d.entityInfos ?? []).flatMap((e): ThPost[] => {
      const i = e.itemInfo, id = str(i?.itemID), author = str(e.itemAuthorInfo?.handlerName), at = num(i?.createTime);
      if (!/^\d{5,30}$/.test(id) || !author || !i?.coverURL) return [];
      return [{ id, author, text: str(i.title).slice(0, 1200), cover: https(i.coverURL), video: https(i.videoURL), link: `https://www.tiktok.com/@${encodeURIComponent(author)}/video/${id}`, views: num(e.itemMetrics?.videoViewsLifeTime ?? e.itemMetrics?.videoViews), likes: null, days: at ? Math.max(0, Math.floor((Date.now() / 1000 - at) / 86_400)) : null, posted: at ? new Date(at * 1000).toISOString() : null, seconds: null, paid: false, lang: null, script: false }];
    });
    return { at: new Date().toISOString(), posts, next: null };
  });
}

const HANDLE = /^[A-Za-z0-9._]{1,32}$/;
const byViews = (a: ThPost, b: ThPost) => (b.views ?? 0) - (a.views ?? 0);
/** A creator's videos in TikTok's popular order, then by view count. Searching a name like Dr Melanin uses this. */
export async function thHot(brandId: string, handle: string): Promise<ThPage | null> {
  const id = handle.replace(/^@/, "");
  if (!thReady() || !HANDLE.test(id)) return null;
  return kept(brandId, `tikhub:hot:${id.toLowerCase()}`, async () => {
    const d = (await call("/api/v1/tiktok/app/v3/fetch_user_post_videos", { unique_id: id, count: 20, sort_type: 1, max_cursor: 0 })) as { aweme_list?: Aweme[]; has_more?: number | boolean; max_cursor?: number } | null;
    if (!d) return null;
    const raw = new Map((d.aweme_list ?? []).flatMap((a) => (a.aweme_id ? [[a.aweme_id, a] as const] : [])));
    const posts = (d.aweme_list ?? []).map(fromAweme).filter((p): p is ThPost => Boolean(p && (p.cover || p.video))).sort(byViews);
    await Promise.all(posts.map(async (p) => { const a = raw.get(p.id); const said = a ? await saidIn(a).catch(() => null) : null; if (said) { p.said = said; p.script = true; } }));
    return { at: new Date().toISOString(), posts, next: d.has_more ? num(d.max_cursor) : null };
  });
}
/** A creator's newest videos, as on their own page. */
export async function thLatest(brandId: string, handle: string): Promise<ThPost[] | null> {
  if (!thReady() || !HANDLE.test(handle)) return null;
  const r = await kept(brandId, `tikhub:u:${handle.toLowerCase()}`, async () => {
    const d = (await call("/api/v1/tiktok/app/v3/fetch_user_post_videos", { unique_id: handle, count: 9, sort_type: 0 })) as { aweme_list?: Aweme[] } | null;
    return d ? { at: new Date().toISOString(), posts: (d.aweme_list ?? []).map(fromAweme).filter((p): p is ThPost => Boolean(p && (p.cover || p.video))).slice(0, 9), next: null } : null;
  });
  return r?.posts ?? null;
}
/** A creator's picture: the address we already have while it still works, else a fresh one from their profile. Throws when TikHub could not be reached. */
export async function thPhoto(handle: string, known: string | null): Promise<{ type: string; bytes: ArrayBuffer } | null> {
  const get = async (address: string | null) => {
    let u: URL; try { u = new URL(address ?? ""); } catch { return null; }
    if (!onTikTok(u)) return null;
    const r = await fetch(u, { cache: "no-store", signal: AbortSignal.timeout(8_000) }).catch(() => null), type = r?.headers.get("content-type") ?? "";
    if (!r?.ok || !/^image\/(jpeg|png|webp|avif)/.test(type)) return null;
    const bytes = await r.arrayBuffer();
    return bytes.byteLength > 0 && bytes.byteLength < 2_000_000 ? { type, bytes } : null;
  };
  const had = await get(known);
  if (had || !HANDLE.test(handle)) return had;
  const d = (await call("/api/v1/tiktok/app/v3/handler_user_profile", { unique_id: handle })) as { user?: { avatar_medium?: unknown; avatar_larger?: unknown } } | null;
  if (!d) throw new Error("TikHub did not answer"); // not the same as having no picture
  return get(first(d?.user?.avatar_medium) ?? first(d?.user?.avatar_larger));
}

/** One TikTok post's own file (no watermark), its captions file and its words, read fresh: TikTok's file links expire within a day. */
export type ThFile = { file: string | null; captions: string | null; seconds: number | null; caption: string; views: number | null };
export async function thVideoFile(postUrl: string): Promise<ThFile | null> {
  if (!thReady() || !/^https:\/\/(www\.|vm\.|vt\.)?tiktok\.com\//.test(postUrl)) return null;
  const d = (await call("/api/v1/tiktok/app/v3/fetch_one_video_by_share_url", { share_url: postUrl })) as { aweme_detail?: Aweme & { video?: { play_addr_h264?: unknown; play_addr?: unknown } } } | null;
  const a = d?.aweme_detail;
  if (!a) return null;
  const caps = a.video?.cla_info?.caption_infos ?? [], c = caps.find((x) => String(x.is_original_caption).toLowerCase() === "true") ?? caps[0];
  let captions: string | null = null;
  try { const u = new URL(c?.url ?? ""); if (onTikTok(u)) captions = u.toString(); } catch { /* no captions */ }
  const file = [a.video?.play_addr_h264, a.video?.play_addr].map((x) => (x as { url_list?: unknown[] } | undefined)?.url_list ?? []).flat().map(https).find((u): u is string => Boolean(u)) ?? null;
  return { file, captions, seconds: a.video?.duration ? a.video.duration / 1000 : null, caption: str(a.desc).slice(0, 1200), views: num(a.statistics?.play_count) };
}
const freshLinks = new Map<string, Promise<ThFresh | null>>();
/** One video's picture and file at links that work now, and until when. Asked once per video while those links last. */
export type ThFresh = { cover: string | null; video: string | null; until: number };
export async function thFresh(id: string): Promise<ThFresh | null> {
  if (!thReady() || !/^\d{5,30}$/.test(id)) return null;
  const asked = freshLinks.get(id); // two cards asking at once share one lookup
  if (asked) { const had = await asked; if (had && had.until > Date.now()) return had; }
  if (freshLinks.size > 2_000) freshLinks.clear();
  const ask = (async () => {
    const d = (await call("/api/v1/tiktok/app/v3/fetch_one_video_by_share_url", { share_url: `https://www.tiktok.com/@tiktok/video/${id}` })) as { aweme_detail?: Aweme } | null;
    const p = d?.aweme_detail ? fromAweme(d.aweme_detail) : null;
    if (!p || p.id !== id) return null;
    const ends = [linkEnds(p.cover), linkEnds(p.video)].filter((n): n is number => n != null);
    return { cover: p.cover, video: p.video, until: Math.min(Date.now() + 3_600_000, ...ends.map((n) => n - 300_000)) };
  })().catch(() => null);
  freshLinks.set(id, ask);
  const got = await ask;
  if (!got) freshLinks.delete(id);
  return got;
}
/** A file from TikTok's own servers, read once. */
export async function thFetch(url: string, maxBytes: number): Promise<Buffer | null> {
  let u: URL; try { u = new URL(url); } catch { return null; }
  if (!onTikTok(u) && !/(^|\.)(tiktokv|tiktok|byteoversea|ibytedtos|muscdn)\.com$/.test(u.hostname)) return null;
  const r = await fetch(u, { cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(90_000) }).catch(() => null);
  if (!r?.ok) return null;
  const b = Buffer.from(await r.arrayBuffer());
  return b.length > 0 && b.length <= maxBytes ? b : null;
}
