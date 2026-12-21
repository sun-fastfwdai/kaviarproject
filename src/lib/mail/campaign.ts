import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { stripRe } from "./mime";
import { enqueueOutreach } from "./queue";

const T = schema.emailThreads;
const M = schema.emailMessages;
const CI = schema.campaignInfluencers;
const Camp = schema.kayCampaigns;
const I = schema.influencers;

export type WaitingReply = { id: string; name: string; handle: string; preview: string };
export type CampaignLetter = { id: string; direction: "inbound" | "outbound"; body: string; at: string };
export type OpenReply = { id: string; name: string; handle: string; subject: string; messages: CampaignLetter[] };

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
  return {
    id: who.id,
    name: who.name || who.handle,
    handle: who.handle.startsWith("@") ? who.handle : `@${who.handle}`,
    subject: last ? `Re: ${stripRe(last)}` : "",
    messages: messages.map((m) => ({
      id: m.id,
      direction: m.direction === "inbound" ? "inbound" : "outbound",
      body: m.body.slice(0, 20_000),
      at: when(m.at),
    })),
  };
}

/** Queue a reply on the mailbox that already writes this creator. It does not send in this request. */
export async function queueCampaignReply(brandId: string, memberId: string, campaignInfluencerId: string, subject: string, body: string): Promise<{ ok: true } | { error: string }> {
  const [row] = await db.select({ brandId: Camp.brandId }).from(CI).innerJoin(Camp, eq(Camp.id, CI.campaignId)).where(eq(CI.id, campaignInfluencerId)).limit(1);
  if (!row || row.brandId !== brandId) return { error: "That creator is not on this campaign." };
  const queued = await enqueueOutreach({ campaignInfluencerId, subject, body, intent: "reply", memberId });
  return "error" in queued ? queued : { ok: true };
}
