import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { applyDealPatch, asDealPatch, isNoEmailPatch } from "./deal";
import { shippingUpdateObjective } from "./objective";
import { recordMailEvent } from "../mail/events";

const D = schema.outreachDrafts;
const J = schema.outreachSendJobs;
const CI = schema.campaignInfluencers;
const Camp = schema.kayCampaigns;
const S = schema.shipments;
const Post = schema.contentPosts;
const Pay = schema.creatorPayments;
const I = schema.influencers;
const Deal = schema.campaignInfluencerDeals;

async function owned(brandId: string, campaignInfluencerId: string) {
  const [row] = await db.select({
    id: CI.id, campaignId: CI.campaignId, platform: I.platform, agreement: Deal.agreementStatus,
  }).from(CI).innerJoin(Camp, eq(Camp.id, CI.campaignId)).innerJoin(I, eq(I.id, CI.influencerId)).leftJoin(Deal, eq(Deal.campaignInfluencerId, CI.id)).where(and(eq(CI.id, campaignInfluencerId), eq(Camp.brandId, brandId))).limit(1);
  return row ?? null;
}

/** Approve one waiting draft. The deal patch is written here, and only here, then a send job is queued. */
export async function approveDraft(brandId: string, memberId: string, draftId: string): Promise<{ ok: true } | { error: string }> {
  const [draft] = await db.select().from(D).where(eq(D.id, draftId)).limit(1);
  if (!draft) return { error: "That email is no longer here." };
  const person = await owned(brandId, draft.campaignInfluencerId);
  if (!person || person.campaignId !== draft.campaignId) return { error: "That email is not on this campaign." };
  if (draft.status !== "pending_approval") return { error: "That email is not waiting for approval." };
  const patch = asDealPatch(draft.proposedDealPatch);
  if (patch) await applyDealPatch(draft.campaignInfluencerId, patch);
  const now = new Date();
  if (isNoEmailPatch(patch)) {
    await db.update(D).set({ status: "cancelled", approvedBy: memberId, approvedAt: now, updatedAt: now }).where(eq(D.id, draft.id));
    return { ok: true };
  }
  if (person.agreement === "unsubscribed" || person.agreement === "declined") return { error: "This creator is not taking mail." };
  const kind = draft.intent === "first_touch" ? "first_touch" : "reply";
  await db.insert(J).values({ draftId: draft.id, campaignId: draft.campaignId, brandId, kind, availableAt: now }).onConflictDoNothing();
  await db.update(D).set({ status: "queued", approvedBy: memberId, approvedAt: now, updatedAt: now }).where(eq(D.id, draft.id));
  await recordMailEvent({ step: "draft.approved", ok: true, brandId, campaignInfluencerId: draft.campaignInfluencerId, detail: kind });
  return { ok: true };
}

/** Save a tracking number and stage the shipping note. It does not send until someone approves it. */
export async function saveTracking(brandId: string, campaignInfluencerId: string, carrier: string, trackingNumber: string): Promise<{ ok: true } | { error: string }> {
  const person = await owned(brandId, campaignInfluencerId);
  if (!person) return { error: "That creator is not on this campaign." };
  const number = trackingNumber.trim().slice(0, 80);
  const who = carrier.trim().slice(0, 40);
  if (!number) return { error: "Add a tracking number." };
  const now = new Date();
  const [box] = await db.select({ id: S.id }).from(S).where(eq(S.campaignInfluencerId, person.id)).limit(1);
  if (box) await db.update(S).set({ carrier: who || null, trackingNumber: number, deliveryStatus: "in_transit", shippedAt: now, updatedAt: now }).where(eq(S.id, box.id));
  else await db.insert(S).values({ campaignInfluencerId: person.id, carrier: who || null, trackingNumber: number, deliveryStatus: "in_transit", shippedAt: now });
  const [waiting] = await db.select({ id: D.id }).from(D).where(and(eq(D.campaignInfluencerId, person.id), eq(D.status, "pending_approval"), sql`${SHIPPING} = any(${D.focusKeys})`)).limit(1);
  if (!waiting) {
    const goal = shippingUpdateObjective();
    const body = `Your product is on the way.${who ? `\n${who}` : ""}\nTracking: ${number}`;
    await db.insert(D).values({
      campaignId: person.campaignId, campaignInfluencerId: person.id, intent: "reply", threadMode: "reply",
      subject: "Your product is on the way", body, status: "pending_approval",
      uiGroup: goal.uiGroup, objective: goal.goal, focusKeys: goal.focusKeys, priority: goal.priority,
    });
  }
  return { ok: true };
}

const SHIPPING = "shipping_update";

/** The parcel arrived. The board moves to Delivered. */
export async function markDelivered(brandId: string, campaignInfluencerId: string): Promise<{ ok: true } | { error: string }> {
  const person = await owned(brandId, campaignInfluencerId);
  if (!person) return { error: "That creator is not on this campaign." };
  const now = new Date();
  const [box] = await db.select({ id: S.id }).from(S).where(eq(S.campaignInfluencerId, person.id)).limit(1);
  if (!box) return { error: "Add a tracking number before marking it delivered." };
  await db.update(S).set({ deliveryStatus: "delivered", deliveredAt: now, updatedAt: now }).where(eq(S.id, box.id));
  return { ok: true };
}

/** Save the live post. The board reads content_posts. */
export async function savePostUrl(brandId: string, campaignInfluencerId: string, url: string): Promise<{ ok: true } | { error: string }> {
  const person = await owned(brandId, campaignInfluencerId);
  if (!person) return { error: "That creator is not on this campaign." };
  const link = url.trim().slice(0, 500);
  if (!/^https:\/\//.test(link)) return { error: "Paste the https link to the live post." };
  const [post] = await db.select({ id: Post.id }).from(Post).where(eq(Post.campaignInfluencerId, person.id)).limit(1);
  const now = new Date();
  if (post) await db.update(Post).set({ postUrl: link, status: "posted", updatedAt: now }).where(eq(Post.id, post.id));
  else await db.insert(Post).values({ campaignInfluencerId: person.id, platform: person.platform || "unknown", postUrl: link, status: "posted" });
  return { ok: true };
}

/** Mark the creator paid. */
export async function markPaid(brandId: string, campaignInfluencerId: string): Promise<{ ok: true } | { error: string }> {
  const person = await owned(brandId, campaignInfluencerId);
  if (!person) return { error: "That creator is not on this campaign." };
  const now = new Date();
  const [pay] = await db.select({ id: Pay.id }).from(Pay).where(eq(Pay.campaignInfluencerId, person.id)).limit(1);
  if (pay) await db.update(Pay).set({ status: "paid", paidAt: now, updatedAt: now }).where(eq(Pay.id, pay.id));
  else await db.insert(Pay).values({ campaignInfluencerId: person.id, status: "paid", paidAt: now });
  return { ok: true };
}
