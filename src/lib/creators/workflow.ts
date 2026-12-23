import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { applyDealPatch, asDealPatch, isNoEmailPatch } from "./deal";
import { shippingUpdateObjective } from "./objective";
import { firstTouchHasForm } from "./form";
import { openPortalFor } from "./account";
import { toPortal } from "./parcel";
import { record } from "./events";
import { optedOut } from "../mail/optout";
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
const Box = schema.brandOutreachMailboxes;
const Conn = schema.emailConnections;
const Thread = schema.emailThreads;
const Msg = schema.emailMessages;

async function owned(brandId: string, campaignInfluencerId: string) {
  const [row] = await db.select({
    id: CI.id, campaignId: CI.campaignId, platform: I.platform, email: I.email, approval: CI.approvalStatus, agreement: Deal.agreementStatus,
  }).from(CI).innerJoin(Camp, eq(Camp.id, CI.campaignId)).innerJoin(I, eq(I.id, CI.influencerId)).leftJoin(Deal, eq(Deal.campaignInfluencerId, CI.id)).where(and(eq(CI.id, campaignInfluencerId), eq(Camp.brandId, brandId))).limit(1);
  return row ?? null;
}

export type DraftEdit = { subject: string; body: string };
const same = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

/** Why an approved email came back, without Gmail's own error text. */
const inWords = (why: string) => (/^Gmail (?:send|refresh)|[{}<>]|fetch|\b\d{3}\b|not configured/i.test(why) ? "Gmail didn’t take this one. Try again." : why);

/** The whole email, to read before anyone approves it. */
export async function readDraft(brandId: string, draftId: string): Promise<{ id: string; name: string; from: string | null; to: string; subject: string; body: string; first: boolean; problem: string | null } | null> {
  const [d] = await db.select({ id: D.id, ci: D.campaignInfluencerId, subject: D.subject, body: D.body, intent: D.intent, status: D.status, name: I.name, handle: I.handle, email: I.email, failed: J.lastError }).from(D)
    .leftJoin(J, and(eq(J.draftId, D.id), eq(J.status, "failed"))).innerJoin(CI, eq(CI.id, D.campaignInfluencerId)).innerJoin(I, eq(I.id, CI.influencerId)).innerJoin(Camp, eq(Camp.id, D.campaignId)).where(and(eq(D.id, draftId), eq(Camp.brandId, brandId))).limit(1);
  if (!d || d.status !== "pending_approval") return null;
  const [thread] = await db.select({ box: Thread.emailConnectionId }).from(Thread).where(eq(Thread.campaignInfluencerId, d.ci)).limit(1);
  const [box] = thread?.box ? await db.select({ email: Conn.email }).from(Conn).where(eq(Conn.id, thread.box)).limit(1) : [];
  return { id: d.id, name: d.name || d.handle, from: box?.email ?? null, to: d.email ?? "", subject: d.subject, body: d.body, first: d.intent === "first_touch", problem: d.failed ? inWords(d.failed) : null };
}

/** Throw a waiting draft away. The agent writes to this person again only when they write to us. */
export async function discardDraft(brandId: string, memberId: string, draftId: string): Promise<{ ok: true } | { error: string }> {
  const [draft] = await db.select({ id: D.id, ci: D.campaignInfluencerId, status: D.status }).from(D).where(eq(D.id, draftId)).limit(1);
  if (!draft || !(await owned(brandId, draft.ci))) return { error: "That email is no longer here." };
  if (draft.status !== "pending_approval") return { error: "That email is not waiting for approval." };
  await db.update(D).set({ status: "cancelled", updatedAt: new Date() }).where(and(eq(D.id, draft.id), eq(D.status, "pending_approval")));
  await record({ kind: "checked", key: `draft:${draft.id}`, person: draft.ci, meta: { discarded: true, by: memberId } });
  return { ok: true };
}

