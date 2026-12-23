import "server-only";
import { and, asc, eq, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { safeEqual } from "../crypto";
import { env } from "../env";
import { gmailCanRead } from "./gmail";
import { matchThreadToCreator, oursFrom, ourAddressSet, type KnownThread, type Recipient } from "./match";
import { stopMail } from "./optout";
import { readInboundReply, wantsOut } from "../creators/inbound-read";
import { record } from "../creators/events";
import { GmailHistoryGapError, GmailNotFoundError, type GmailLetter } from "./read";
import { gmailPort } from "./port";
import { gmailAccess } from "./tokens";
import { recordMailEvent } from "./events";
import { localInfraEnabled } from "../localInfra";
import { enqueueAgentTick } from "../creators/hermes-tick";

const LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;
const RENEW_BEFORE_MS = 48 * 60 * 60 * 1000; // renewed daily, so one bad day still leaves a second try before replies stop arriving
const STALE_RUNNING_MS = 10 * 60 * 1000;

const C = schema.emailConnections;
const T = schema.emailThreads;
const M = schema.emailMessages;
const CI = schema.campaignInfluencers;
const Camp = schema.kayCampaigns;
const I = schema.influencers;
const Jobs = schema.outreachInboundJobs;

type BrandBook = { brandId: string; known: KnownThread[]; recipients: Recipient[] };

async function booksFor(connectionId: string): Promise<BrandBook[]> {
  const threads = await db.select({
    brandId: Camp.brandId, campaignInfluencerId: T.campaignInfluencerId, gmailThreadId: T.gmailThreadId,
  }).from(T).innerJoin(CI, eq(CI.id, T.campaignInfluencerId)).innerJoin(Camp, eq(Camp.id, CI.campaignId)).where(eq(T.emailConnectionId, connectionId));
  const brandIds = [...new Set(threads.map((t) => t.brandId))];
  if (!brandIds.length) return [];
  const people = await db.select({
    id: CI.id, brandId: Camp.brandId, email: I.email,
  }).from(CI).innerJoin(Camp, eq(Camp.id, CI.campaignId)).innerJoin(I, eq(I.id, CI.influencerId)).where(inArray(Camp.brandId, brandIds)).orderBy(sql`${CI.lastContactedAt} asc nulls first`); // the campaign that wrote last wins an address on several
  return brandIds.map((brandId) => ({
    brandId,
    known: threads.filter((t) => t.brandId === brandId && t.gmailThreadId).map((t) => ({ gmailThreadId: t.gmailThreadId!, campaignInfluencerId: t.campaignInfluencerId })),
    recipients: people.filter((p) => p.brandId === brandId && p.email).map((p) => ({ campaignInfluencerId: p.id, email: p.email! })),
  }));
}

/** Every address of ours, disconnected ones too: what they sent is still ours. */
async function ours(): Promise<ReadonlySet<string>> {
  const rows = await db.select({ email: C.email }).from(C);
  return ourAddressSet(rows.map((r) => r.email));
}

async function storeThread(connectionId: string, gmailThreadId: string, messages: GmailLetter[], campaignInfluencerId: string, creatorEmail: string | null, our: ReadonlySet<string>, now: Date) {
  const [existing] = await db.select({ id: T.id, emailConnectionId: T.emailConnectionId }).from(T).where(eq(T.campaignInfluencerId, campaignInfluencerId)).limit(1);
  const thread = existing
    ? existing
    : (await db.insert(T).values({ campaignInfluencerId, gmailThreadId, emailConnectionId: connectionId, lastMessageAt: messages.at(-1)?.internalDate ?? now }).returning({ id: T.id, emailConnectionId: T.emailConnectionId }))[0];
  if (!thread) return 0;
  if (existing && !existing.emailConnectionId) {
    await db.update(T).set({ emailConnectionId: connectionId }).where(eq(T.id, existing.id));
  }
  const rows = messages.map((message) => {
    const outbound = Boolean(message.from) && our.has(message.from!.toLowerCase());
    return {
      threadId: thread.id,
      // Bounces and out-of-office mail are kept as "system": the thread shows them to nobody and the agent never answers them.
      direction: outbound ? "outbound" : message.kind === "person" ? "inbound" : "system",
      kind: outbound ? "person" as const : message.kind,
      gmailMessageId: message.id,
      rfcMessageId: message.rfcMessageId,
      fromAddr: message.from,
      toAddr: message.to,
      subject: message.subject?.slice(0, 500) ?? null,
      bodyText: message.bodyText || "",
      emailConnectionId: outbound ? connectionId : null,
      receivedAt: message.internalDate,
    };
  });
  const ids = rows.map((r) => r.gmailMessageId);
  const existingMessages = ids.length
    ? await db.select({ gmailMessageId: M.gmailMessageId }).from(M).where(inArray(M.gmailMessageId, ids))
    : [];
  const have = new Set(existingMessages.map((m) => m.gmailMessageId));
  const fresh = rows.filter((r) => !have.has(r.gmailMessageId));
  // Only what this run stored is acted on, so the same reply arriving through two pushes is read once.
  const kept = fresh.length ? new Set((await db.insert(M).values(fresh.map(({ kind: _, ...row }) => row)).onConflictDoNothing().returning({ id: M.gmailMessageId })).map((r) => r.id)) : new Set<string | null>();
  for (const row of rows) {
    if (!have.has(row.gmailMessageId) || !row.rfcMessageId) continue;
    await db.update(M).set({ rfcMessageId: row.rfcMessageId }).where(and(eq(M.gmailMessageId, row.gmailMessageId), isNull(M.rfcMessageId)));
  }
  const last = messages.at(-1)?.internalDate ?? null;
  await db.update(T).set({ lastCheckedAt: now, ...(last ? { lastMessageAt: last } : {}) }).where(eq(T.id, thread.id));
  const news = fresh.filter((r) => kept.has(r.gmailMessageId)), replies = news.filter((r) => r.direction === "inbound");
  if (replies.length) await db.update(CI).set({ contactStatus: "replied", updatedAt: now }).where(eq(CI.id, campaignInfluencerId));
  for (const r of replies) await record({ kind: "reply_read", key: r.gmailMessageId, person: campaignInfluencerId, meta: { read: readInboundReply(r.bodyText) }, at: r.receivedAt });
  if (creatorEmail) {
    if (replies.some((r) => wantsOut(r.bodyText))) await stopMail(creatorEmail, "unsubscribed", "reply");
    else if (news.some((r) => r.kind === "bounce")) await stopMail(creatorEmail, "bounced", "bounce");
  }
  if (news.some((r) => r.kind === "refused")) await record({ kind: "bounced", key: `${campaignInfluencerId}:refused`, person: campaignInfluencerId, meta: { refused: true } });
  if (replies.length) {
    await recordMailEvent({ step: "inbound.saved", ok: true, mailboxId: connectionId, campaignInfluencerId, detail: String(replies.length) });
    const [who] = await db.select({ campaignId: CI.campaignId }).from(CI).where(eq(CI.id, campaignInfluencerId)).limit(1);
    if (who) await enqueueAgentTick(who.campaignId, "reply").catch((error) => console.error("[agent tick]", error instanceof Error ? error.message : error));
  }
  return replies.length;
}

/**
 * Read one mailbox into the creator campaigns that already have a conversation on it.
 * A lookback lists mail since the earlier of the oldest message and 30 days.
 * A history push fetches only the thread ids Gmail named.
 */
export async function syncMailbox(connectionId: string, options: { lookback?: boolean; onlyThreadIds?: string[] } = {}): Promise<{ threads: number; inbound: number }> {
  const [conn] = await db.select({ id: C.id, email: C.email, status: C.status, scope: C.scope }).from(C).where(eq(C.id, connectionId)).limit(1);
  if (!conn || conn.status !== "connected") throw new Error("That mailbox is not connected");
  if (!gmailCanRead(conn.scope)) throw new Error("This mailbox can't read mail. Connect it again.");
  const books = await booksFor(connectionId);
  if (!books.length) return { threads: 0, inbound: 0 };

  const owned = await db.select({ gmailThreadId: T.gmailThreadId, lastMessageAt: T.lastMessageAt }).from(T).where(eq(T.emailConnectionId, connectionId));
  const live = await gmailAccess(connectionId);
  const all = await ours();
  let ids: string[];
  if (options.onlyThreadIds) ids = [...new Set(options.onlyThreadIds)];
  else {
    const month = Date.now() - LOOKBACK_MS;
    const oldest = owned.map((t) => t.lastMessageAt?.getTime()).filter((n): n is number => n != null);
    const since = new Date(oldest.length ? Math.min(month, ...oldest) : month);
    const listed = await gmailPort().listThreadIdsSince(live.token, since);
    const known = owned.map((t) => t.gmailThreadId).filter((id): id is string => Boolean(id));
    ids = [...new Set([...listed, ...known])];
  }

  const now = new Date();
  let threads = 0;
  let inbound = 0;
  const seen = new Set<string>();
  for (const gmailThreadId of ids) {
    if (seen.has(gmailThreadId)) continue;
    let messages: GmailLetter[];
    try {
      messages = await gmailPort().fetchThread(live.token, gmailThreadId);
    } catch (error) {
      if (error instanceof GmailNotFoundError) continue;
      throw error;
    }
    seen.add(gmailThreadId);
    for (const book of books) {
      const our = oursFrom(conn.email, all, book.recipients.map((r) => r.email));
      const match = matchThreadToCreator(gmailThreadId, messages, book.known, book.recipients, our);
      if (!match) continue;
      const [owned] = await db.select({ box: T.emailConnectionId }).from(T).where(eq(T.campaignInfluencerId, match.campaignInfluencerId)).limit(1);
      if (owned?.box && owned.box !== connectionId) continue;
      const email = book.recipients.find((r) => r.campaignInfluencerId === match.campaignInfluencerId)?.email ?? null;
      inbound += await storeThread(connectionId, gmailThreadId, messages, match.campaignInfluencerId, email, our, now);
      threads += 1;
      if (match.matchedBy === "address") {
        book.known.push({ gmailThreadId, campaignInfluencerId: match.campaignInfluencerId });
      }
      break;
    }
  }
  return { threads, inbound };
}

/** Apply one push: history.list from the stored cursor, then move the cursor forward. */
export async function applyGmailHistory(connectionId: string, notifiedHistoryId: string): Promise<{ threads: number; fallback: boolean }> {
  const [conn] = await db.select({ id: C.id, gmailHistoryId: C.gmailHistoryId }).from(C).where(eq(C.id, connectionId)).limit(1);
  if (!conn) return { threads: 0, fallback: false };
  const start = conn.gmailHistoryId;
  if (!start) {
    const report = await syncMailbox(connectionId, { lookback: true });
    await db.update(C).set({ gmailHistoryId: notifiedHistoryId, updatedAt: new Date() }).where(eq(C.id, connectionId));
    return { threads: report.threads, fallback: true };
  }
  try {
    const live = await gmailAccess(connectionId);
    const listed = await gmailPort().listHistory(live.token, start);
    const report = listed.threadIds.length ? await syncMailbox(connectionId, { onlyThreadIds: listed.threadIds }) : { threads: 0 };
    await db.update(C).set({ gmailHistoryId: listed.historyId || notifiedHistoryId, updatedAt: new Date() }).where(eq(C.id, connectionId));
    await recordMailEvent({ step: "gmail.history.ok", ok: true, mailboxId: connectionId, detail: String(listed.threadIds.length) });
    return { threads: report.threads, fallback: false };
  } catch (error) {
    if (!(error instanceof GmailHistoryGapError)) {
      const message = error instanceof Error ? error.message : String(error);
      await recordMailEvent({ step: "gmail.history.failed", ok: false, mailboxId: connectionId, detail: message });
      throw error;
    }
    await recordMailEvent({ step: "gmail.history.gap", ok: true, mailboxId: connectionId, detail: notifiedHistoryId });
    const report = await syncMailbox(connectionId, { lookback: true });
    await db.update(C).set({ gmailHistoryId: notifiedHistoryId, updatedAt: new Date() }).where(eq(C.id, connectionId));
    return { threads: report.threads, fallback: true };
  }
}

function decodePush(body: string): { emailAddress: string; historyId: string } | null {
  try {
    const envelope = JSON.parse(body) as { message?: { data?: string } };
    const data = envelope.message?.data;
    if (!data) return null;
    const note = JSON.parse(Buffer.from(data, "base64").toString("utf8")) as { emailAddress?: string; historyId?: string | number };
    if (!note.emailAddress || note.historyId == null) return null;
    return { emailAddress: note.emailAddress, historyId: String(note.historyId) };
  } catch {
    return null;
  }
}

function databaseDown(error: unknown): boolean {
  const code = (error as { code?: string; cause?: { code?: string } }).code ?? (error as { cause?: { code?: string } }).cause?.code;
  return code === "ECONNREFUSED" || code === "57P01" || code === "08006" || code === "08001" || code === "53300" || code === "ETIMEDOUT";
}

/** Check the push secret, then store a sync job. Reading the inbox happens on the cron. */
export async function acceptGmailPush(input: { body: string; authorization: string | null; token: string | null }): Promise<{ status: number; body: { queued: boolean; reason?: string } }> {
  const secret = env.gmailPushSecret();
  const authorized = Boolean(secret) && (safeEqual(input.authorization ?? "", `Bearer ${secret}`) || safeEqual(input.token ?? "", secret ?? ""));
  if (!authorized) {
    await recordMailEvent({ step: "push.rejected", ok: false, httpStatus: 401, detail: "Invalid push signature" });
    return { status: 401, body: { queued: false, reason: "Invalid push signature" } };
  }
  const note = decodePush(input.body);
  if (!note) {
    await recordMailEvent({ step: "push.rejected", ok: false, httpStatus: 400, detail: "Push body missing emailAddress or historyId" });
    return { status: 400, body: { queued: false, reason: "Push body missing emailAddress or historyId" } };
  }
  try {
    const [mailbox] = await db.select({ id: C.id }).from(C).where(and(sql`lower(${C.email}) = ${note.emailAddress.toLowerCase()}`, sql`${C.status} <> 'revoked'`)).limit(1);
    if (!mailbox) {
      await recordMailEvent({ step: "push.unknown_mailbox", ok: false, httpStatus: 200, detail: note.emailAddress });
      return { status: 200, body: { queued: false, reason: "unknown mailbox" } };
    }
    await db.insert(Jobs).values({
      mailboxConnectionId: mailbox.id, historyId: note.historyId, kind: "sync", dedupeKey: `sync:${mailbox.id}:${note.historyId}`,
    }).onConflictDoNothing();
    await db.update(C).set({ lastPushAt: new Date(), updatedAt: new Date() }).where(eq(C.id, mailbox.id));
    await recordMailEvent({ step: "push.queued", ok: true, mailboxId: mailbox.id, httpStatus: 200, detail: note.historyId });
    return { status: 200, body: { queued: true } };
  } catch (error) {
    if (!databaseDown(error)) throw error;
    await recordMailEvent({ step: "push.db_down", ok: false, httpStatus: 200, detail: "database unavailable" });
    return { status: 200, body: { queued: false, reason: "database unavailable" } };
  }
}

const CATCH_UP_MS = Number(process.env.MAIL_CATCH_UP_MS) || 2 * 60 * 1000; // a local demo may read replies sooner
/**
 * Read every connected mailbox that already has a campaign conversation.
 * Gmail push is the fast path. This pass is the safety net when a push never
 * arrives, the watch still looks live, or the topic is unset.
 */
export async function catchUpMailboxes(): Promise<{ read: number; failed: number }> {
  const now = new Date(), boxes = await db.select({ id: C.id, scope: C.scope, history: C.gmailHistoryId }).from(C).where(eq(C.status, "connected"));
  let read = 0, failed = 0;
  for (const box of boxes) {
    if (!gmailCanRead(box.scope)) continue;
    const [t] = await db.select({ seen: sql<string | null>`max(${T.lastCheckedAt})`, n: sql<number>`count(*)::int` }).from(T).where(eq(T.emailConnectionId, box.id));
    if (!t?.n || (t.seen && now.getTime() - new Date(t.seen).getTime() < CATCH_UP_MS)) continue;
    try {
      // Read only the campaign threads we already know. A history cursor that
      // fell behind can name the whole inbox, and that burns the Gmail quota
      // before the reply on our thread is fetched.
      const known = await db.select({ gmailThreadId: T.gmailThreadId }).from(T).where(eq(T.emailConnectionId, box.id));
      const onlyThreadIds = known.map((row) => row.gmailThreadId).filter((id): id is string => Boolean(id));
      if (onlyThreadIds.length) await syncMailbox(box.id, { onlyThreadIds });
      await db.update(T).set({ lastCheckedAt: now }).where(eq(T.emailConnectionId, box.id));
      read += 1;
    } catch (error) {
      failed += 1;
      console.error("[mailbox catch-up]", box.id, (error instanceof Error ? error.message : String(error)).slice(0, 200));
    }
  }
  return { read, failed };
}

/** Work through queued Gmail pushes. */
export async function drainInboundJobs(): Promise<{ done: number; failed: number }> {
  const now = new Date();
  await db.update(Jobs).set({ status: "queued", updatedAt: now }).where(and(eq(Jobs.status, "running"), lt(Jobs.updatedAt, new Date(now.getTime() - STALE_RUNNING_MS))));
  const jobs = await db.select().from(Jobs).where(and(eq(Jobs.kind, "sync"), eq(Jobs.status, "queued"))).orderBy(asc(Jobs.createdAt)).limit(20);
  let done = 0;
  let failed = 0;
  for (const job of jobs) {
    const claimed = await db.update(Jobs).set({ status: "running", updatedAt: new Date() }).where(and(eq(Jobs.id, job.id), eq(Jobs.status, "queued"))).returning({ id: Jobs.id });
    if (!claimed.length) continue;
    try {
      if (job.mailboxConnectionId && job.historyId) await applyGmailHistory(job.mailboxConnectionId, job.historyId);
      await db.update(Jobs).set({ status: "done", lastError: null, updatedAt: new Date() }).where(eq(Jobs.id, job.id));
      done += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await db.update(Jobs).set({ status: "failed", lastError: message.slice(0, 500), updatedAt: new Date() }).where(eq(Jobs.id, job.id));
      failed += 1;
    }
  }
  return { done, failed };
}

/**
 * Renew watches that expire within a day. The first watch for a mailbox
 * reads the recent inbox first, so replies from before the watch are kept.
 * No topic means this app does not take the mailbox's push from anyone else.
 */
export async function renewDueGmailWatches(): Promise<{ renewed: number; failed: number; skipped: number }> {
  const topic = env.gmailPubSubTopic();
  if (!topic) return { renewed: 0, failed: 0, skipped: 0 };
  const soon = new Date(Date.now() + RENEW_BEFORE_MS);
  const due = await db.select({ id: C.id, scope: C.scope, gmailHistoryId: C.gmailHistoryId }).from(C).where(and(
    eq(C.status, "connected"),
    or(isNull(C.gmailWatchExpiresAt), lte(C.gmailWatchExpiresAt, soon)),
  ));
  let renewed = 0;
  let failed = 0;
  let skipped = 0;
  for (const row of due) {
    if (!gmailCanRead(row.scope)) { skipped += 1; continue; }
    try {
      if (!row.gmailHistoryId) await syncMailbox(row.id, { lookback: true });
      const live = await gmailAccess(row.id);
      const watch = await gmailPort().watch(live.token, topic);
      await db.update(C).set({
        gmailWatchExpiresAt: new Date(watch.expirationMs),
        lastWatchOkAt: new Date(),
        lastWatchError: null,
        ...(row.gmailHistoryId ? {} : { gmailHistoryId: watch.historyId }),
        updatedAt: new Date(),
      }).where(eq(C.id, row.id));
      await recordMailEvent({ step: "watch.renew.ok", ok: true, mailboxId: row.id });
      renewed += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await db.update(C).set({ lastWatchError: message.slice(0, 500), updatedAt: new Date() }).where(eq(C.id, row.id));
      await recordMailEvent({ step: "watch.renew.failed", ok: false, mailboxId: row.id, detail: message });
      failed += 1;
      console.error("[gmail watch] renewal failed", row.id, (error instanceof Error ? error.message : String(error)).slice(0, 200));
    }
  }
  return { renewed, failed, skipped };
}

const STALE_PUSH_MS = 2 * 60 * 60 * 1000;

/** True when watch is on, this mailbox sent recently, and no push has arrived. */
export function stalePushWarning(box: {
  status: string;
  scope: string | null;
  gmailWatchExpiresAt: Date | null;
  lastPushAt: Date | null;
  lastOutboundAt: Date | null;
}, now = new Date()): boolean {
  if (!env.gmailPubSubTopic() || localInfraEnabled()) return false;
  if (box.status !== "connected" || !gmailCanRead(box.scope)) return false;
  if (!box.gmailWatchExpiresAt || box.gmailWatchExpiresAt.getTime() <= now.getTime()) return false;
  if (!box.lastOutboundAt || now.getTime() - box.lastOutboundAt.getTime() > STALE_PUSH_MS) return false;
  if (box.lastPushAt && now.getTime() - box.lastPushAt.getTime() <= STALE_PUSH_MS) return false;
  return true;
}

/** If a push looks missing, read the mailbox by time so a reply is not lost. */
export async function recoverStalePushes(): Promise<number> {
  if (!env.gmailPubSubTopic() || localInfraEnabled()) return 0;
  const rows = await db.select({
    id: C.id, status: C.status, scope: C.scope, gmailWatchExpiresAt: C.gmailWatchExpiresAt, lastPushAt: C.lastPushAt,
    lastOutboundAt: sql<Date | string | null>`(select max(m.received_at) from email_messages m where m.email_connection_id = ${C.id} and m.direction = 'outbound')`,
  }).from(C).where(eq(C.status, "connected"));
  let recovered = 0;
  for (const row of rows) {
    const lastOutboundAt = row.lastOutboundAt ? new Date(row.lastOutboundAt) : null;
    if (!stalePushWarning({ ...row, lastOutboundAt })) continue;
    try {
      const report = await syncMailbox(row.id, { lookback: true });
      await recordMailEvent({ step: "inbound.lookback", ok: true, mailboxId: row.id, detail: String(report.inbound) });
      recovered += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await recordMailEvent({ step: "inbound.lookback", ok: false, mailboxId: row.id, detail: message });
    }
  }
  return recovered;
}
