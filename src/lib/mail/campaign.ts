import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { stripRe } from "./mime";
import { optedOut } from "./optout";
import { record } from "../creators/events";
import { creatorWrittenText } from "../creators/inbound-read";

const T = schema.emailThreads;
const M = schema.emailMessages;
const CI = schema.campaignInfluencers;
const Camp = schema.kayCampaigns;
const I = schema.influencers;
const D = schema.outreachDrafts;
const Deal = schema.campaignInfluencerDeals;

export type WaitingReply = { id: string; name: string; handle: string; preview: string };
export type CampaignLetter = { id: string; direction: "inbound" | "outbound"; body: string; at: string };
export type OpenReply = { id: string; name: string; handle: string; subject: string; messages: CampaignLetter[]; draft: { id: string; subject: string; body: string } | null };

/** What the screen shows of a letter: their own words, without the quoted history; ours without the stop line under a first email. */
const readable = (direction: string, body: string) => direction === "inbound"
  ? creatorWrittenText(body) || body
  : body.replace(/\n*Stop hearing from us: \S+(\n[^\n]*)?\s*$/, "").trim();

const when = (d: Date) => d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Creators on this campaign whose latest mail is from them, so someone still needs to answer. */
export async function campaignWaiting(brandId: string, campaignId: string): Promise<WaitingReply[]> {
  const rows = (await db.execute<{ id: string; name: string; handle: string; preview: string | null }>(sql`
    select ci.id::text as id,
      coalesce(nullif(i.name, ''), i.handle) as name,
      i.handle as handle,
      left(regexp_replace(latest.body_text, '\\s+', ' ', 'g'), 140) as preview
    from email_threads t
    join campaign_influencers ci on ci.id = t.campaign_influencer_id
    join campaigns camp on camp.id = ci.campaign_id
    join influencers i on i.id = ci.influencer_id
    join lateral (
      select m.body_text, m.received_at
      from email_messages m
      where m.thread_id = t.id and m.direction = 'inbound'
      order by m.received_at desc
      limit 1
    ) latest on true
    where ci.campaign_id = ${campaignId}::uuid
      and camp.brand_id = ${brandId}::uuid
      and not exists (
        select 1 from email_messages o
        where o.thread_id = t.id and o.direction = 'outbound' and o.received_at > latest.received_at
      )
    order by latest.received_at desc
  `)).rows;
  return rows.map((r) => ({
    id: r.id,
    name: r.name || r.handle,
    handle: r.handle.startsWith("@") ? r.handle : `@${r.handle}`,
    preview: (r.preview ?? "").replace(/\s+/g, " ").trim().slice(0, 140),
  }));
}

/** The conversation with one creator on this campaign, oldest first. */
export async function campaignThread(brandId: string, campaignId: string, personId: string): Promise<OpenReply | null> {
  const [who] = await db.select({ id: CI.id, name: I.name, handle: I.handle }).from(CI).innerJoin(Camp, eq(Camp.id, CI.campaignId)).innerJoin(I, eq(I.id, CI.influencerId)).where(and(eq(CI.id, personId), eq(CI.campaignId, campaignId), eq(Camp.brandId, brandId))).limit(1);
  if (!who) return null;
  const messages = await db.select({
    id: M.id, direction: M.direction, body: M.bodyText, subject: M.subject, at: M.receivedAt,
  }).from(M).innerJoin(T, eq(T.id, M.threadId)).where(and(eq(T.campaignInfluencerId, personId), sql`${M.direction} <> 'system'`)).orderBy(asc(M.receivedAt));
  if (!messages.length) return null;
  const last = [...messages].reverse().find((m) => m.subject)?.subject ?? "";
  const [draft] = await db.select({ id: D.id, subject: D.subject, body: D.body }).from(D).where(and(eq(D.campaignInfluencerId, personId), eq(D.status, "pending_approval"))).limit(1);
  return {
    id: who.id,
    name: who.name || who.handle,
    handle: who.handle.startsWith("@") ? who.handle : `@${who.handle}`,
    subject: last ? `Re: ${stripRe(last)}` : "",
    messages: messages.map((m) => ({
      id: m.id,
      direction: m.direction === "inbound" ? "inbound" : "outbound",
      body: readable(m.direction, m.body).slice(0, 20_000),
      at: when(m.at),
    })),
    draft: draft ?? null,
  };
}

/** Save a reply as a draft. Approval puts it on the reply queue. Nothing leaves in this request. */
export async function queueCampaignReply(brandId: string, memberId: string, campaignInfluencerId: string, subject: string, body: string): Promise<{ ok: true } | { error: string }> {
  const text = subject.trim().slice(0, 200), words = body.trim().slice(0, 20_000);
  if (!text || !words) return { error: "Add a subject and a message." };
  const [row] = await db.select({
    brandId: Camp.brandId, campaignId: CI.campaignId, email: I.email, agreement: Deal.agreementStatus,
  }).from(CI).innerJoin(Camp, eq(Camp.id, CI.campaignId)).innerJoin(I, eq(I.id, CI.influencerId)).leftJoin(Deal, eq(Deal.campaignInfluencerId, CI.id)).where(eq(CI.id, campaignInfluencerId)).limit(1);
  if (!row || row.brandId !== brandId) return { error: "That creator is not on this campaign." };
  if (!row.email) return { error: "This creator has no email address." };
  if (row.agreement === "unsubscribed" || row.agreement === "declined") return { error: "This creator is not taking mail." };
  const off = await optedOut(row.email);
  if (off) return { error: off === "bounced" ? "Mail to this address bounces." : "This creator asked us to stop." };
  const [waiting] = await db.select({ id: D.id }).from(D).where(and(eq(D.campaignInfluencerId, campaignInfluencerId), inArray(D.status, ["pending_approval", "queued"]))).limit(1);
  if (waiting) return { error: "A draft is already waiting for this creator." };
  const [thread] = await db.select({ id: T.id }).from(T).where(eq(T.campaignInfluencerId, campaignInfluencerId)).limit(1);
  const [sent] = thread
    ? await db.select({ id: M.id }).from(M).where(and(eq(M.threadId, thread.id), eq(M.direction, "outbound"))).limit(1)
    : [];
  if (!sent) return { error: "The first email has not gone out yet." };
  const [draft] = await db.insert(D).values({
    campaignId: row.campaignId, campaignInfluencerId, intent: "reply", threadMode: "reply",
    subject: text, body: words, status: "pending_approval", uiGroup: "general", priority: 1,
  }).returning({ id: D.id });
  if (draft) await record({ kind: "checked", key: `draft:${draft.id}`, person: campaignInfluencerId, campaignId: row.campaignId, meta: { drafted: true, by: memberId } });
  return { ok: true };
}
