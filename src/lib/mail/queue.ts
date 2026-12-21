import "server-only";
import { and, asc, eq, gte, inArray, lt, lte, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { MAILBOX_DAILY_CAP } from "./data";
import { brandDay } from "./day";
import { isGmailRateLimit, newMessageId, stripRe } from "./mime";
import { gmailPort } from "./port";
import { gmailAccess } from "./tokens";
import { firstTouchHasForm, replyFormUrl } from "../creators/form";
import { recordMailEvent } from "./events";
import { assertSendableCreatorEmail } from "./testRecipients";

const CREATOR_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const GMAIL_RATE_WAIT_MS = 70_000;
const STALE_SENDING_MS = 2 * 60_000;

const D = schema.outreachDrafts;
const J = schema.outreachSendJobs;
const T = schema.emailThreads;
const M = schema.emailMessages;
const A = schema.creatorOutreachMailboxes;
const C = schema.emailConnections;
const P = schema.brandOutreachMailboxes;
const CI = schema.campaignInfluencers;
const Camp = schema.kayCampaigns;
const B = schema.brands;
const I = schema.influencers;
const Deal = schema.campaignInfluencerDeals;

type Kind = "first_touch" | "reply";
type DeferReason = "brand_quota" | "mailbox_quota" | "mailbox_cooldown" | "creator_cooldown" | "gmail_rate_limit";

export interface MailQueueReport {
  sent: number;
  failed: number;
  skipped: number;
  cancelled: number;
  deferred: number;
}

const empty = (): MailQueueReport => ({ sent: 0, failed: 0, skipped: 0, cancelled: 0, deferred: 0 });

async function firstTouchesSince(since: Date, connectionId?: string, brandId?: string): Promise<number> {
  const sent = [eq(M.direction, "outbound"), eq(M.intent, "first_touch"), gte(M.receivedAt, since), ...(connectionId ? [eq(M.emailConnectionId, connectionId)] : [])];
  const [row] = brandId
    ? await db.select({ n: sql<number>`count(*)::int` }).from(M).innerJoin(T, eq(T.id, M.threadId)).innerJoin(CI, eq(CI.id, T.campaignInfluencerId)).innerJoin(Camp, eq(Camp.id, CI.campaignId)).where(and(...sent, eq(Camp.brandId, brandId)))
    : await db.select({ n: sql<number>`count(*)::int` }).from(M).where(and(...sent));
  return row?.n ?? 0;
}

/** Put a creator email on the queue. The worker sends it when the brand's pace and caps allow. */
export async function enqueueOutreach(v: {
  campaignInfluencerId: string;
  subject: string;
  body: string;
  intent?: Kind;
  memberId?: string | null;
}): Promise<{ jobId: string } | { error: string }> {
  const intent: Kind = v.intent === "reply" ? "reply" : "first_touch";
  const subject = v.subject.trim().slice(0, 200);
  const body = v.body.trim().slice(0, 20000);
  if (!subject || !body) return { error: "Add a subject and a message." };
  if (intent === "first_touch" && firstTouchHasForm(body)) return { error: "The first email cannot include the signup form." };
  const [row] = await db.select({
    ciId: CI.id, campaignId: CI.campaignId, brandId: Camp.brandId, email: I.email, agreement: Deal.agreementStatus,
  }).from(CI).innerJoin(Camp, eq(Camp.id, CI.campaignId)).innerJoin(I, eq(I.id, CI.influencerId)).leftJoin(Deal, eq(Deal.campaignInfluencerId, CI.id)).where(eq(CI.id, v.campaignInfluencerId)).limit(1);
  if (!row) return { error: "That creator is not on a campaign." };
  if (!row.email) return { error: "This creator has no email address." };
  if (row.agreement === "unsubscribed" || row.agreement === "declined") return { error: "This creator is not taking mail." };
  const [box] = await db.select({ id: P.emailConnectionId }).from(P).innerJoin(C, eq(C.id, P.emailConnectionId)).where(and(eq(P.brandId, row.brandId), eq(C.status, "connected"))).limit(1);
  if (!box) return { error: "Assign a Gmail address to this brand before sending." };
  const now = new Date();
  const [draft] = await db.insert(D).values({
    campaignId: row.campaignId, campaignInfluencerId: row.ciId, intent, threadMode: intent === "first_touch" ? "new" : "reply",
    subject, body, status: "queued", approvedBy: v.memberId ?? null, approvedAt: now,
  }).returning({ id: D.id });
  const [job] = await db.insert(J).values({ draftId: draft.id, campaignId: row.campaignId, brandId: row.brandId, kind: intent, availableAt: now }).returning({ id: J.id });
  return { jobId: job.id };
}

async function defer(id: string, at: Date, reason: DeferReason) {
  await db.update(J).set({ status: "queued", availableAt: at, deferReason: reason, lastError: null, updatedAt: new Date() }).where(and(eq(J.id, id), inArray(J.status, ["queued", "sending"])));
  await recordMailEvent({ step: "send.defer", ok: true, jobId: id, detail: reason });
}

async function cancel(id: string, reason: string) {
  await db.update(J).set({ status: "cancelled", lastError: reason, updatedAt: new Date() }).where(and(eq(J.id, id), eq(J.status, "queued")));
  await recordMailEvent({ step: "send.cancelled", ok: false, jobId: id, detail: reason });
}

type Box = { id: string; email: string; lastSentAt: Date | null; sentToday: number };

async function boxesFor(brandId: string, since: Date): Promise<Box[]> {
  const rows = await db.select({ id: C.id, email: C.email, lastSentAt: C.lastSentAt }).from(P).innerJoin(C, eq(C.id, P.emailConnectionId)).where(and(eq(P.brandId, brandId), eq(C.status, "connected"))).orderBy(asc(C.createdAt));
  const out: Box[] = [];
  for (const row of rows) out.push({ ...row, sentToday: await firstTouchesSince(since, row.id) });
  return out;
}

function pickBox(boxes: Box[]): Box | null {
  const room = boxes.filter((b) => b.sentToday < MAILBOX_DAILY_CAP);
  const list = room.length ? room : boxes;
  if (!list.length) return null;
  return list.reduce((best, b) => {
    const at = b.lastSentAt?.getTime() ?? 0;
    const bestAt = best.lastSentAt?.getTime() ?? 0;
    if (at !== bestAt) return at < bestAt ? b : best;
    return b.sentToday < best.sentToday ? b : best;
  });
}

async function recentCold(connectionId: string, since: Date): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(M).where(and(eq(M.emailConnectionId, connectionId), eq(M.direction, "outbound"), eq(M.intent, "first_touch"), gte(M.receivedAt, since)));
  return row?.n ?? 0;
}

