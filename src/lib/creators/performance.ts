import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { env } from "../env";
import { linkEnds } from "../research/link-ends";
import { authorOfInstagram, authorOfTikTok, readInstagram, readTikTok, snapshotOf, type PostSnapshot } from "../tikhub/read-post";

const Post = schema.contentPosts;
const Person = schema.campaignInfluencers;
const Campaign = schema.kayCampaigns;
const TIKHUB = "https://api.tikhub.io";

function failed(message: string): PostSnapshot {
  return { views: null, likes: null, comments: null, shares: null, saves: null, cover: null, video: null, caption: null, postedAt: null, fetchedAt: new Date().toISOString(), error: message.slice(0, 180) };
}

async function tikhub(path: string, params: Record<string, string>): Promise<unknown> {
  const key = env.tikhubKey();
  if (!key) throw new Error("TikHub isn’t configured.");
  const url = new URL(path, TIKHUB);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(25_000) });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error("TikHub didn’t answer.");
  return body;
}

/** The current video and its counts for one live post. TikTok and Instagram only. */
export async function readLivePost(url: string): Promise<PostSnapshot> {
  return (await readLiveVideo(url)).snap;
}

/** The video, its counts, and who posted it. One TikHub read. */
export async function readLiveVideo(url: string): Promise<{ snap: PostSnapshot; handle: string | null; name: string | null }> {
  let host = "";
  try { host = new URL(url).hostname; } catch { return { snap: failed("That link isn’t a video."), handle: null, name: null }; }
  try {
    const name = host.replace(/^www\./, "").toLowerCase();
    if (name === "tiktok.com" || name.endsWith(".tiktok.com")) {
      const body = await tikhub("/api/v1/tiktok/app/v3/fetch_one_video_by_share_url", { share_url: url });
      return { snap: readTikTok(body), ...authorOfTikTok(body) };
    }
    if (name === "instagram.com" || name.endsWith(".instagram.com")) {
      const body = await tikhub("/api/v1/instagram/v1/fetch_post_by_url", { post_url: url });
      return { snap: readInstagram(body), ...authorOfInstagram(body) };
    }
    return { snap: failed("This link isn’t a TikTok or Instagram video."), handle: null, name: null };
  } catch (e) {
    return { snap: failed(e instanceof Error ? e.message : "Couldn’t read this video."), handle: null, name: null };
  }
}

/** A new read on top of the last one. A count the new read is missing keeps its last value, and a read that failed changes nothing but the note. */
export function keepCounts(had: PostSnapshot | null, now: PostSnapshot): PostSnapshot {
  if (!had) return now;
  if (now.error) return had.error ? now : { ...had, error: now.error };
  return { ...now, views: now.views ?? had.views, likes: now.likes ?? had.likes, comments: now.comments ?? had.comments, shares: now.shares ?? had.shares, saves: now.saves ?? had.saves, caption: now.caption ?? had.caption, postedAt: now.postedAt ?? had.postedAt };
}

/**
 * Read the given posts on this brand's campaign and store what TikHub returned.
 * Posts that are not on the campaign are skipped. One failure does not stop the rest.
 */
async function refreshOwned(brandId: string, postIds: string[], campaignId?: string): Promise<Record<string, PostSnapshot>> {
  const ids = [...new Set(postIds)].slice(0, 8);
  if (!ids.length) return {};
  if (!env.tikhubKey()) throw new Error("TikHub isn’t configured.");
  const rows = await db.select({ id: Post.id, url: Post.postUrl, had: Post.engagementSnapshot }).from(Post)
    .innerJoin(Person, eq(Person.id, Post.campaignInfluencerId))
    .innerJoin(Campaign, eq(Campaign.id, Person.campaignId))
    .where(and(eq(Campaign.brandId, brandId), campaignId ? eq(Campaign.id, campaignId) : sql`true`, inArray(Post.id, ids)));
  const out: Record<string, PostSnapshot> = {};
  await Promise.all(rows.map(async (row) => {
    const snap = row.url ? await readLivePost(row.url) : failed("No post link."), had = snapshotOf(row.had);
    out[row.id] = keepCounts(had, snap);
    if (snap.error && had && !had.error) return; // couldn't be read this time: what we saved last time stays
    await db.update(Post).set({ engagementSnapshot: out[row.id], updatedAt: new Date() }).where(eq(Post.id, row.id));
  }));
  return out;
}

/** Read the given posts on this brand's campaign and store what TikHub returned. One failure does not stop the rest. */
export async function refreshPosts(brandId: string, campaignId: string, postIds: string[]): Promise<Record<string, PostSnapshot>> {
  return refreshOwned(brandId, postIds, campaignId);
}

/** The same read, across every campaign of the brand. */
export async function refreshBrandPosts(brandId: string, postIds: string[]): Promise<Record<string, PostSnapshot>> {
  return refreshOwned(brandId, postIds);
}

const reading = new Map<string, Promise<PostSnapshot>>();
/**
 * A post's picture and video at links that work now, for someone who may see its brand. The kept ones while they last; else the post is
 * read again and kept, unless it couldn't be read: then the counts we have stay as they are.
 */
export async function freshPostMedia(postId: string, allowed: (brandId: string) => boolean): Promise<{ cover: string | null; video: string | null; until: number } | null> {
  const [row] = await db.select({ url: Post.postUrl, snapshot: Post.engagementSnapshot, brandId: Campaign.brandId }).from(Post)
    .innerJoin(Person, eq(Person.id, Post.campaignInfluencerId)).innerJoin(Campaign, eq(Campaign.id, Person.campaignId)).where(eq(Post.id, postId)).limit(1);
  if (!row?.url || !row.brandId || !allowed(row.brandId)) return null;
  const lasts = (s: PostSnapshot) => {
    const ends = [linkEnds(s.cover), linkEnds(s.video)].filter((n): n is number => n != null);
    return Math.min(Date.now() + 3_600_000, ...ends.map((n) => n - 300_000));
  };
  const kept = snapshotOf(row.snapshot);
  // Only a link that says when it ends can be trusted to still work: the viewer is here because one didn't.
  if (kept && linkEnds(kept.cover) != null && lasts(kept) > Date.now()) return { cover: kept.cover, video: kept.video, until: lasts(kept) };
  const url = row.url, ask = reading.get(postId) ?? readLivePost(url).finally(() => reading.delete(postId));
  reading.set(postId, ask);
  const now = await ask;
  if (now.error || (!now.cover && !now.video)) return null;
  await db.update(Post).set({ engagementSnapshot: now, updatedAt: new Date() }).where(eq(Post.id, postId));
  return { cover: now.cover, video: now.video, until: lasts(now) };
}
