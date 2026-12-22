import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { campaignOfSend } from "./assigned";
import { onCampaign } from "./on";
import { savePostUrl } from "./workflow";

const P = schema.campaignInfluencers, I = schema.influencers, Camp = schema.kayCampaigns, Post = schema.contentPosts;

/** The creator's row on the campaign that owns this send, found by their email. Null when they came in through a brief alone. */
async function personOf(creatorId: string, sendId: string): Promise<{ id: string; brandId: string } | null> {
  const campaignId = await campaignOfSend(creatorId, sendId);
  if (!campaignId) return null;
  const [me] = await db.select({ email: schema.creators.email }).from(schema.creators).where(eq(schema.creators.id, creatorId)).limit(1);
  if (!me) return null;
  const [row] = await db.select({ id: P.id, brandId: Camp.brandId }).from(P)
    .innerJoin(I, eq(I.id, P.influencerId)).innerJoin(Camp, eq(Camp.id, P.campaignId))
    .where(and(eq(P.campaignId, campaignId), sql`lower(${I.email}) = ${me.email.trim().toLowerCase()}`, onCampaign)).limit(1);
  return row ?? null;
}

/** The live post the creator sent us for this brief. `can` is false when there is no campaign row to keep it on. */
export async function myPost(creatorId: string, sendId: string): Promise<{ url: string | null; can: boolean }> {
  const person = await personOf(creatorId, sendId);
  if (!person) return { url: null, can: false };
  const [post] = await db.select({ url: Post.postUrl }).from(Post).where(eq(Post.campaignInfluencerId, person.id)).limit(1);
  return { url: post?.url ?? null, can: true };
}

const SOCIAL = /(^|\.)(tiktok\.com|instagram\.com|youtube\.com|youtu\.be|facebook\.com|fb\.watch|x\.com|twitter\.com|threads\.net|pinterest\.com|snapchat\.com)$/i;

/** Save the link to the creator's live post. It lands where the team reads posts and performance. */
export async function saveMyPost(creatorId: string, sendId: string, url: string): Promise<{ ok: true } | { error: string }> {
  const link = url.trim();
  let host = "";
  try { const u = new URL(link); if (u.protocol !== "https:") throw new Error(); host = u.hostname; } catch { return { error: "Paste the full link to your post, starting with https://" }; }
  if (!SOCIAL.test(host)) return { error: "Paste the link to your post on TikTok, Instagram or YouTube." };
  const person = await personOf(creatorId, sendId);
  if (!person) return { error: "This brief isn’t on a campaign." };
  return savePostUrl(person.brandId, person.id, link);
}
