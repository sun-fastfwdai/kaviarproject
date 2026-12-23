import "server-only";
import { and, asc, eq, inArray, lt, ne, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { env } from "../env";
import { campaignActor } from "./actor";
import { readInboundReply } from "./inbound-read";

const T = schema.agentTicks;
const C = schema.kayCampaigns;

const TRIGGERS = new Set(["reply", "schedule", "delivered", "overdue", "form_submitted"]);
const STUCK_MS = 10 * 60_000;
/** Failed turns for one campaign in six hours before the retry stops and a person is shown the error. */
export const MAX_FAILED = 3;

/** Remember a turn for the agent cron. A second queued row for the same campaign and trigger is the same event. */
export async function enqueueAgentTick(campaignId: string, trigger: string, note?: string): Promise<void> {
  if (!TRIGGERS.has(trigger)) return;
  const [waiting] = await db.select({ id: T.id }).from(T).where(and(eq(T.campaignId, campaignId), eq(T.trigger, trigger), inArray(T.status, ["queued", "running"]))).limit(1);
  if (waiting) return;
  await db.insert(T).values({ campaignId, trigger, note: note?.slice(0, 500) || null });
}

/** Replies and due reminders, written in this app. Each draft still waits for a person. A reply still without a draft is a failure, so it is retried. */
async function draftHere(campaignId: string, trigger: string): Promise<{ ok: true; reply: string } | { error: string }> {
  const { runDraftAgent } = await import("./agent");
  try {
    const run = await runDraftAgent({ campaignId, trigger, firstTouches: false });
    const left = await repliesWaiting(campaignId);
    if (left) return { error: `${left} ${left === 1 ? "reply has" : "replies have"} no draft: ${run.reply}`.slice(0, 300) };
    return { ok: true, reply: run.reply };
  } catch (e) {
    return { error: e instanceof Error ? e.message.slice(0, 200) : "The reply draft failed" };
  }
}

/** Someone wrote last, nothing is waiting for them, and they did not say no. A no is not answered, so it is not waiting. */
async function repliesWaiting(campaignId: string): Promise<number> {
  const rows = (await db.execute<{ body: string }>(sql`
    select coalesce(left(last_msg.body_text, 1500), '') as body from campaign_influencers ci
    join email_threads t on t.campaign_influencer_id = ci.id
    join influencers i on i.id = ci.influencer_id
    join lateral (select m.direction, m.body_text, m.received_at from email_messages m where m.thread_id = t.id and m.direction in ('inbound', 'outbound') order by m.received_at desc limit 1) last_msg on true
    where ci.campaign_id = ${campaignId}::uuid and last_msg.direction = 'inbound'
      and coalesce(i.email, '') <> '' and i.email !~* '(@sample\\.kaviar\\.ai|\\.test)$'
      and ci.approval_status <> 'dropped' and ci.contact_status not in ('declined', 'bounced')
      and not exists (select 1 from email_optouts o where o.email = lower(trim(i.email)))
      and not exists (select 1 from outreach_drafts d where d.campaign_influencer_id = ci.id and d.created_at > last_msg.received_at)
      and not exists (select 1 from campaign_influencer_deals dl where dl.campaign_influencer_id = ci.id and dl.agreement_status in ('unsubscribed', 'declined'))
      and not exists (select 1 from outreach_drafts d where d.campaign_influencer_id = ci.id and d.status in ('pending_approval', 'queued'))`)).rows;
  return rows.filter((r) => readInboundReply(r.body) !== "declined").length;
}

/**
 * One unattended turn, on the campaign actor's session.
 * With the agent service set, it takes the turn first. Any reply it left without a draft, or every reply when the service is unset
 * or fails, is written here, so a creator who wrote back always has a draft waiting.
 */
export async function runAgentTick(campaignId: string, trigger: string, note?: string): Promise<{ ok: true; reply?: string; skipped?: string } | { error: string }> {
  const base = env.ascentServiceUrl();
  if (!base) return draftHere(campaignId, trigger);
  const remote = await runRemoteTick(base, campaignId, trigger, note);
  // Nothing left without a draft: the service's own answer stands, its failure included, so a broken service still shows.
  if (!(await repliesWaiting(campaignId))) return remote;
  const here = await draftHere(campaignId, trigger);
  if ("error" in here) return "error" in remote ? { error: `${remote.error} · ${here.error}` } : here;
  return { ok: true, reply: "error" in remote ? `Agent service failed (${remote.error}). Drafted here: ${here.reply}` : here.reply };
}

async function runRemoteTick(base: string, campaignId: string, trigger: string, note?: string): Promise<{ ok: true; reply?: string; skipped?: string } | { error: string }> {
  const actor = await campaignActor(campaignId);
  if (!actor) return { error: "This campaign has no owner." };
  try {
    const res = await fetch(`${base}/v1/creator-campaign/tick`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-user-id": actor },
      body: JSON.stringify({ campaignId, trigger, ...(note ? { note } : {}) }),
      redirect: "manual",
      signal: AbortSignal.timeout(180_000),
    });
    const type = res.headers.get("content-type") ?? "";
    if (!type.toLowerCase().includes("application/json")) return { error: `Agent tick failed (${res.status})` };
    const body = await res.json().catch(() => null) as { reply?: string; skipped?: string; error?: string } | null;
    if (!body) return { error: `Agent tick failed (${res.status})` };
    if (body.skipped) return { ok: true, skipped: String(body.skipped), reply: body.reply };
    if (!res.ok) return { error: body.error || `Agent tick failed (${res.status})` };
    return { ok: true, reply: body.reply };
  } catch (e) {
    return { error: e instanceof Error ? e.message.slice(0, 200) : "Agent tick failed" };
  }
}

