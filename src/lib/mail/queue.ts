import "server-only";
import { and, asc, eq, gte, inArray, lt, lte, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { MAILBOX_DAILY_CAP } from "./data";
import { brandDay } from "./day";
import { isGmailMailDisabled, isGmailRateLimit, newMessageId, stripRe, UnsureSendError } from "./mime";
import { gmailPort } from "./port";
import { gmailAccess } from "./tokens";
import { findSentTo } from "./read";
import { gmailCanRead } from "./gmail";
import { optedOut, stopLine, stopPageUrl, stopPostUrl } from "./optout";
import { letter } from "./layout";
import { env } from "../env";
import { byAgent, record } from "../creators/events";
import { firstTouchHasForm, replyFormPreview, replyFormUrl } from "../creators/form";
import { recordMailEvent } from "./events";
import { assertSendableCreatorEmail, isAllowedTestCreatorEmail } from "./testRecipients";

const CREATOR_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const GMAIL_RATE_WAIT_MS = 70_000;
const STALE_SENDING_MS = 2 * 60_000;
const MAX_TRIES = 4;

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
  const off = await optedOut(row.email);
  if (off) return { error: off === "bounced" ? "Mail to this address bounces." : "This creator asked us to stop." };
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

/** It didn't go. It returns to the emails waiting for a person, with the reason, instead of disappearing. */
async function giveBack(jobId: string, draftId: string, why: string) {
  await db.update(J).set({ status: "failed", lastError: why.slice(0, 500), updatedAt: new Date() }).where(eq(J.id, jobId));
  await db.update(D).set({ status: "pending_approval", approvedAt: null, approvedBy: null, updatedAt: new Date() }).where(and(eq(D.id, draftId), eq(D.status, "queued")));
}

/** The last look before Gmail: a stop that came in after the job was queued still counts, and so does the approval. */
class NotSent extends Error {}

async function sendJob(jobId: string, kind: Kind): Promise<"sent" | "failed" | "rate"> {
  const [job] = await db.select().from(J).where(eq(J.id, jobId)).limit(1);
  const [draft] = job ? await db.select().from(D).where(eq(D.id, job.draftId)).limit(1) : [];
  if (!job || !draft) throw new Error("Draft no longer exists");
  if (!draft.approvedAt || draft.status !== "queued") throw new NotSent(draft.approvedAt ? "This email was taken back" : "Nobody approved this email");
  const [person] = await db.select({
    email: I.email, influencerId: I.id, brandName: B.name,
  }).from(CI).innerJoin(I, eq(I.id, CI.influencerId)).innerJoin(Camp, eq(Camp.id, CI.campaignId)).innerJoin(B, eq(B.id, Camp.brandId)).where(eq(CI.id, draft.campaignInfluencerId)).limit(1);
  if (!person?.email) throw new Error("Creator has no email address");
  const to = person.email.trim().toLowerCase();
  if (await optedOut(to)) throw new NotSent("This address asked us to stop, or does not exist");
  assertSendableCreatorEmail(to);
  const [thread] = await db.select().from(T).where(eq(T.campaignInfluencerId, draft.campaignInfluencerId)).limit(1);
  const [assigned] = await db.select().from(A).where(and(eq(A.brandId, job.brandId), eq(A.creatorEmail, to))).limit(1);
  const day = brandDay(new Date(), (await db.select({ timezone: B.timezone }).from(B).where(eq(B.id, job.brandId)).limit(1))[0]?.timezone);
  const boxes = await boxesFor(job.brandId, day.start);
  // A live thread stays on the mailbox that already wrote this creator. A new campaign's first email is chosen from the pool.
  const liveThread = Boolean(thread?.gmailThreadId);
  const pin = liveThread || kind === "reply" ? thread?.emailConnectionId ?? assigned?.emailConnectionId : null;
  const stuck = pin ? boxes.find((b) => b.id === pin) ?? null : null;
  if ((kind === "reply" || liveThread) && pin && !stuck) throw new Error("The mailbox that already wrote this creator can no longer send");
  if (kind === "reply" && !pin) throw new Error("The mailbox that already wrote this creator can no longer send");
  const first = stuck ?? pickBox(boxes);
  if (!first) throw new Error("No Gmail address is assigned to this brand");
  const prior = thread ? await db.select({ rfc: M.rfcMessageId, subject: M.subject }).from(M).where(eq(M.threadId, thread.id)).orderBy(asc(M.receivedAt)) : [];
  const join = draft.threadMode !== "new" && Boolean(thread?.gmailThreadId);
  const canonical = prior.find((m) => m.subject)?.subject ?? null;
  const subject = join ? `Re: ${stripRe(canonical || draft.subject)}` : draft.subject;
  if (kind === "first_touch" && firstTouchHasForm(draft.body)) throw new Error("The first email cannot include the signup form.");
  const formUrl = kind === "reply" ? await replyFormUrl(draft.campaignInfluencerId) : null;
  const words = formUrl && !firstTouchHasForm(draft.body) ? `${draft.body.trim()}\n\n${formUrl}` : draft.body.trim();
  const text = kind === "first_touch" ? `${words}\n\n${stopLine(draft.campaignInfluencerId, env.postalAddress())}` : words;
  const signup = formUrl && !firstTouchHasForm(draft.body) ? formUrl : null;
  const html = letter({
    body: draft.body.trim(), brand: person.brandName, art: kind === "first_touch" ? "hi" : "mail",
    button: signup ? { label: "Sign up", href: signup } : undefined,
    stop: kind === "first_touch" ? { href: stopPageUrl(draft.campaignInfluencerId), postal: env.postalAddress() } : undefined,
  });
  const refs = prior.map((m) => m.rfc).filter((id): id is string => Boolean(id));
  const rfc = newMessageId();
  const order = stuck ? [stuck] : [first, ...boxes.filter((b) => b.id !== first.id)];
  let lastError: unknown;
  for (const box of order) {
    try {
      const live = await gmailAccess(box.id);
      const sent = await gmailPort().send({
        accessToken: live.token, from: live.email, fromName: person.brandName, to, subject, text, html, messageId: rfc,
        stopUrl: stopPostUrl(draft.campaignInfluencerId),
        threadId: join ? thread?.gmailThreadId : null, inReplyTo: join ? refs.at(-1) ?? null : null, references: join ? refs : undefined,
      });
      // It has left. Everything about it is written down together, or not at all: half of it would send the email twice.
      const now = new Date();
      await db.transaction(async (tx) => {
        const [savedThread] = thread
          ? await tx.update(T).set({ gmailThreadId: sent.threadId, emailConnectionId: box.id, lastMessageAt: now }).where(eq(T.id, thread.id)).returning({ id: T.id })
          : await tx.insert(T).values({ campaignInfluencerId: draft.campaignInfluencerId, gmailThreadId: sent.threadId, emailConnectionId: box.id, lastMessageAt: now }).returning({ id: T.id });
        await tx.insert(M).values({
          threadId: savedThread.id, direction: "outbound", intent: kind, gmailMessageId: sent.id, rfcMessageId: rfc,
          fromAddr: live.email, toAddr: to, subject, bodyText: text, emailConnectionId: box.id, receivedAt: now,
        });
        await tx.update(CI).set({
          contactStatus: sql`case when ${CI.contactStatus} in ('not_contacted', 'contacted') then 'contacted' else ${CI.contactStatus} end`,
          lastContactedAt: now, updatedAt: now,
        }).where(eq(CI.id, draft.campaignInfluencerId));
        if (assigned) await tx.update(A).set({ lastSentAt: now, emailConnectionId: box.id }).where(eq(A.id, assigned.id));
        else await tx.insert(A).values({ brandId: job.brandId, creatorEmail: to, influencerId: person.influencerId, emailConnectionId: box.id, lastSentAt: now });
        if (kind === "first_touch") await tx.update(C).set({ lastSentAt: now, updatedAt: now }).where(eq(C.id, box.id));
        await tx.update(D).set({ status: "sent", sentAt: now, gmailMessageId: sent.id, updatedAt: now }).where(eq(D.id, draft.id));
        if (formUrl) await tx.update(Deal).set({ formSentAt: sql`coalesce(${Deal.formSentAt}, ${now.toISOString()}::timestamptz)`, updatedAt: now }).where(eq(Deal.campaignInfluencerId, draft.campaignInfluencerId));
      }).catch((e: Error) => { throw new UnsureSendError(e.message); });
      await record({ kind: "sent", key: draft.id, person: draft.campaignInfluencerId, campaignId: draft.campaignId, meta: { kind, approvedBy: draft.approvedBy } });
      if (await byAgent(draft.id)) await record({ kind: "agent_sent", key: draft.id, person: draft.campaignInfluencerId, campaignId: draft.campaignId, meta: { approvedBy: draft.approvedBy } });
      await recordMailEvent({ step: "send.ok", ok: true, mailboxId: box.id, brandId: job.brandId, campaignInfluencerId: draft.campaignInfluencerId, jobId: job.id, detail: kind });
      await recordMailEvent({ step: "mailbox.pin", ok: true, mailboxId: box.id, brandId: job.brandId, campaignInfluencerId: draft.campaignInfluencerId, detail: live.email });
      return "sent";
    } catch (error) {
      lastError = error;
      if (!isGmailMailDisabled(error)) throw error;
      const why = "Gmail mail is not enabled on this address.";
      await db.update(C).set({ status: "error", lastTokenError: why, updatedAt: new Date() }).where(eq(C.id, box.id));
      await recordMailEvent({ step: "send.failed", ok: false, mailboxId: box.id, brandId: job.brandId, campaignInfluencerId: draft.campaignInfluencerId, jobId: job.id, detail: error instanceof Error ? error.message : String(error) });
      if (stuck && box.id === stuck.id && (kind === "reply" || liveThread)) throw error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("No Gmail address is assigned to this brand");
}

/**
 * A job left at "sending" was cut off mid-send, and Gmail may have taken the mail before the server stopped. The mailbox's own Sent mail
 * answers that: found there, it is kept as sent; not there, it goes back in the queue. A mailbox we can't read is never guessed at.
 */
async function settleStale(kind: Kind, before: Date, only?: string): Promise<void> {
  const stale = await db.select().from(J).where(and(eq(J.kind, kind), eq(J.status, "sending"), lt(J.updatedAt, before), only ? eq(J.campaignId, only) : undefined)).limit(20);
  for (const job of stale) {
    const back = () => db.update(J).set({ status: "queued", updatedAt: new Date() }).where(and(eq(J.id, job.id), eq(J.status, "sending")));
    const [draft] = await db.select().from(D).where(eq(D.id, job.draftId)).limit(1);
    if (!draft) { await back(); continue; }
    if (draft.status === "sent") { await db.update(J).set({ status: "sent", updatedAt: new Date() }).where(eq(J.id, job.id)); continue; }
    // Catch-up can store the letter Gmail already took before this recovery runs.
    // That stored outbound is the send, so the job is finished rather than queued again.
    const outs = await db.select({ id: M.id, at: M.receivedAt, gmailMessageId: M.gmailMessageId }).from(M).innerJoin(T, eq(T.id, M.threadId)).where(and(eq(T.campaignInfluencerId, draft.campaignInfluencerId), eq(M.direction, "outbound"))).orderBy(asc(M.receivedAt));
    const after = job.updatedAt.getTime() - 60_000;
    // A later reply must not be closed by an earlier letter already on the thread.
    const stored = kind === "first_touch" ? outs[0] : outs.length >= 2 ? outs.filter((row) => row.at.getTime() >= after).at(-1) : undefined;
    if (stored) {
      await db.update(D).set({ status: "sent", sentAt: stored.at, gmailMessageId: stored.gmailMessageId, updatedAt: new Date() }).where(eq(D.id, draft.id));
      await db.update(J).set({ status: "sent", lastError: null, updatedAt: new Date() }).where(eq(J.id, job.id));
      await record({ kind: "sent", key: draft.id, person: draft.campaignInfluencerId, campaignId: draft.campaignId, meta: { kind, approvedBy: draft.approvedBy, recovered: true } });
      if (await byAgent(draft.id)) await record({ kind: "agent_sent", key: draft.id, person: draft.campaignInfluencerId, campaignId: draft.campaignId, meta: { approvedBy: draft.approvedBy } });
      continue;
    }
    const [who] = await db.select({ email: I.email }).from(CI).innerJoin(I, eq(I.id, CI.influencerId)).where(eq(CI.id, draft.campaignInfluencerId)).limit(1);
    const to = who?.email?.trim().toLowerCase();
    if (!to) { await back(); continue; }
    const boxes = await db.select({ id: C.id, scope: C.scope }).from(P).innerJoin(C, eq(C.id, P.emailConnectionId)).where(and(eq(P.brandId, job.brandId), eq(C.status, "connected")));
    try {
      let found: { box: string; thread: string; id: string; rfc: string | null; at: Date; from: string | null; subject: string | null; body: string } | null = null;
      for (const box of boxes) {
        if (!gmailCanRead(box.scope)) throw new Error("This mailbox can’t be read");
        const live = await gmailAccess(box.id);
        for (const thread of await findSentTo(live.token, to, new Date(job.updatedAt.getTime() - 60_000))) {
          const ours = (await gmailPort().fetchThread(live.token, thread)).filter((l) => l.from === live.email.toLowerCase() && l.to === to && l.internalDate.getTime() >= job.updatedAt.getTime() - 60_000);
          for (const l of ours) if (!(await db.select({ id: M.id }).from(M).where(eq(M.gmailMessageId, l.id)).limit(1)).length) found = { box: box.id, thread, id: l.id, rfc: l.rfcMessageId, at: l.internalDate, from: l.from, subject: l.subject, body: l.bodyText };
        }
      }
      if (!found) { if (job.attempts >= MAX_TRIES) await giveBack(job.id, draft.id, "Gmail isn’t answering. Try again later."); else await back(); continue; }
      await db.insert(T).values({ campaignInfluencerId: draft.campaignInfluencerId, gmailThreadId: found.thread, emailConnectionId: found.box, lastMessageAt: found.at }).onConflictDoUpdate({ target: T.campaignInfluencerId, set: { gmailThreadId: found.thread, emailConnectionId: found.box, lastMessageAt: found.at } });
      const [thread] = await db.select({ id: T.id }).from(T).where(eq(T.campaignInfluencerId, draft.campaignInfluencerId)).limit(1);
      await db.insert(M).values({ threadId: thread.id, direction: "outbound", intent: kind, gmailMessageId: found.id, rfcMessageId: found.rfc, fromAddr: found.from, toAddr: to, subject: found.subject, bodyText: found.body, emailConnectionId: found.box, receivedAt: found.at }).onConflictDoNothing();
      await db.insert(A).values({ brandId: job.brandId, creatorEmail: to, emailConnectionId: found.box, lastSentAt: found.at }).onConflictDoNothing();
      await db.update(CI).set({ contactStatus: sql`case when ${CI.contactStatus} = 'not_contacted' then 'contacted' else ${CI.contactStatus} end`, lastContactedAt: found.at, updatedAt: new Date() }).where(eq(CI.id, draft.campaignInfluencerId));
      await db.update(D).set({ status: "sent", sentAt: found.at, gmailMessageId: found.id, updatedAt: new Date() }).where(eq(D.id, draft.id));
      await db.update(J).set({ status: "sent", lastError: null, updatedAt: new Date() }).where(eq(J.id, job.id));
      await record({ kind: "sent", key: draft.id, person: draft.campaignInfluencerId, campaignId: draft.campaignId, meta: { kind, approvedBy: draft.approvedBy, recovered: true } });
      if (await byAgent(draft.id)) await record({ kind: "agent_sent", key: draft.id, person: draft.campaignInfluencerId, campaignId: draft.campaignId, meta: { approvedBy: draft.approvedBy } });
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      console.error("[mail queue] settle", job.id, why.slice(0, 200));
      await giveBack(job.id, draft.id, "This may have been sent already. Check the mailbox before you send it again.");
    }
  }
}

async function releaseTestCooldown(now: Date, only?: string) {
  const held = await db.select({ id: J.id, email: I.email }).from(J)
    .innerJoin(D, eq(D.id, J.draftId))
    .innerJoin(CI, eq(CI.id, D.campaignInfluencerId))
    .innerJoin(I, eq(I.id, CI.influencerId))
    .where(and(eq(J.kind, "first_touch"), eq(J.status, "queued"), eq(J.deferReason, "creator_cooldown"), only ? eq(J.campaignId, only) : undefined));
  for (const row of held) {
    if (row.email && isAllowedTestCreatorEmail(row.email)) {
      await db.update(J).set({ availableAt: now, deferReason: null, updatedAt: now }).where(and(eq(J.id, row.id), eq(J.status, "queued")));
    }
  }
}

async function drainKind(kind: Kind, only?: string): Promise<MailQueueReport> {
  const now = new Date();
  const report = empty();
  await settleStale(kind, new Date(now.getTime() - STALE_SENDING_MS), only);
  if (kind === "first_touch") await releaseTestCooldown(now, only);
  const jobs = await db.select().from(J).where(and(eq(J.kind, kind), eq(J.status, "queued"), lte(J.availableAt, now), only ? eq(J.campaignId, only) : undefined)).orderBy(asc(J.availableAt)).limit(kind === "reply" ? 50 : 20);
  const brandsOut = new Set<string>();

  for (let i = 0; i < jobs.length; i += 1) {
    const job = jobs[i];
    const [draft] = await db.select({ id: D.id, ci: D.campaignInfluencerId, campaignId: D.campaignId }).from(D).where(eq(D.id, job.draftId)).limit(1);
    const [ci] = draft ? await db.select({ email: I.email, agreement: Deal.agreementStatus }).from(CI).innerJoin(I, eq(I.id, CI.influencerId)).leftJoin(Deal, eq(Deal.campaignInfluencerId, CI.id)).where(eq(CI.id, draft.ci)).limit(1) : [];
    if (!draft || !ci) { await cancel(job.id, draft ? "Creator is no longer on this campaign" : "Draft no longer exists"); report.cancelled += 1; continue; }
    if (kind === "first_touch") {
      const [camp] = await db.select({ stage: Camp.stage }).from(Camp).where(eq(Camp.id, draft.campaignId)).limit(1);
      if (camp?.stage !== "live" && camp?.stage !== "complete") { report.skipped += 1; continue; }
    }
    if (ci.agreement === "unsubscribed" || ci.agreement === "declined") { await cancel(job.id, "Creator has unsubscribed"); report.cancelled += 1; continue; }
    if (!ci.email) { await cancel(job.id, "Creator has no email address"); report.cancelled += 1; continue; }
    if (await optedOut(ci.email)) { await cancel(job.id, "This address asked us to stop, or does not exist"); report.cancelled += 1; continue; }

    if (kind === "first_touch") {
      const [already] = await db.select({ id: M.id }).from(M).innerJoin(T, eq(T.id, M.threadId)).where(and(eq(T.campaignInfluencerId, draft.ci), eq(M.direction, "outbound"))).limit(1);
      if (already) { await cancel(job.id, "Creator already received a first touch"); report.cancelled += 1; continue; }
      const to = ci.email.trim().toLowerCase();
      const [assignment] = await db.select({ lastSentAt: A.lastSentAt }).from(A).where(and(eq(A.brandId, job.brandId), eq(A.creatorEmail, to))).limit(1);
      if (!isAllowedTestCreatorEmail(to) && assignment?.lastSentAt && now.getTime() - assignment.lastSentAt.getTime() < CREATOR_COOLDOWN_MS) {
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
      const [thread] = await db.select({ emailConnectionId: T.emailConnectionId, gmailThreadId: T.gmailThreadId }).from(T).where(eq(T.campaignInfluencerId, draft.ci)).limit(1);
      const pin = thread?.gmailThreadId ? thread.emailConnectionId : null;
      const every = brand?.every ?? 10, burst = brand?.burst ?? 1;
      const windowStart = new Date(now.getTime() - every * 60_000);
      let box = pin ? boxes.find((b) => b.id === pin) ?? null : null;
      if (!pin && boxes.length) {
        const ready: Box[] = [];
        for (const candidate of boxes) {
          if (candidate.sentToday >= MAILBOX_DAILY_CAP) continue;
          if (await recentCold(candidate.id, windowStart) >= burst) continue;
          ready.push(candidate);
        }
        if (!ready.length) {
          const full = boxes.every((b) => b.sentToday >= MAILBOX_DAILY_CAP);
          await defer(job.id, full ? day.end : new Date(now.getTime() + every * 60_000), full ? "mailbox_quota" : "mailbox_cooldown");
          report.deferred += 1;
          continue;
        }
        box = pickBox(ready);
      } else if (box) {
        if (box.sentToday >= MAILBOX_DAILY_CAP) { await defer(job.id, day.end, "mailbox_quota"); report.deferred += 1; continue; }
        const recent = await recentCold(box.id, windowStart);
        if (recent >= burst) { await defer(job.id, new Date(now.getTime() + every * 60_000), "mailbox_cooldown"); report.deferred += 1; continue; }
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
      if (error instanceof NotSent) {
        await db.update(J).set({ status: "cancelled", lastError: message, updatedAt: new Date() }).where(eq(J.id, job.id));
        await recordMailEvent({ step: "send.cancelled", ok: false, brandId: job.brandId, campaignInfluencerId: draft?.ci, jobId: job.id, detail: message });
        report.cancelled += 1;
        continue;
      }
      if (error instanceof UnsureSendError) { // left as "sending": the next runs look in Sent mail before doing anything
        await db.update(J).set({ lastError: message.slice(0, 500) }).where(eq(J.id, job.id)); // updatedAt stays: it says when the send began, which is where the search starts
        await recordMailEvent({ step: "send.failed", ok: false, brandId: job.brandId, campaignInfluencerId: draft?.ci, jobId: job.id, detail: message });
        report.deferred += 1;
        continue;
      }
      await giveBack(job.id, job.draftId, message);
      await recordMailEvent({ step: "send.failed", ok: false, brandId: job.brandId, campaignInfluencerId: draft?.ci, jobId: job.id, detail: message });
      report.failed += 1;
    }
  }
  return report;
}

/** Send every due first touch, then every due reply. `only` keeps to one campaign: the simulation never sends anyone else's mail. */
export async function drainMailQueue(only?: string): Promise<{ firstTouch: MailQueueReport; reply: MailQueueReport }> {
  const firstTouch = await drainKind("first_touch", only);
  const reply = await drainKind("reply", only);
  return { firstTouch, reply };
}

/** The waiting draft as the creator will see it: the same letter the send step builds, without making or saving anything. */
export async function previewDraftLetter(draftId: string, body: string): Promise<string | null> {
  const [draft] = await db.select({ ci: D.campaignInfluencerId, thread: D.threadMode }).from(D).where(eq(D.id, draftId)).limit(1);
  if (!draft) return null;
  const [sent] = await db.select({ n: sql<number>`count(*)::int` }).from(M).innerJoin(T, eq(T.id, M.threadId)).where(and(eq(T.campaignInfluencerId, draft.ci), eq(M.direction, "outbound")));
  const first = !sent?.n;
  const form = first || firstTouchHasForm(body) ? { adds: false, url: null } : await replyFormPreview(draft.ci);
  const [from] = await db.select({ brand: B.name }).from(CI).innerJoin(Camp, eq(Camp.id, CI.campaignId)).innerJoin(B, eq(B.id, Camp.brandId)).where(eq(CI.id, draft.ci)).limit(1);
  return letter({
    body: body.trim(), brand: from?.brand, art: first ? "hi" : "mail",
    button: form.adds ? { label: "Sign up", href: form.url ?? "#" } : undefined,
    stop: first ? { href: stopPageUrl(draft.ci), postal: env.postalAddress() } : undefined,
  });
}
