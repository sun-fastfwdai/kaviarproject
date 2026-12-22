import "server-only";
import { asc, desc, eq, ne, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { env } from "../env";
import { localInfraEnabled } from "../localInfra";
import { gmailCanRead } from "./gmail";
import { stalePushWarning } from "./inbound";

const C = schema.emailConnections;
const R = schema.mailRuns;
const E = schema.mailEvents;

export type Tone = "ok" | "warn" | "bad" | "off";

export type SystemCard = { key: string; label: string; value: string; tone: Tone; detail: string };

export type MailboxStatus = {
  id: string;
  email: string;
  status: string;
  canRead: boolean;
  brands: string[];
  lastSentAt: Date | null;
  lastPushAt: Date | null;
  watchExpiresAt: Date | null;
  lastError: string | null;
  stalePush: boolean;
};

export type FailedEvent = { id: string; at: Date; step: string; detail: string | null; mailboxId: string | null };

export type StuckCheck = { key: string; label: string; count: number };

export type MailStatus = {
  system: SystemCard[];
  pipeline: { key: string; label: string; value: number }[];
  deferred: { reason: string; n: number }[];
  mailboxes: MailboxStatus[];
  failures: FailedEvent[];
  stuck: StuckCheck[];
  conversations: { id: string; name: string; email: string | null; brand: string; mailbox: string | null; contact: string }[];
};

const when = (d: Date | null | undefined) => (d ? d.toISOString().replace("T", " ").slice(0, 16) : "never");

function asDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  return value instanceof Date ? value : new Date(value);
}

async function lastRun(kind: "mail" | "mail_watch") {
  const [row] = await db.select().from(R).where(eq(R.kind, kind)).orderBy(desc(R.startedAt)).limit(1);
  return row ?? null;
}

