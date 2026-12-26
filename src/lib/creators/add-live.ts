import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { snapshotOf } from "../tikhub/read-post";
import { parseLiveLink, videoKey } from "./post-url";
import { readLiveVideo } from "./performance";
import { dbTransient, withDbRetry } from "../db/retry";
import type { BrandLivePost } from "./brand-view";

const Camp = schema.kayCampaigns, Person = schema.campaignInfluencers, Inf = schema.influencers, Post = schema.contentPosts;

const cleanHandle = (v: string | null | undefined) => (v ?? "").replace(/^@/, "").trim().slice(0, 64) || null;

/** Put a live TikTok or Instagram video on one of the brand's campaigns, creating the creator row when they are not on it yet. */
export async function addBrandVideo(brandId: string, campaignId: string, raw: string): Promise<{ post: BrandLivePost } | { error: string }> {
  try {
    return await withDbRetry(() => writeBrandVideo(brandId, campaignId, raw));
  } catch (e) {
    if (!dbTransient(e)) throw e;
    const kept = await keptBrandVideo(brandId, campaignId, raw).catch(() => null);
    if (kept) return { post: kept };
    return { error: "The database was busy. Try again." };
  }
}

async function writeBrandVideo(brandId: string, campaignId: string, raw: string): Promise<{ post: BrandLivePost } | { error: string }> {
  if (!/^[0-9a-f-]{36}$/i.test(campaignId)) return { error: "Pick a campaign." };
  const link = parseLiveLink(raw);
  if ("error" in link) return link;
  const [camp] = await db.select({ id: Camp.id, name: Camp.name }).from(Camp).where(and(eq(Camp.id, campaignId), eq(Camp.brandId, brandId))).limit(1);
  if (!camp) return { error: "That campaign isn’t on this brand." };

  const already = await db.select({ id: Post.id, url: Post.postUrl }).from(Post)
    .innerJoin(Person, eq(Person.id, Post.campaignInfluencerId))
    .where(and(eq(Person.campaignId, camp.id), sql`${Post.postUrl} is not null`));
  if (already.some((row) => row.url && videoKey(row.url) === videoKey(link.url))) return { error: "That video is already on this campaign." };

  const read = await readLiveVideo(link.url).catch(() => null);
  const handle = cleanHandle(link.handle) ?? cleanHandle(read?.handle) ?? (link.video ? `video-${link.video}`.slice(0, 64) : null);
  if (!handle) return { error: "Couldn’t tell who posted this video. Paste the full TikTok or Instagram link." };
  const name = (read?.name ?? handle).trim().slice(0, 120) || handle;

  const [have] = await db.select({ id: Inf.id }).from(Inf).where(and(eq(Inf.platform, link.platform), sql`lower(${Inf.handle}) = ${handle.toLowerCase()}`)).limit(1);
  let influencerId = have?.id;
  if (!influencerId) {
    const [made] = await db.insert(Inf).values({ handle, platform: link.platform, name, followers: 0 }).onConflictDoNothing({ target: [Inf.platform, Inf.handle] }).returning({ id: Inf.id });
    influencerId = made?.id ?? (await db.select({ id: Inf.id }).from(Inf).where(and(eq(Inf.platform, link.platform), sql`lower(${Inf.handle}) = ${handle.toLowerCase()}`)).limit(1))[0]?.id;
  }
  if (!influencerId) return { error: "That video couldn’t be added. Try again." };

  await db.insert(Person).values({ campaignId: camp.id, influencerId, approvalStatus: "approved" }).onConflictDoNothing({ target: [Person.campaignId, Person.influencerId] });
  await db.update(Person).set({ approvalStatus: "approved", updatedAt: new Date() }).where(and(eq(Person.campaignId, camp.id), eq(Person.influencerId, influencerId)));
  const [person] = await db.select({ id: Person.id }).from(Person).where(and(eq(Person.campaignId, camp.id), eq(Person.influencerId, influencerId))).limit(1);
  if (!person) return { error: "That video couldn’t be added. Try again." };

  const again = await db.select({ url: Post.postUrl }).from(Post)
    .innerJoin(Person, eq(Person.id, Post.campaignInfluencerId))
    .where(and(eq(Person.campaignId, camp.id), sql`${Post.postUrl} is not null`));
  if (again.some((row) => row.url && videoKey(row.url) === videoKey(link.url))) return { error: "That video is already on this campaign." };

  const snap = read?.snap ?? null;
  const [empty] = await db.select({ id: Post.id, url: Post.postUrl }).from(Post).where(eq(Post.campaignInfluencerId, person.id)).limit(1);
  const now = new Date();
  let postId: string;
  if (empty && !empty.url) {
    await db.update(Post).set({ postUrl: link.url, platform: link.platform, status: "posted", engagementSnapshot: snap, updatedAt: now }).where(eq(Post.id, empty.id));
    postId = empty.id;
  } else {
    const [row] = await db.insert(Post).values({ campaignInfluencerId: person.id, platform: link.platform, postUrl: link.url, status: "posted", engagementSnapshot: snap }).returning({ id: Post.id });
    if (!row) return { error: "That video couldn’t be added. Try again." };
    postId = row.id;
  }

  return {
    post: {
      id: postId, creator: name, handle: `@${handle}`, url: link.url, campaignId: camp.id, campaign: camp.name, stat: snapshotOf(snap) ?? snap,
    },
  };
}

/** Take a live video off this brand. The creator stays on the campaign; only the post is removed. */
export async function removeBrandVideo(brandId: string, postId: string): Promise<{ ok: true } | { error: string }> {
  if (!/^[0-9a-f-]{36}$/i.test(postId)) return { error: "That video isn’t on this brand." };
  try {
    return await withDbRetry(async () => {
      const [row] = await db.select({ id: Post.id }).from(Post)
        .innerJoin(Person, eq(Person.id, Post.campaignInfluencerId))
        .innerJoin(Camp, eq(Camp.id, Person.campaignId))
        .where(and(eq(Post.id, postId), eq(Camp.brandId, brandId))).limit(1);
      if (!row) return { error: "That video isn’t on this brand." };
      await db.delete(Post).where(eq(Post.id, postId));
      return { ok: true as const };
    });
  } catch (e) {
    if (!dbTransient(e)) throw e;
    return { error: "The database was busy. Try again." };
  }
}

async function keptBrandVideo(brandId: string, campaignId: string, raw: string): Promise<BrandLivePost | null> {
  const link = parseLiveLink(raw);
  if ("error" in link) return null;
  const rows = await db.select({
    id: Post.id, url: Post.postUrl, snapshot: Post.engagementSnapshot, name: Inf.name, handle: Inf.handle, campaign: Camp.name,
  }).from(Post).innerJoin(Person, eq(Person.id, Post.campaignInfluencerId)).innerJoin(Inf, eq(Inf.id, Person.influencerId)).innerJoin(Camp, eq(Camp.id, Person.campaignId))
    .where(and(eq(Camp.brandId, brandId), eq(Camp.id, campaignId), sql`${Post.postUrl} is not null`));
  const row = rows.find((r) => r.url && videoKey(r.url) === videoKey(link.url));
  if (!row?.url) return null;
  return { id: row.id, creator: row.name || row.handle, handle: `@${row.handle.replace(/^@/, "")}`, url: row.url, campaignId, campaign: row.campaign, stat: snapshotOf(row.snapshot) };
}