/** Someone who applied through the open form: put them on the campaign, or turn them down. */
export async function decideApplicant(brandId: string, campaignInfluencerId: string, yes: boolean): Promise<{ ok: true } | { error: string }> {
  const person = await owned(brandId, campaignInfluencerId);
  if (!person) return { error: "That creator is not on this campaign." };
  if (person.approval !== "pending") return { error: "This one is already decided." };
  const now = new Date();
  await db.update(CI).set({ approvalStatus: yes ? "approved" : "dropped", updatedAt: now }).where(eq(CI.id, person.id));
  if (yes) {
    // They filled the form in when they applied, so a yes from us is the last thing missing.
    const was = { agreementStatus: "agreed", formCompletedAt: now };
    await db.insert(Deal).values({ campaignInfluencerId: person.id, ...was }).onConflictDoUpdate({ target: Deal.campaignInfluencerId, set: { ...was, updatedAt: now } });
    await record({ kind: "signed_up", key: person.id, person: person.id, campaignId: person.campaignId, meta: { via: "open" } });
    await openPortalFor(person.id);
  }
  return { ok: true };
}

/** Approve one waiting draft, as written or as edited. The deal patch is written here, and only here, then a send job is queued. */
export async function approveDraft(brandId: string, memberId: string, draftId: string, edit?: DraftEdit): Promise<{ ok: true } | { error: string }> {
  const [draft] = await db.select().from(D).where(eq(D.id, draftId)).limit(1);
  if (!draft) return { error: "That email is no longer here." };
  const person = await owned(brandId, draft.campaignInfluencerId);
  if (!person || person.campaignId !== draft.campaignId) return { error: "That email is not on this campaign." };
  if (draft.status !== "pending_approval") return { error: "That email is not waiting for approval." };
  const subject = (edit?.subject ?? draft.subject).trim().slice(0, 200), body = (edit?.body ?? draft.body).trim().slice(0, 20_000);
  if (!subject || !body) return { error: "Add a subject and a message." };
  const [thread] = await db.select({ id: Thread.id }).from(Thread).where(eq(Thread.campaignInfluencerId, draft.campaignInfluencerId)).limit(1);
  const [sent] = thread
    ? await db.select({ id: Msg.id }).from(Msg).where(and(eq(Msg.threadId, thread.id), eq(Msg.direction, "outbound"))).limit(1)
    : [];
  const kind = sent ? "reply" : "first_touch";
  if (kind === "first_touch" && firstTouchHasForm(body)) return { error: "The first email cannot include the signup form." };
  const patch = asDealPatch(draft.proposedDealPatch);
  if (!isNoEmailPatch(patch)) {
    if (person.approval === "dropped") return { error: "This creator is off the campaign." };
    if (await optedOut(person.email)) return { error: "This address asked us to stop, or does not exist." };
    const [box] = await db.select({ id: Box.emailConnectionId }).from(Box).innerJoin(Conn, eq(Conn.id, Box.emailConnectionId)).where(and(eq(Box.brandId, brandId), eq(Conn.status, "connected"))).limit(1);
    if (!box) return { error: "Connect a Gmail address for this brand under Mail first." };
  }
  if (patch) await applyDealPatch(draft.campaignInfluencerId, patch);
  const now = new Date();
  if (isNoEmailPatch(patch)) {
    await db.update(D).set({ status: "cancelled", approvedBy: memberId, approvedAt: now, updatedAt: now }).where(eq(D.id, draft.id));
    return { ok: true };
  }
  if (person.agreement === "unsubscribed" || person.agreement === "declined") return { error: "This creator is not taking mail." };
  const edited = !same(subject, draft.subject) || !same(body, draft.body);
  // One press wins: a second one, or a stop that arrived in between, finds the draft no longer waiting.
  const claimed = await db.update(D).set({ status: "queued", intent: kind, threadMode: kind === "first_touch" ? "new" : "reply", subject, body, approvedBy: memberId, approvedAt: now, updatedAt: now }).where(and(eq(D.id, draft.id), eq(D.status, "pending_approval"))).returning({ id: D.id });
  if (!claimed.length) return { error: "That email is not waiting for approval." };
  await record({ kind: "checked", key: `draft:${draft.id}`, person: draft.campaignInfluencerId, campaignId: draft.campaignId, meta: { edited, by: memberId } });
  // One that came back and is approved again goes on the same job.
  await db.insert(J).values({ draftId: draft.id, campaignId: draft.campaignId, brandId, kind, availableAt: now })
    .onConflictDoUpdate({ target: J.draftId, set: { status: "queued", kind, availableAt: now, attempts: 0, deferReason: null, lastError: null, updatedAt: now }, setWhere: inArray(J.status, ["failed", "cancelled"]) });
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
  await toPortal(person.id);
  const [waiting] = await db.select({ id: D.id }).from(D).where(and(eq(D.campaignInfluencerId, person.id), eq(D.status, "pending_approval"), sql`${SHIPPING} = any(${D.focusKeys})`)).limit(1);
  if (!waiting) {
    const goal = shippingUpdateObjective();
    // A short note in the brand's voice: what is coming, how to follow it, and when the video is due. It waits for a person.
    const [names] = await db.select({ name: I.name, handle: I.handle, brand: schema.brands.name, product: schema.kayCampaignBriefs.productInfo, campaign: Camp.name })
      .from(CI).innerJoin(I, eq(I.id, CI.influencerId)).innerJoin(Camp, eq(Camp.id, CI.campaignId)).innerJoin(schema.brands, eq(schema.brands.id, Camp.brandId))
      .leftJoin(schema.kayCampaignBriefs, eq(schema.kayCampaignBriefs.campaignId, Camp.id)).where(eq(CI.id, person.id)).limit(1);
    const first = (names?.name || names?.handle || "").trim().split(/\s+/)[0];
    const product = (names?.product as { name?: string } | null)?.name || names?.campaign || "Your product";
    const body = [
      first ? `Hi ${first},` : "Hi,",
      `${product} is on the way${who ? ` with ${who}` : ""}.\nTracking: ${number}`,
      "Your video is due 14 days after it arrives. Your brief is in your portal.",
      names?.brand ?? "",
    ].filter(Boolean).join("\n\n");
    await db.insert(D).values({
      campaignId: person.campaignId, campaignInfluencerId: person.id, intent: "reply", threadMode: "reply",
      subject: `${product} is on the way`, body, status: "pending_approval",
      uiGroup: goal.uiGroup, objective: goal.goal, focusKeys: goal.focusKeys, priority: goal.priority,
    });
  }
  return { ok: true };
}