export async function mailStatus(): Promise<MailStatus> {
  const now = new Date();
  const topic = env.gmailPubSubTopic();
  const local = localInfraEnabled();
  const mailRun = await lastRun("mail");
  const watchRun = await lastRun("mail_watch");
  const [stuckMail] = await db.select().from(R).where(sql`${R.kind} = 'mail' and ${R.status} = 'running' and ${R.startedAt} < ${new Date(now.getTime() - 3 * 60_000)}`).orderBy(desc(R.startedAt)).limit(1);

  const cronTone = (run: typeof mailRun, windowMs: number): { tone: Tone; value: string; detail: string } => {
    if (stuckMail && run === mailRun) return { tone: "bad", value: "stuck", detail: `Started ${when(stuckMail.startedAt)}` };
    if (!run) return { tone: "bad", value: "never", detail: "No run recorded yet" };
    if (run.status === "running" && now.getTime() - run.startedAt.getTime() > 3 * 60_000) {
      return { tone: "bad", value: "stuck", detail: `Started ${when(run.startedAt)}` };
    }
    if (run.status === "error") return { tone: "bad", value: "error", detail: run.error ?? "Run failed" };
    if (run.status === "success" && run.finishedAt && now.getTime() - run.finishedAt.getTime() > windowMs) {
      return { tone: "bad", value: "late", detail: `Last success ${when(run.finishedAt)}` };
    }
    return { tone: "ok", value: run.status, detail: `Last ${when(run.finishedAt ?? run.startedAt)}` };
  };

  const mailCron = cronTone(mailRun, 15 * 60_000);
  const watchCron = topic ? cronTone(watchRun, 26 * 60 * 60_000) : { tone: "off" as Tone, value: "off", detail: "GMAIL_PUBSUB_TOPIC is empty" };

  const boxes = await db.select().from(C).where(ne(C.status, "revoked")).orderBy(asc(C.email));
  const pins = await db.select({ id: schema.brandOutreachMailboxes.emailConnectionId, name: schema.brands.name }).from(schema.brandOutreachMailboxes).innerJoin(schema.brands, eq(schema.brands.id, schema.brandOutreachMailboxes.brandId));
  const outbound = await db.execute<{ id: string; at: Date | string | null }>(sql`
    select email_connection_id::text as id, max(received_at) as at
    from email_messages where direction = 'outbound' and email_connection_id is not null
    group by email_connection_id
  `);
  const outboundAt = new Map(outbound.rows.map((r) => [r.id, asDate(r.at)]));

  const mailboxes: MailboxStatus[] = boxes.map((b) => {
    const lastOutboundAt = outboundAt.get(b.id) ?? b.lastSentAt;
    const stale = stalePushWarning({
      status: b.status, scope: b.scope, gmailWatchExpiresAt: b.gmailWatchExpiresAt, lastPushAt: b.lastPushAt, lastOutboundAt,
    }, now);
    return {
      id: b.id,
      email: b.email,
      status: b.status,
      canRead: gmailCanRead(b.scope),
      brands: pins.filter((p) => p.id === b.id).map((p) => p.name),
      lastSentAt: b.lastSentAt,
      lastPushAt: b.lastPushAt,
      watchExpiresAt: b.gmailWatchExpiresAt,
      lastError: b.lastTokenError || b.lastWatchError,
      stalePush: stale,
    };
  });

  const tokenBad = mailboxes.some((b) => b.status === "connected" && b.lastError && boxes.find((x) => x.id === b.id)?.lastTokenError);
  const watchBad = Boolean(topic) && !local && mailboxes.some((b) => b.status === "connected" && (!b.canRead || (b.watchExpiresAt && b.watchExpiresAt.getTime() <= now.getTime()) || Boolean(boxes.find((x) => x.id === b.id)?.lastWatchError)));
  const pushBad = mailboxes.some((b) => b.stalePush);
  const lastPush = mailboxes.map((b) => b.lastPushAt).filter((d): d is Date => Boolean(d)).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;

  const system: SystemCard[] = [
    { key: "cron", label: "Mail cron", value: mailCron.value, tone: mailCron.tone, detail: mailCron.detail },
    { key: "watch-cron", label: "Watch cron", value: local ? "local" : watchCron.value, tone: local ? "off" : watchCron.tone, detail: local ? "Local infra does not watch Gmail" : watchCron.detail },
    { key: "push", label: "Push", value: pushBad ? "stale" : lastPush ? "seen" : "none", tone: pushBad ? "warn" : "ok", detail: lastPush ? `Last push ${when(lastPush)}` : "No push recorded" },
    { key: "token", label: "Token", value: tokenBad ? "failed" : "ok", tone: tokenBad ? "bad" : "ok", detail: tokenBad ? "A mailbox refresh failed" : "No refresh failure stored" },
    { key: "watch", label: "Watch", value: local ? "local" : !topic ? "off" : watchBad ? "problem" : "on", tone: local || !topic ? "off" : watchBad ? "bad" : "ok", detail: local ? "Local mailbox" : !topic ? "Watch stays off until cutover" : watchBad ? "A mailbox cannot read or the watch expired" : "Watch is on" },
  ];

  // Reply drafting: a failed turn is retried on the next pass, three times in six hours, then it waits for a person.
  const [agent] = (await db.execute<{ last_status: string | null; last_at: Date | string | null; failed: number; queued: number; last_error: string | null }>(sql`
    select
      (select status from agent_ticks order by updated_at desc limit 1) as last_status,
      (select updated_at from agent_ticks order by updated_at desc limit 1) as last_at,
      (select count(*)::int from agent_ticks where status = 'failed' and updated_at > now() - interval '24 hours') as failed,
      (select count(*)::int from agent_ticks where status in ('queued', 'running')) as queued,
      (select detail from agent_ticks where status = 'failed' order by updated_at desc limit 1) as last_error
  `)).rows;
  const agentAt = asDate(agent?.last_at ?? null);
  system.push({
    key: "agent", label: "Reply drafts",
    value: agent?.failed ? `${agent.failed} failed` : agent?.queued ? `${agent.queued} queued` : agent?.last_status ?? "none",
    tone: agent?.failed ? (agent.failed >= 3 ? "bad" : "warn") : "ok",
    detail: agent?.failed ? (agent.last_error ?? "A turn failed") : agentAt ? `Last ${when(agentAt)}` : "No turn yet",
  });

  const counts = (await db.execute<Record<string, number>>(sql`
    select
      (select count(*)::int from outreach_drafts where status = 'pending_approval') as drafts,
      (select count(*)::int from outreach_send_jobs where status = 'queued') as send_queued,
      (select count(*)::int from outreach_send_jobs where status = 'queued' and kind = 'first_touch') as first_queued,
      (select count(*)::int from outreach_send_jobs where status = 'queued' and kind = 'reply') as reply_queued,
      (select count(*)::int from outreach_send_jobs where status = 'failed') as send_failed,
      (select count(*)::int from outreach_inbound_jobs where status = 'queued') as inbound_queued,
      (select count(*)::int from outreach_inbound_jobs where status = 'failed') as inbound_failed,
      (select count(*)::int from outreach_drafts where status = 'pending_approval' and intent = 'reply') as reply_drafts,
      (select count(*)::int from email_threads t
        join lateral (
          select m.direction from email_messages m where m.thread_id = t.id order by m.received_at desc limit 1
        ) last_msg on true
        where last_msg.direction = 'inbound') as replies_waiting
  `)).rows[0] ?? {};

  const deferred = (await db.execute<{ reason: string; n: number }>(sql`
    select coalesce(defer_reason, 'queued') as reason, count(*)::int as n
    from outreach_send_jobs where status = 'queued' and defer_reason is not null
    group by 1 order by n desc
  `)).rows;

  const failures = (await db.select({
    id: E.id, at: E.at, step: E.step, detail: E.detail, mailboxId: E.mailboxId,
  }).from(E).where(eq(E.ok, false)).orderBy(desc(E.at)).limit(30));

  const stuckRows = (await db.execute<Record<string, number>>(sql`
    select
      (select count(*)::int from outreach_drafts d
        where d.status = 'queued'
          and not exists (select 1 from outreach_send_jobs j where j.draft_id = d.id)) as orphan_drafts,
      (select count(*)::int from email_threads t
        join campaign_influencers ci on ci.id = t.campaign_influencer_id
        join campaigns camp on camp.id = ci.campaign_id
        join influencers i on i.id = ci.influencer_id
        join creator_outreach_mailboxes p on p.brand_id = camp.brand_id and lower(p.creator_email) = lower(i.email)
        where t.email_connection_id is not null and p.email_connection_id <> t.email_connection_id) as pin_mismatch,
      (select count(*)::int from email_connections
        where status = 'connected' and (scope is null or (scope not like '%gmail.readonly%' and scope not like '%gmail.modify%' and scope not like '%mail.google.com%'))) as send_only,
      (select count(*)::int from email_connections
        where status = 'connected' and gmail_watch_expires_at is not null and gmail_watch_expires_at <= now()) as watch_expired
  `)).rows[0] ?? {};

  const conversations = (await db.execute<{ id: string; name: string; email: string | null; brand: string; mailbox: string | null; contact: string }>(sql`
    select ci.id::text as id,
      coalesce(nullif(i.name, ''), i.handle) as name,
      i.email as email,
      b.name as brand,
      e.email as mailbox,
      ci.contact_status as contact
    from email_threads t
    join campaign_influencers ci on ci.id = t.campaign_influencer_id
    join campaigns camp on camp.id = ci.campaign_id
    join brands b on b.id = camp.brand_id
    join influencers i on i.id = ci.influencer_id
    left join email_connections e on e.id = t.email_connection_id
    order by t.last_message_at desc nulls last
    limit 40
  `)).rows;

  return {
    system,
    pipeline: [
      { key: "drafts", label: "Drafts waiting", value: counts.drafts ?? 0 },
      { key: "send_queued", label: "Send queued", value: counts.send_queued ?? 0 },
      { key: "first_queued", label: "First emails queued", value: counts.first_queued ?? 0 },
      { key: "reply_queued", label: "Replies queued", value: counts.reply_queued ?? 0 },
      { key: "send_failed", label: "Send failed", value: counts.send_failed ?? 0 },
      { key: "inbound_queued", label: "Inbound queued", value: counts.inbound_queued ?? 0 },
      { key: "inbound_failed", label: "Inbound failed", value: counts.inbound_failed ?? 0 },
      { key: "replies", label: "Replies waiting", value: counts.replies_waiting ?? 0 },
      { key: "reply_drafts", label: "Reply drafts waiting", value: counts.reply_drafts ?? 0 },
    ],
    deferred,
    mailboxes,
    failures,
    stuck: [
      { key: "orphan", label: "Queued draft with no send job", count: stuckRows.orphan_drafts ?? 0 },
      { key: "pin", label: "Thread mailbox differs from the creator pin", count: stuckRows.pin_mismatch ?? 0 },
      { key: "send_only", label: "Connected mailbox that cannot read", count: stuckRows.send_only ?? 0 },
      { key: "watch", label: "Watch expired", count: topic ? (stuckRows.watch_expired ?? 0) : 0 },
    ],
    conversations,
  };
}

