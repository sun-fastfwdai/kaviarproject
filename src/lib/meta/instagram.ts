import "server-only";
import { and, eq } from "drizzle-orm";
import { db, schema } from "../db";
import { metaGet } from "./client";
import { metaConn } from "./apply";
import { read, write } from "../seo/run";
import { saveAsset } from "../assets/storage";
import { igScore, splitOf, type IgAudience, type IgPost } from "./instagram-rules";

/**
 * The brand's own Instagram, read through the Meta login it already gave Kaviar: its posts and reels with their likes and comments,
 * and whether Meta lets each one run as an ad. Shown in Brand assets straight from Instagram (like the store's Shopify pictures),
 * and copied into Kaviar only when the brand keeps one — to use in ads. Read at most every 6 hours.
 */
export const IG_KEY = "instagram";
const EVERY_MS = 6 * 3600_000;
export type IgAccount = { id: string; username: string; picture: string | null; followers: number | null };
export type IgFeed = {
  at: string; account: IgAccount | null; posts: IgPost[]; audience: IgAudience | null;
  insights: boolean; // whether Instagram shared its insights (the brand allowed instagram_manage_insights)
  problem?: "meta" | "account" | "permission" | "error"; message?: string;
};

type Raw = {
  id: string; caption?: string; media_type?: string; media_product_type?: string; media_url?: string; thumbnail_url?: string; permalink?: string; timestamp?: string;
  like_count?: number; comments_count?: number; boost_eligibility_info?: { eligible_to_boost?: boolean; boost_ineligible_reason?: string };
  children?: { data?: { media_type?: string; media_url?: string; thumbnail_url?: string }[] };
};
const FIELDS = "id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count,children{media_type,media_url,thumbnail_url}";