/** A few queued turns. Each one is a model call, so this stays small. */
export async function drainAgentTicks(limit = 2): Promise<{ ran: number; skipped: number; failed: number }> {
  // A turn cut off mid-run (the cron timed out, the server restarted) would hold its campaign forever: it is failed, and the next pass tries again.
  await db.update(T).set({ status: "failed", detail: "Timed out", updatedAt: new Date() }).where(and(eq(T.status, "running"), lt(T.updatedAt, new Date(Date.now() - STUCK_MS))));
  const due = await db.select().from(T).where(eq(T.status, "queued")).orderBy(asc(T.createdAt)).limit(limit);
  let ran = 0, skipped = 0, failed = 0;
  for (const row of due) {
    const claimed = await db.update(T).set({ status: "running", updatedAt: new Date() }).where(and(eq(T.id, row.id), eq(T.status, "queued"))).returning({ id: T.id });
    if (!claimed.length) continue;
    const result = await runAgentTick(row.campaignId, row.trigger, row.note ?? undefined);
    if ("error" in result) {
      failed += 1;
      await db.update(T).set({ status: "failed", detail: result.error, updatedAt: new Date() }).where(eq(T.id, row.id));
    } else if (result.skipped) {
      skipped += 1;
      await db.update(T).set({ status: "skipped", detail: result.skipped, updatedAt: new Date() }).where(eq(T.id, row.id));
    } else {
      ran += 1;
      await db.update(T).set({ status: "done", detail: result.reply?.slice(0, 500) ?? null, updatedAt: new Date() }).where(eq(T.id, row.id));
    }
  }
  return { ran, skipped, failed };
}

/** The daily pass: one schedule tick per campaign the agent is allowed to work. */
export async function enqueueScheduleTicks(): Promise<number> {
  const rows = await db.select({ id: C.id }).from(C).where(and(eq(C.agentOn, true), eq(C.status, "active"), ne(C.stage, "complete")));
  for (const row of rows) await enqueueAgentTick(row.id, "schedule");
  return rows.length;
}

/**
 * A reply can land after the first tick already finished without a draft.
 * Queue another reply turn for every campaign where someone wrote last and
 * no draft is waiting.
 */
export async function enqueueWaitingReplyTicks(): Promise<number> {
  const rows = (await db.execute<{ id: string }>(sql`
    select distinct c.id
    from campaigns c
    join campaign_influencers ci on ci.campaign_id = c.id
    join email_threads t on t.campaign_influencer_id = ci.id
    join lateral (
      select m.direction, m.received_at from email_messages m
      where m.thread_id = t.id
      order by m.received_at desc
      limit 1
    ) last_msg on true
    where c.agent_on = true
      and c.status = 'active'
      and c.stage <> 'complete'
      and last_msg.direction = 'inbound'
      and not exists (
        select 1 from outreach_drafts d
        where d.campaign_influencer_id = ci.id
          and d.status in ('pending_approval', 'queued')
      )
      -- A draft someone threw away after this reply is their answer: no new turn until the creator writes again.
      and not exists (select 1 from outreach_drafts d where d.campaign_influencer_id = ci.id and d.created_at > last_msg.received_at)
      and (select count(*) from agent_ticks f where f.campaign_id = c.id and f.status = 'failed' and f.updated_at > now() - interval '6 hours') < ${MAX_FAILED}
  `)).rows;
  for (const row of rows) await enqueueAgentTick(row.id, "reply");
  return rows.length;
}
