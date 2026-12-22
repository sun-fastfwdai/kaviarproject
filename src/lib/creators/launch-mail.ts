import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { drainMailQueue } from "../mail/queue";
import { stageInstructedDraft } from "./composer";
import { firstTouchHasForm } from "./form";
import { record } from "./events";
import { approveDraft } from "./workflow";
import { onCampaign } from "./on";

const C = schema.kayCampaigns;
const B = schema.kayCampaignBriefs;
const Brand = schema.brands;
const CI = schema.campaignInfluencers;
const I = schema.influencers;
const D = schema.outreachDrafts;
const P = schema.brandOutreachMailboxes;
const Conn = schema.emailConnections;

export const FIRST = "Write the first email to this creator. Say who the brand is, what the campaign is, what they would get and what we would like them to film. End by asking whether they want to take part. Under 120 words. No link.";

const OFFER: Record<string, (fee: number | null) => string> = {
  gifted: () => "We'll send you the product.",
  paid: (fee) => (fee ? `This is a paid campaign, $${fee} per video.` : "This is a paid campaign."),
  paid_affiliate: (fee) => (fee ? `This is a paid campaign, $${fee} per video, plus a commission on sales.` : "This is a paid campaign, plus a commission on sales."),
};

/** The first email, written from the campaign facts when the draft model cannot. */
export function firstTouchFallback(v: { brand: string; creator: string; product: string; offer: string; fee: number | null }): { subject: string; body: string } {
  const first = v.creator.trim().split(/\s+/)[0] || "there";
  const pay = OFFER[v.offer]?.(v.fee) ?? "We'll share the offer in the note.";
  return {
    subject: `${v.brand} would like to work with you`.slice(0, 200),
    body: `Hi ${first},\n\nI'm writing from ${v.brand}. We're looking for creators to film ${v.product}. ${pay} Would you like to take part?\n\n${v.brand}`,
  };
}

async function stageFallback(campaignInfluencerId: string): Promise<{ id: string } | { error: string }> {
  const [who] = await db.select({
    campaignId: CI.campaignId, name: I.name, handle: I.handle, brand: Brand.name, product: B.productInfo, compensation: B.compensation, campaign: C.name,
  }).from(CI).innerJoin(I, eq(I.id, CI.influencerId)).innerJoin(C, eq(C.id, CI.campaignId)).innerJoin(Brand, eq(Brand.id, C.brandId)).leftJoin(B, eq(B.campaignId, C.id)).where(eq(CI.id, campaignInfluencerId)).limit(1);
  if (!who) return { error: "That creator is not on a campaign." };
  const pay = who.compensation as { offer?: string; fee?: number | null } | null;
  const written = firstTouchFallback({
    brand: who.brand, creator: who.name || who.handle, product: (who.product as { name?: string } | null)?.name || who.campaign, offer: pay?.offer ?? "", fee: pay?.fee ?? null,
  });
  if (firstTouchHasForm(written.body)) return { error: "A first email cannot include the signup form." };
  const [draft] = await db.insert(D).values({
    campaignId: who.campaignId, campaignInfluencerId, intent: "first_touch", threadMode: "new",
    subject: written.subject, body: written.body, status: "pending_approval", uiGroup: "first_touch", objective: FIRST.slice(0, 400), priority: 1,
  }).returning({ id: D.id });
  if (draft) await record({ kind: "agent_drafted", key: draft.id, person: campaignInfluencerId, campaignId: who.campaignId, meta: { why: "first" } });
  return draft ? { id: draft.id } : { error: "The draft could not be saved." };
}

async function stageFirstTouch(campaignInfluencerId: string): Promise<{ id: string } | { error: string }> {
  const [pending] = await db.select({ id: D.id }).from(D).where(and(eq(D.campaignInfluencerId, campaignInfluencerId), eq(D.status, "pending_approval"))).limit(1);
  if (pending) return { id: pending.id };
  const saved = await stageInstructedDraft(campaignInfluencerId, FIRST, "first");
  if (!("error" in saved)) return saved;
  if (saved.error === "A draft is already waiting for approval.") {
    const [waiting] = await db.select({ id: D.id }).from(D).where(and(eq(D.campaignInfluencerId, campaignInfluencerId), eq(D.status, "pending_approval"))).limit(1);
    return waiting ? { id: waiting.id } : saved;
  }
  return stageFallback(campaignInfluencerId);
}

/** Write a first email for every assigned creator who has an address and has not been written to. Nothing is sent. */
export async function prepareFirstTouches(campaignId: string, limit = 50): Promise<{ drafted: number }> {
  const rows = (await db.execute<{ id: string }>(sql`
    select ci.id::text as id
    from campaign_influencers ci
    join campaigns camp on camp.id = ci.campaign_id
    join influencers i on i.id = ci.influencer_id
    where camp.id = ${campaignId}::uuid
      and coalesce(i.email, '') <> '' and i.email !~* '(@sample\\.kaviar\\.ai|\\.test)$'
      and ci.approval_status = 'approved' and ci.contact_status = 'not_contacted' and ci.applied_at is null
      and not exists (select 1 from outreach_drafts d where d.campaign_influencer_id = ci.id and d.status in ('pending_approval', 'queued'))
      and not exists (select 1 from email_threads t where t.campaign_influencer_id = ci.id)
      and not exists (select 1 from email_optouts o where o.email = lower(trim(i.email)))
    order by ci.created_at
    limit ${Math.max(1, Math.min(50, limit))}`)).rows;
  let drafted = 0;
  for (const row of rows) {
    const saved = await stageFirstTouch(row.id);
    if (!("error" in saved)) drafted += 1;
  }
  return { drafted };
}

export async function firstTouchesReady(campaignId: string): Promise<boolean> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(D).where(and(eq(D.campaignId, campaignId), eq(D.intent, "first_touch"), sql`${D.status} in ('pending_approval', 'queued')`));
  return (row?.n ?? 0) > 0;
}

export async function mailboxReady(brandId: string): Promise<boolean> {
  const [box] = await db.select({ id: P.emailConnectionId }).from(P).innerJoin(Conn, eq(Conn.id, P.emailConnectionId)).where(and(eq(P.brandId, brandId), eq(Conn.status, "connected"))).limit(1);
  return Boolean(box);
}

/** Launch is the yes for the first emails. Approve the ones still waiting, then send what the brand's pace allows. */
export async function startLaunchMail(brandId: string, campaignId: string, memberId: string): Promise<void> {
  const waiting = await db.select({ id: D.id }).from(D).where(and(eq(D.campaignId, campaignId), eq(D.intent, "first_touch"), eq(D.status, "pending_approval")));
  for (const draft of waiting) {
    const approved = await approveDraft(brandId, memberId, draft.id);
    if ("error" in approved) console.error("[launch mail]", draft.id, approved.error);
  }
  for (let i = 0; i < 8; i += 1) {
    const report = await drainMailQueue(campaignId);
    if (report.firstTouch.sent === 0) break;
  }
}

export async function reachableCreators(campaignId: string): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(CI).innerJoin(I, eq(I.id, CI.influencerId)).where(and(eq(CI.campaignId, campaignId), onCampaign, eq(CI.approvalStatus, "approved"), sql`coalesce(${I.email}, '') <> ''`));
  return row?.n ?? 0;
}
