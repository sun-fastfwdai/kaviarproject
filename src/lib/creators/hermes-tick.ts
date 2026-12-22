import "server-only";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { env } from "../env";
import { campaignActor } from "./actor";

const T = schema.agentTicks;
const C = schema.kayCampaigns;

const TRIGGERS = new Set(["reply", "schedule", "delivered", "overdue", "form_submitted"]);

/** Remember a turn for the agent cron. A second queued row for the same campaign and trigger is the same event. */
export async function enqueueAgentTick(campaignId: string, trigger: string, note?: string): Promise<void> {
  if (!TRIGGERS.has(trigger)) return;
  const [waiting] = await db.select({ id: T.id }).from(T).where(and(eq(T.campaignId, campaignId), eq(T.trigger, trigger), inArray(T.status, ["queued", "running"]))).limit(1);
  if (waiting) return;
  await db.insert(T).values({ campaignId, trigger, note: note?.slice(0, 500) || null });
}

/**
 * One unattended turn, on the campaign actor's session.
 * No service URL means the row is skipped. The TypeScript draft loop is not called instead.
 */
export async function runAgentTick(campaignId: string, trigger: string, note?: string): Promise<{ ok: true; reply?: string; skipped?: string } | { error: string }> {
  const base = env.ascentServiceUrl();
  if (!base) return { ok: true, skipped: "ASCENT_SERVICE_URL is unset" };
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
      select m.direction from email_messages m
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
  `)).rows;
  for (const row of rows) await enqueueAgentTick(row.id, "reply");
  return rows.length;
}
