import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { recordMailEvent } from "../mail/events";

const R = schema.creatorReminders;

/** Not again while one is waiting, not within five days of the last, and never more than three times for the same thing. */
const free = (kind: string) => sql`
  not exists (select 1 from creator_reminders r where r.campaign_influencer_id = ci.id and r.kind = ${kind} and (r.status = 'scheduled' or r.fired_at > now() - interval '5 days'))
  and (select count(*) from creator_reminders r where r.campaign_influencer_id = ci.id and r.kind = ${kind} and r.status = 'fired') < 3
  and ci.approval_status <> 'dropped' and ci.contact_status not in ('declined', 'bounced')
  and not exists (select 1 from campaign_influencer_deals dl where dl.campaign_influencer_id = ci.id and dl.agreement_status in ('unsubscribed', 'declined'))`;
/** Nothing sent in yet, by either way in: a live post, or a video in their portal. */
const nothingYet = sql`
  not exists (select 1 from content_posts p where p.campaign_influencer_id = ci.id and p.status in ('posted', 'submitted'))
  and not exists (select 1 from creator_events e where e.campaign_influencer_id = ci.id and e.kind = 'ugc_submitted')
  and not exists (select 1 from campaign_briefs b join creator_sends s on s.brief_id = b.studio_brief_id join creators c on c.id = s.creator_id join influencers i on lower(trim(i.email)) = lower(c.email)
    where b.campaign_id = ci.campaign_id and i.id = ci.influencer_id and s.status in ('submitted', 'changes', 'approved'))`;

/**
 * The campaign tick. It cancels chase reminders and schedules the ones that are owed. Drafts are Kaya's tick, not this one.
 * It does not send, approve or pay.
 */
export async function runCampaignTick(opts: { campaignId?: string } = {}): Promise<{ cancelled: number; scheduled: number; drafted: number }> {
  const now = new Date();
  const cancelled = await db.update(R).set({ status: "cancelled", updatedAt: now }).where(and(eq(R.kind, "follow_up"), eq(R.status, "scheduled"))).returning({ id: R.id });
  // "It arrived" is only worth saying in the first days. Past that, the week-one check covers it.
  await db.execute(sql`update creator_reminders r set status = 'cancelled', updated_at = now()
    where r.kind = 'delivered' and r.status = 'scheduled'
      and exists (select 1 from shipments s where s.campaign_influencer_id = r.campaign_influencer_id and s.delivered_at < now() - interval '3 days')`);
  const one = opts.campaignId ? sql`and ci.campaign_id = ${opts.campaignId}::uuid` : sql``;
  const find = async (kind: string, note: string, from: ReturnType<typeof sql>) =>
    (await db.execute<{ id: string; campaign_id: string }>(sql`select distinct ci.id::text as id, ci.campaign_id::text as campaign_id ${from} and ${free(kind)} ${one}`)).rows
      .map((r) => ({ campaignId: r.campaign_id, campaignInfluencerId: r.id, kind, note, dueAt: now }));

  const rows = [
    ...await find("content_overdue", "The video is late: it was due 14 days after the product arrived. Ask when it will be ready", sql`
      from campaign_influencers ci
      where (exists (select 1 from content_posts p where p.campaign_influencer_id = ci.id and p.deadline < current_date and p.status not in ('posted', 'submitted'))
        or exists (select 1 from shipments s where s.campaign_influencer_id = ci.id and s.delivery_status = 'delivered' and s.delivered_at < now() - interval '14 days'))
        and ${nothingYet}`),
    // The brief gives them 14 days from the day it arrives, so at 7 this is a friendly check, not a chase.
    ...await find("post_pending", "The product arrived a week ago. Ask how filming is going. The video is not late: it is due 14 days after the product arrived", sql`
      from shipments s join campaign_influencers ci on ci.id = s.campaign_influencer_id
      where s.delivery_status = 'delivered' and s.delivered_at between now() - interval '14 days' and now() - interval '7 days' and ${nothingYet}`),
    // The brand approved their video, two days on there is still no link to the live post. Posting it is part of the deal.
    ...await find("post_link", "Their video was approved two days ago and we still have no link to the live post. Ask them to post it on their own account and paste the link in their portal", sql`
      from campaign_influencers ci
      join influencers i on i.id = ci.influencer_id
      join campaign_briefs b on b.campaign_id = ci.campaign_id
      join creator_sends s on s.brief_id = b.studio_brief_id
      join creators c on c.id = s.creator_id and lower(c.email) = lower(trim(i.email))
      where s.status = 'approved' and s.updated_at < now() - interval '2 days'
        and not exists (select 1 from content_posts p where p.campaign_influencer_id = ci.id and p.post_url is not null)`),
    // Signed up for a campaign that ships, but left the address out: nothing can be sent until they add it.
    ...await find("address", "Signed up two days ago and we still have no shipping address", sql`
      from campaign_influencer_deals d join campaign_influencers ci on ci.id = d.campaign_influencer_id join campaigns c on c.id = ci.campaign_id
      where d.form_completed_at < now() - interval '2 days' and c.playbook not in ('paid_direct', 'affiliate')
        and not exists (select 1 from shipments s where s.campaign_influencer_id = ci.id and (coalesce(s.address->>'line', '') <> '' or s.tracking_number is not null))`),
    // Signed up for one where nothing ships, and went quiet.
    ...await find("content_waiting", "Signed up a week ago and nothing has been sent in", sql`
      from campaign_influencer_deals d join campaign_influencers ci on ci.id = d.campaign_influencer_id join campaigns c on c.id = ci.campaign_id
      where d.form_completed_at < now() - interval '7 days' and c.playbook in ('paid_direct', 'affiliate') and ${nothingYet}`),
  ];
  if (rows.length) await db.insert(R).values(rows);
  await recordMailEvent({ step: "tick.done", ok: true, detail: String(rows.length) });
  return { cancelled: cancelled.length, scheduled: rows.length, drafted: 0 };
}