async function sendJob(jobId: string, kind: Kind): Promise<"sent" | "failed" | "rate"> {
  const [job] = await db.select().from(J).where(eq(J.id, jobId)).limit(1);
  const [draft] = job ? await db.select().from(D).where(eq(D.id, job.draftId)).limit(1) : [];
  if (!job || !draft) throw new Error("Draft no longer exists");
  const [person] = await db.select({
    email: I.email, influencerId: I.id, brandName: B.name,
  }).from(CI).innerJoin(I, eq(I.id, CI.influencerId)).innerJoin(Camp, eq(Camp.id, CI.campaignId)).innerJoin(B, eq(B.id, Camp.brandId)).where(eq(CI.id, draft.campaignInfluencerId)).limit(1);
  if (!person?.email) throw new Error("Creator has no email address");
  const to = person.email.trim().toLowerCase();
  assertSendableCreatorEmail(to);
  const [thread] = await db.select().from(T).where(eq(T.campaignInfluencerId, draft.campaignInfluencerId)).limit(1);
  const [assigned] = await db.select().from(A).where(and(eq(A.brandId, job.brandId), eq(A.creatorEmail, to))).limit(1);
  const day = brandDay(new Date(), (await db.select({ timezone: B.timezone }).from(B).where(eq(B.id, job.brandId)).limit(1))[0]?.timezone);
  const boxes = await boxesFor(job.brandId, day.start);
  const stuck = assigned ? boxes.find((b) => b.id === assigned.emailConnectionId) ?? null : null;
  if (assigned && !stuck) throw new Error("The mailbox that already wrote this creator can no longer send");
  const box = stuck ?? pickBox(boxes);
  if (!box) throw new Error("No Gmail address is assigned to this brand");
  const prior = thread ? await db.select({ rfc: M.rfcMessageId, subject: M.subject }).from(M).where(eq(M.threadId, thread.id)).orderBy(asc(M.receivedAt)) : [];
  const join = draft.threadMode !== "new" && Boolean(thread?.gmailThreadId);
  const canonical = prior.find((m) => m.subject)?.subject ?? null;
  const subject = join ? `Re: ${stripRe(canonical || draft.subject)}` : draft.subject;
  if (kind === "first_touch" && firstTouchHasForm(draft.body)) throw new Error("The first email cannot include the signup form.");
  const formUrl = kind === "reply" ? await replyFormUrl(draft.campaignInfluencerId) : null;
  const text = formUrl && !firstTouchHasForm(draft.body) ? `${draft.body.trim()}\n\n${formUrl}` : draft.body;
  const refs = prior.map((m) => m.rfc).filter((id): id is string => Boolean(id));
  const rfc = newMessageId();
  const live = await gmailAccess(box.id);
  const sent = await gmailPort().send({
    accessToken: live.token, from: live.email, fromName: person.brandName, to, subject, text, messageId: rfc,
    threadId: join ? thread?.gmailThreadId : null, inReplyTo: join ? refs.at(-1) ?? null : null, references: join ? refs : undefined,
  });
  const now = new Date();
  const [savedThread] = thread
    ? await db.update(T).set({ gmailThreadId: sent.threadId, emailConnectionId: box.id, lastMessageAt: now }).where(eq(T.id, thread.id)).returning({ id: T.id })
    : await db.insert(T).values({ campaignInfluencerId: draft.campaignInfluencerId, gmailThreadId: sent.threadId, emailConnectionId: box.id, lastMessageAt: now }).returning({ id: T.id });
  await db.insert(M).values({
    threadId: savedThread.id, direction: "outbound", intent: kind, gmailMessageId: sent.id, rfcMessageId: rfc,
    fromAddr: live.email, toAddr: to, subject, bodyText: text, emailConnectionId: box.id, receivedAt: now,
  });
  await db.update(CI).set({
    contactStatus: sql`case when ${CI.contactStatus} in ('not_contacted', 'contacted') then 'contacted' else ${CI.contactStatus} end`,
    lastContactedAt: now, updatedAt: now,
  }).where(eq(CI.id, draft.campaignInfluencerId));
  if (assigned) await db.update(A).set({ lastSentAt: now, emailConnectionId: box.id }).where(eq(A.id, assigned.id));
  else await db.insert(A).values({ brandId: job.brandId, creatorEmail: to, influencerId: person.influencerId, emailConnectionId: box.id, lastSentAt: now });
  if (kind === "first_touch") await db.update(C).set({ lastSentAt: now, updatedAt: now }).where(eq(C.id, box.id));
  await db.update(D).set({ status: "sent", sentAt: now, gmailMessageId: sent.id, updatedAt: now }).where(eq(D.id, draft.id));
  await recordMailEvent({ step: "send.ok", ok: true, mailboxId: box.id, brandId: job.brandId, campaignInfluencerId: draft.campaignInfluencerId, jobId: job.id, detail: kind });
  await recordMailEvent({ step: "mailbox.pin", ok: true, mailboxId: box.id, brandId: job.brandId, campaignInfluencerId: draft.campaignInfluencerId, detail: live.email });
  return "sent";
}

