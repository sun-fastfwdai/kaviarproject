import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { env } from "../env";
import { readInstagram, readTikTok, type PostSnapshot } from "../tikhub/read-post";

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
  let host = "";
  try { host = new URL(url).hostname; } catch { return failed("That link isn’t a video."); }
  try {
    if (host.includes("tiktok.com")) return readTikTok(await tikhub("/api/v1/tiktok/app/v3/fetch_one_video_by_share_url", { share_url: url }));
    if (host.includes("instagram.com")) return readInstagram(await tikhub("/api/v1/instagram/v1/fetch_post_by_url", { post_url: url }));
    return failed("This link isn’t a TikTok or Instagram video.");
  } catch (e) {
    return failed(e instanceof Error ? e.message : "Couldn’t read this video.");
  }
}

/**
 * Read the given posts on this brand's campaign and store what TikHub returned.
 * Posts that are not on the campaign are skipped. One failure does not stop the rest.
 */
async function refreshOwned(brandId: string, postIds: string[], campaignId?: string): Promise<Record<string, PostSnapshot>> {
  const ids = [...new Set(postIds)].slice(0, 8);
  if (!ids.length) return {};
  if (!env.tikhubKey()) throw new Error("TikHub isn’t configured.");
  const rows = await db.select({ id: Post.id, url: Post.postUrl }).from(Post)
    .innerJoin(Person, eq(Person.id, Post.campaignInfluencerId))
    .innerJoin(Campaign, eq(Campaign.id, Person.campaignId))
    .where(and(eq(Campaign.brandId, brandId), campaignId ? eq(Campaign.id, campaignId) : sql`true`, inArray(Post.id, ids)));
  const out: Record<string, PostSnapshot> = {};
  await Promise.all(rows.map(async (row) => {
    const snap = row.url ? await readLivePost(row.url) : failed("No post link.");
    await db.update(Post).set({ engagementSnapshot: snap, updatedAt: new Date() }).where(eq(Post.id, row.id));
    out[row.id] = snap;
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
