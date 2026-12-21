import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { runDraftAgent } from "./agent";
import { recordMailEvent } from "../mail/events";

const R = schema.creatorReminders;

/**
 * The campaign tick. It cancels chase reminders, schedules content and post
 * checks, and asks Kay to stage review drafts. It does not send mail.
 */
export async function runCampaignTick(opts: { campaignId?: string; trigger?: string } = {}): Promise<{ cancelled: number; scheduled: number; drafted: number }> {
  const now = new Date();
  const cancelled = await db.update(R).set({ status: "cancelled", updatedAt: now }).where(and(eq(R.kind, "follow_up"), eq(R.status, "scheduled"))).returning({ id: R.id });

  const overdue = (await db.execute<{ id: string; campaign_id: string }>(sql`
    select ci.id::text as id, ci.campaign_id::text as campaign_id
    from content_posts p
    join campaign_influencers ci on ci.id = p.campaign_influencer_id
    where p.deadline is not null and p.deadline < current_date and p.status <> 'posted'
      and not exists (
        select 1 from creator_reminders r
        where r.campaign_influencer_id = ci.id and r.kind = 'content_overdue' and r.status = 'scheduled'
      )
  `)).rows;
  const quiet = (await db.execute<{ id: string; campaign_id: string }>(sql`
    select ci.id::text as id, ci.campaign_id::text as campaign_id
    from shipments s
    join campaign_influencers ci on ci.id = s.campaign_influencer_id
    where s.delivery_status = 'delivered'
      and s.delivered_at < now() - interval '7 days'
      and not exists (
        select 1 from content_posts p where p.campaign_influencer_id = ci.id and p.status = 'posted'
      )
      and not exists (
        select 1 from creator_reminders r
        where r.campaign_influencer_id = ci.id and r.kind = 'post_pending' and r.status in ('scheduled', 'fired')
      )
  `)).rows;

  const rows = [
    ...overdue.map((r) => ({ campaignId: r.campaign_id, campaignInfluencerId: r.id, kind: "content_overdue", note: "Content deadline has passed", dueAt: now })),
    ...quiet.map((r) => ({ campaignId: r.campaign_id, campaignInfluencerId: r.id, kind: "post_pending", note: "Delivered a week ago and no post yet", dueAt: now })),
  ];
  if (rows.length) await db.insert(R).values(rows);
  const { drafted } = await runDraftAgent({ campaignId: opts.campaignId, trigger: opts.trigger });
  await recordMailEvent({ step: "tick.done", ok: true, detail: String(drafted) });
  return { cancelled: cancelled.length, scheduled: rows.length, drafted };
}