async function drainKind(kind: Kind): Promise<MailQueueReport> {
  const now = new Date();
  const report = empty();
  await db.update(J).set({ status: "queued", updatedAt: now }).where(and(eq(J.kind, kind), eq(J.status, "sending"), lt(J.updatedAt, new Date(now.getTime() - STALE_SENDING_MS))));
  const jobs = await db.select().from(J).where(and(eq(J.kind, kind), eq(J.status, "queued"), lte(J.availableAt, now))).orderBy(asc(J.availableAt)).limit(kind === "reply" ? 50 : 20);
  const brandsOut = new Set<string>();

  for (let i = 0; i < jobs.length; i += 1) {
    const job = jobs[i];
    const [draft] = await db.select({ id: D.id, ci: D.campaignInfluencerId }).from(D).where(eq(D.id, job.draftId)).limit(1);
    const [ci] = draft ? await db.select({ email: I.email, agreement: Deal.agreementStatus }).from(CI).innerJoin(I, eq(I.id, CI.influencerId)).leftJoin(Deal, eq(Deal.campaignInfluencerId, CI.id)).where(eq(CI.id, draft.ci)).limit(1) : [];
    if (!draft || !ci) { await cancel(job.id, draft ? "Creator is no longer on this campaign" : "Draft no longer exists"); report.cancelled += 1; continue; }
    if (ci.agreement === "unsubscribed" || ci.agreement === "declined") { await cancel(job.id, "Creator has unsubscribed"); report.cancelled += 1; continue; }
    if (!ci.email) { await cancel(job.id, "Creator has no email address"); report.cancelled += 1; continue; }

    if (kind === "first_touch") {
      const [already] = await db.select({ id: M.id }).from(M).innerJoin(T, eq(T.id, M.threadId)).where(and(eq(T.campaignInfluencerId, draft.ci), eq(M.direction, "outbound"))).limit(1);
      if (already) { await cancel(job.id, "Creator already received a first touch"); report.cancelled += 1; continue; }
      const to = ci.email.trim().toLowerCase();
      const [assignment] = await db.select({ lastSentAt: A.lastSentAt }).from(A).where(and(eq(A.brandId, job.brandId), eq(A.creatorEmail, to))).limit(1);
      if (assignment?.lastSentAt && now.getTime() - assignment.lastSentAt.getTime() < CREATOR_COOLDOWN_MS) {
        await defer(job.id, new Date(assignment.lastSentAt.getTime() + CREATOR_COOLDOWN_MS), "creator_cooldown");
        report.deferred += 1;
        continue;
      }
      if (brandsOut.has(job.brandId)) { report.skipped += 1; continue; }
      const [brand] = await db.select({ timezone: B.timezone, daily: B.dailySendLimit, every: B.sendEveryMinutes, burst: B.sendsPerBurst }).from(B).where(eq(B.id, job.brandId)).limit(1);
      const day = brandDay(now, brand?.timezone);
      const sentToday = await firstTouchesSince(day.start, undefined, job.brandId);
      const [inflight] = await db.select({ n: sql<number>`count(*)::int` }).from(J).where(and(eq(J.brandId, job.brandId), eq(J.kind, "first_touch"), eq(J.status, "sending")));
      if (sentToday + (inflight?.n ?? 0) >= (brand?.daily ?? 30)) {
        brandsOut.add(job.brandId);
        await defer(job.id, day.end, "brand_quota");
        report.deferred += 1;
        continue;
      }
      const boxes = await boxesFor(job.brandId, day.start);
      const [pinned] = await db.select({ id: A.emailConnectionId }).from(A).where(and(eq(A.brandId, job.brandId), eq(A.creatorEmail, to))).limit(1);
      const box = pinned ? boxes.find((b) => b.id === pinned.id) ?? null : pickBox(boxes);
      if (box && box.sentToday >= MAILBOX_DAILY_CAP) { await defer(job.id, day.end, "mailbox_quota"); report.deferred += 1; continue; }
      if (box) {
        const windowStart = new Date(now.getTime() - (brand?.every ?? 10) * 60_000);
        const recent = await recentCold(box.id, windowStart);
        if (recent >= (brand?.burst ?? 1)) { await defer(job.id, new Date(now.getTime() + (brand?.every ?? 10) * 60_000), "mailbox_cooldown"); report.deferred += 1; continue; }
      }
      const claimed = await db.update(J).set({ status: "sending", attempts: sql`${J.attempts} + 1`, deferReason: null, updatedAt: now }).where(and(eq(J.id, job.id), eq(J.status, "queued"))).returning({ id: J.id });
      if (!claimed.length) { report.skipped += 1; continue; }
    } else {
      const claimed = await db.update(J).set({ status: "sending", attempts: sql`${J.attempts} + 1`, deferReason: null, updatedAt: now }).where(and(eq(J.id, job.id), eq(J.status, "queued"))).returning({ id: J.id });
      if (!claimed.length) { report.skipped += 1; continue; }
    }

    try {
      await sendJob(job.id, kind);
      await db.update(J).set({ status: "sent", lastError: null, updatedAt: new Date() }).where(eq(J.id, job.id));
      report.sent += 1;
    } catch (error) {
      if (isGmailRateLimit(error)) {
        const retry = new Date(now.getTime() + GMAIL_RATE_WAIT_MS);
        await defer(job.id, retry, "gmail_rate_limit");
        for (const later of jobs.slice(i + 1)) await defer(later.id, retry, "gmail_rate_limit");
        report.deferred += 1 + (jobs.length - i - 1);
        break;
      }
      const message = error instanceof Error ? error.message : String(error);
      await db.update(J).set({ status: "failed", lastError: message.slice(0, 500), updatedAt: new Date() }).where(eq(J.id, job.id));
      await db.update(D).set({ status: "failed", updatedAt: new Date() }).where(eq(D.id, job.draftId));
      await recordMailEvent({ step: "send.failed", ok: false, brandId: job.brandId, campaignInfluencerId: draft?.ci, jobId: job.id, detail: message });
      report.failed += 1;
    }
  }
  return report;
}

/** Send every due first touch, then every due reply. */
export async function drainMailQueue(): Promise<{ firstTouch: MailQueueReport; reply: MailQueueReport }> {
  const firstTouch = await drainKind("first_touch");
  const reply = await drainKind("reply");
  return { firstTouch, reply };
}