const PERMISSION = /permission|\(#10\)|\(#200\)|\(#3\)|instagram_basic|pages_read|pages_show_list|not authorized/i;

/**
 * The Instagram account the brand's ads can speak as: the one tied to its ad account, else the one on its Page. When neither is found
 * and Meta refused for lack of a permission, that refusal is thrown — the fix is a permission, not linking an account.
 */
async function account(token: string, act: string): Promise<IgAccount | null> {
  const refused: string[] = [];
  const note = (e: Error) => { refused.push(e.message); return null; };
  const viaAds = await metaGet<{ data?: { id: string; username?: string; profile_pic?: string }[] }>(`${act}/instagram_accounts`, { fields: "id,username,profile_pic", limit: "5" }, token).catch(note);
  const a = viaAds?.data?.[0];
  if (a?.id) {
    const more = await metaGet<{ username?: string; profile_picture_url?: string; followers_count?: number }>(a.id, { fields: "username,profile_picture_url,followers_count" }, token).catch(() => null);
    return { id: a.id, username: more?.username ?? a.username ?? "", picture: more?.profile_picture_url ?? a.profile_pic ?? null, followers: more?.followers_count ?? null };
  }
  const pages = await metaGet<{ data?: { id: string }[] }>(`${act}/promote_pages`, { fields: "id", limit: "5" }, token).catch(note);
  for (const p of pages?.data ?? []) {
    const r = await metaGet<{ instagram_business_account?: { id: string; username?: string; profile_picture_url?: string; followers_count?: number } }>(p.id, { fields: "instagram_business_account{id,username,profile_picture_url,followers_count}" }, token).catch(note);
    const ig = r?.instagram_business_account;
    if (ig?.id) return { id: ig.id, username: ig.username ?? "", picture: ig.profile_picture_url ?? null, followers: ig.followers_count ?? null };
  }
  const why = refused.find((m) => PERMISSION.test(m));
  if (why) throw new Error(why);
  return null;
}

const toPost = (r: Raw): IgPost => {
  const first = r.children?.data?.[0];
  const video = r.media_type === "VIDEO" || (r.media_type === "CAROUSEL_ALBUM" && first?.media_type === "VIDEO");
  return {
    id: r.id, caption: (r.caption ?? "").slice(0, 600), kind: r.media_product_type === "REELS" ? "reel" : r.media_type === "CAROUSEL_ALBUM" ? "carousel" : video ? "video" : "photo",
    video, url: r.media_url ?? first?.media_url ?? null, thumb: r.thumbnail_url ?? first?.thumbnail_url ?? r.media_url ?? first?.media_url ?? null,
    permalink: r.permalink ?? "", at: r.timestamp ?? "", likes: r.like_count ?? null, comments: r.comments_count ?? null,
    boost: r.boost_eligibility_info ? { ok: Boolean(r.boost_eligibility_info.eligible_to_boost), why: r.boost_eligibility_info.boost_ineligible_reason ?? null } : null,
    reach: null, saves: null, shares: null, views: null, rate: null, times: null,
  };
};

type Insight = { name: string; values?: { value?: number }[]; total_value?: { value?: number; breakdowns?: { results?: { dimension_values?: string[]; value?: number }[] }[] } };
const valueOf = (i: Insight | undefined) => (i ? i.total_value?.value ?? i.values?.[0]?.value ?? null : null);

/** Reach, saves, shares and views of the newest posts (Instagram answers per post; a post it won't answer for keeps its likes only). */
async function postInsights(posts: IgPost[], token: string): Promise<{ posts: IgPost[]; ok: boolean }> {
  let ok = false;
  const out = [...posts];
  for (let i = 0; i < Math.min(out.length, 36); i += 12) {
    await Promise.all(out.slice(i, i + 12).map(async (p, j) => {
      const metric = p.video ? "reach,saved,shares,total_interactions,views" : "reach,saved,shares,total_interactions";
      const r = await metaGet<{ data?: Insight[] }>(`${p.id}/insights`, { metric }, token).catch(() => null);
      if (!r?.data) return;
      ok = true;
      const get = (n: string) => valueOf(r.data!.find((d) => d.name === n));
      const reach = get("reach"), total = get("total_interactions");
      out[i + j] = { ...p, reach, saves: get("saved"), shares: get("shares"), views: get("views"), rate: reach && total != null ? Math.round((total / reach) * 1000) / 1000 : null };
    }));
  }
  return { posts: out, ok };
}

/** Followers by age, gender, country and city, and the same for the people who engaged this month. */
async function audienceOf(ig: string, token: string): Promise<IgAudience | null> {
  const keys = ["age", "gender", "country", "city"] as const;
  const one = (metric: string, b: string, extra: Record<string, string> = {}) =>
    metaGet<{ data?: Insight[] }>(`${ig}/insights`, { metric, period: "lifetime", metric_type: "total_value", breakdown: b, ...extra }, token)
      .then((r) => splitOf(r.data?.[0]?.total_value?.breakdowns?.[0]?.results ?? [])).catch(() => null);
  const [f, e] = await Promise.all([
    Promise.all(keys.map((k) => one("follower_demographics", k))),
    Promise.all(keys.map((k) => one("engaged_audience_demographics", k, { timeframe: "this_month" }))),
  ]);
  const pack = (xs: (ReturnType<typeof splitOf> | null)[]) => Object.fromEntries(keys.map((k, i) => [k, xs[i]]).filter(([, v]) => v && (v as unknown[]).length));
  const a = { followers: pack(f), engaged: pack(e) };
  return Object.keys(a.followers).length || Object.keys(a.engaged).length ? a : null;
}

/** Read the account and its latest 60 posts. Every failure is kept as a reason the screen can act on, never thrown. */
export async function readInstagram(brandId: string, force = false): Promise<IgFeed> {
  const was = await read<IgFeed>(brandId, IG_KEY);
  if (!force && was?.at && Date.now() - Date.parse(was.at) < EVERY_MS) return was;
  const at = new Date().toISOString();
  const c = await metaConn(brandId);
  if (!c) return { at, account: null, posts: [], audience: null, insights: false, problem: "meta" };
  // Without instagram_basic in the login, Meta leaves the account out rather than refusing — so ask what the login was granted first.
  const [g] = await db.select({ scopes: schema.connections.scopes }).from(schema.connections).where(and(eq(schema.connections.brandId, brandId), eq(schema.connections.provider, "meta"))).limit(1);
  let feed: IgFeed;
  if (g && !g.scopes.includes("instagram_basic")) {
    feed = { at, account: null, posts: [], audience: null, insights: false, problem: "permission", message: "The Meta login doesn’t include Instagram" };
    await write(brandId, IG_KEY, feed as unknown as Record<string, unknown>);
    return feed;
  }
  try {
    const acct = await account(c.token, c.account);
    if (!acct) feed = { at, account: null, posts: [], audience: null, insights: false, problem: "account" };
    else {
      // Boost eligibility is a newer field; when Meta doesn't know it for this account, read without it.
      const get = (f: string) => metaGet<{ data?: Raw[] }>(`${acct.id}/media`, { fields: f, limit: "60" }, c.token);
      const r = await get(`${FIELDS},boost_eligibility_info`).catch(() => get(FIELDS));
      // Insights need instagram_manage_insights; without it the posts still come, judged on likes and comments.
      const [ins, audience] = await Promise.all([postInsights((r.data ?? []).map(toPost), c.token), audienceOf(acct.id, c.token)]);
      feed = { at, account: acct, posts: igScore(ins.posts), audience, insights: ins.ok || Boolean(audience) };
    }
  } catch (e) {
    const m = (e as Error).message;
    feed = { at, account: null, posts: [], audience: null, insights: false, problem: PERMISSION.test(m) ? "permission" : "error", message: m.slice(0, 200) };
  }
  // A failed read keeps the posts seen last time, so a passing hiccup doesn't empty the screen.
  if (feed.problem && was?.posts?.length) feed = { ...was, at, problem: feed.problem, message: feed.message };
  await write(brandId, IG_KEY, feed as unknown as Record<string, unknown>);
  return feed;
}

/** Keep one post in Brand assets: its picture (or the reel itself) is copied in, with where it came from and how it did. */
export async function keepInstagramPost(brandId: string, memberId: string | null, postId: string): Promise<{ id?: string; error?: string }> {
  const c = await metaConn(brandId);
  if (!c) return { error: "Connect Meta first" };
  // Instagram's file links expire: ask for this post again for a fresh one.
  const r = await metaGet<Raw>(postId, { fields: FIELDS }, c.token).catch((e: Error) => ({ error: e.message }) as unknown as Raw & { error?: string });
  if ((r as { error?: string }).error) return { error: `Instagram didn’t share this post: ${(r as { error?: string }).error!.slice(0, 120)}` };
  const p = toPost(r);
  if (!p.url) return { error: "Instagram doesn’t share this post’s file (reels with licensed music can’t be copied)" };
  const res = await fetch(p.url, { cache: "no-store" });
  if (!res.ok) return { error: "Instagram didn’t send the file — try again" };
  const mime = res.headers.get("content-type")?.split(";")[0] ?? (p.video ? "video/mp4" : "image/jpeg");
  const data = Buffer.from(await res.arrayBuffer());
  if (data.byteLength > 60 * 1024 * 1024) return { error: "That reel is too large to copy" };
  const [row] = await saveAsset({
    brandId, kind: p.video ? "video" : "imagery", name: (p.caption.split("\n")[0] || `Instagram ${p.kind}`).slice(0, 80), mime, size: data.byteLength, data,
    meta: { from: "instagram", note: p.permalink, prompt: p.caption.slice(0, 400) || undefined, ig: { id: p.id, permalink: p.permalink, likes: p.likes, comments: p.comments, at: p.at, kind: p.kind } }, createdBy: memberId,
  });
  return { id: row.id };
}

export type IgProfile = {
  username: string; name: string | null; bio: string | null; website: string | null;
  followers: number | null; posts: number | null; own: boolean;
  recent: { caption: string; likes: number | null; comments: number | null; type: string | null; at: string | null }[];
};
type Discovered = {
  username?: string; name?: string; biography?: string; website?: string; followers_count?: number; media_count?: number;
  media?: { data?: { caption?: string; like_count?: number; comments_count?: number; media_type?: string; timestamp?: string }[] };
};

/**
 * Any Instagram business or creator profile, read through the brand's own Meta login with Meta's Business Discovery — the official,
 * free way to see another professional account's followers, post count, bio and latest posts. Null when the brand has no Meta login
 * with an Instagram account; "personal" when the profile isn't a business or creator account (Meta only shows those).
 */
export async function igProfile(brandId: string, handle: string): Promise<IgProfile | "personal" | null> {
  const user = handle.replace(/^@/, "").toLowerCase();
  if (!/^[a-z0-9._]{1,30}$/.test(user)) return null;
  const c = await metaConn(brandId);
  if (!c) return null;
  const acct = await account(c.token, c.account).catch(() => null);
  if (!acct) return null;
  const fields = `business_discovery.username(${user}){username,name,biography,website,followers_count,media_count,media.limit(12){caption,like_count,comments_count,media_type,timestamp}}`;
  try {
    const r = await metaGet<{ business_discovery?: Discovered }>(acct.id, { fields }, c.token);
    const d = r.business_discovery;
    if (!d) return "personal";
    return {
      username: d.username ?? user, name: d.name ?? null, bio: d.biography ?? null, website: d.website ?? null,
      followers: d.followers_count ?? null, posts: d.media_count ?? null, own: acct.username.toLowerCase() === user,
      recent: (d.media?.data ?? []).map((m) => ({ caption: (m.caption ?? "").slice(0, 400), likes: m.like_count ?? null, comments: m.comments_count ?? null, type: m.media_type ?? null, at: m.timestamp ?? null })),
    };
  } catch (e) {
    // Meta answers "cannot find user" for personal accounts and for handles that don't exist.
    if (/\(#110\)|cannot be found|cannot find|invalid user/i.test((e as Error).message)) return "personal";
    console.error("[ig] business discovery", (e as Error).message.slice(0, 200));
    return null;
  }
}