const SHIPPING = "shipping_update";
const R = schema.creatorReminders;

/** The parcel arrived. The board moves to Delivered. */
export async function markDelivered(brandId: string, campaignInfluencerId: string): Promise<{ ok: true } | { error: string }> {
  const person = await owned(brandId, campaignInfluencerId);
  if (!person) return { error: "That creator is not on this campaign." };
  const now = new Date();
  const [box] = await db.select({ id: S.id }).from(S).where(eq(S.campaignInfluencerId, person.id)).limit(1);
  if (!box) return { error: "Add a tracking number before marking it delivered." };
  await db.update(S).set({ deliveryStatus: "delivered", deliveredAt: now, updatedAt: now }).where(eq(S.id, box.id));
  await toPortal(person.id);
  // The shipping update: one note that it arrived, with what to film and the due date. It is drafted on the next agent pass and waits for a person.
  const due = new Date(now.getTime() + 14 * 86_400_000).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
  const [have] = await db.select({ id: R.id }).from(R).where(and(eq(R.campaignInfluencerId, person.id), eq(R.kind, "delivered"))).limit(1);
  if (!have) {
    await db.insert(R).values({ campaignId: person.campaignId, campaignInfluencerId: person.id, kind: "delivered", dueAt: now, createdBy: "tick",
      note: `The product arrived today. Say we hope they like it, remind them in one line what to film, and that the video is due ${due}. Short and warm, no pressure.` });
    const { enqueueAgentTick } = await import("./hermes-tick");
    await enqueueAgentTick(person.campaignId, "delivered").catch(() => undefined);
  }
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