export type TimelineItem = { at: Date; step: string; detail: string; mailbox: string | null };

export async function mailTimeline(campaignInfluencerId: string): Promise<{
  id: string; name: string; email: string | null; brand: string; mailbox: string | null; pin: string | null; items: TimelineItem[];
} | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(campaignInfluencerId)) return null;
  const [who] = (await db.execute<{ id: string; name: string; email: string | null; brand: string; brand_id: string; mailbox: string | null }>(sql`
    select ci.id::text as id,
      coalesce(nullif(i.name, ''), i.handle) as name,
      i.email as email,
      b.name as brand,
      b.id::text as brand_id,
      e.email as mailbox
    from campaign_influencers ci
    join campaigns camp on camp.id = ci.campaign_id
    join brands b on b.id = camp.brand_id
    join influencers i on i.id = ci.influencer_id
    left join email_threads t on t.campaign_influencer_id = ci.id
    left join email_connections e on e.id = t.email_connection_id
    where ci.id = ${campaignInfluencerId}::uuid
    limit 1
  `)).rows;
  if (!who) return null;
  const [pin] = who.email
    ? (await db.execute<{ email: string }>(sql`
        select e.email from creator_outreach_mailboxes p
        join email_connections e on e.id = p.email_connection_id
        where p.brand_id = ${who.brand_id}::uuid and lower(p.creator_email) = ${who.email.toLowerCase()}
        limit 1
      `)).rows
    : [];

  const items: TimelineItem[] = [];
  const drafts = await db.select().from(schema.outreachDrafts).where(eq(schema.outreachDrafts.campaignInfluencerId, campaignInfluencerId));
  for (const d of drafts) {
    items.push({ at: d.createdAt, step: "draft", detail: `${d.intent} · ${d.status}`, mailbox: null });
    if (d.approvedAt) items.push({ at: d.approvedAt, step: "approve", detail: d.intent, mailbox: null });
  }
  const draftIds = drafts.map((d) => d.id);
  const jobs = draftIds.length ? await db.select().from(schema.outreachSendJobs).where(sql`${schema.outreachSendJobs.draftId} in (${sql.join(draftIds.map((id) => sql`${id}::uuid`), sql`, `)})`) : [];
  for (const j of jobs) {
    items.push({ at: j.updatedAt, step: j.status === "queued" && j.deferReason ? "defer" : `send.${j.status}`, detail: j.deferReason ?? j.lastError ?? j.kind, mailbox: null });
  }
  const messages = (await db.execute<{ at: Date; direction: string; from_addr: string | null; mailbox: string | null }>(sql`
    select m.received_at as at, m.direction, m.from_addr, e.email as mailbox
    from email_messages m
    join email_threads t on t.id = m.thread_id
    left join email_connections e on e.id = coalesce(m.email_connection_id, t.email_connection_id)
    where t.campaign_influencer_id = ${campaignInfluencerId}::uuid
    order by m.received_at
  `)).rows;
  for (const m of messages) {
    items.push({ at: asDate(m.at) ?? new Date(), step: m.direction === "inbound" ? "inbound" : "send", detail: m.from_addr ?? "", mailbox: m.mailbox });
  }
  const events = await db.select().from(E).where(eq(E.campaignInfluencerId, campaignInfluencerId)).orderBy(E.at);
  for (const ev of events) {
    items.push({ at: ev.at, step: ev.step, detail: ev.detail ?? "", mailbox: null });
  }
  items.sort((a, b) => a.at.getTime() - b.at.getTime());
  return { id: who.id, name: who.name, email: who.email, brand: who.brand, mailbox: who.mailbox, pin: pin?.email ?? null, items };
}
