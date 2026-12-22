import "server-only";
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { brandDay } from "../mail/day";
import { MAILBOX_DAILY_CAP } from "../mail/data";
import { firstTouchHasForm } from "./form";
import { getKayBoard, type BoardPerson } from "./kay";
import { reviseInstructedDraft, stageInstructedDraft, type Why } from "./composer";
import type { Funnel } from "./status";

const C = schema.kayCampaigns;
const CI = schema.campaignInfluencers;
const I = schema.influencers;
const D = schema.outreachDrafts;
const R = schema.creatorReminders;
const T = schema.emailThreads;
const M = schema.emailMessages;
const Deal = schema.campaignInfluencerDeals;
const Ship = schema.shipments;
const Post = schema.contentPosts;
const Pay = schema.creatorPayments;
const Brand = schema.brands;
const Box = schema.brandOutreachMailboxes;
const Conn = schema.emailConnections;
const Job = schema.outreachSendJobs;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FIRST = "Write the first email to this creator. Say who the brand is, what the campaign is, what they would get and what we would like them to film. End by asking whether they want to take part. Under 120 words. No link.";
const BATCH = 4;

type Err = { error: string };
const miss = (error: string): Err => ({ error });

async function campaign(id: string) {
  if (!UUID.test(id)) return null;
  const [row] = await db.select({
    id: C.id, brandId: C.brandId, stage: C.stage, updatedAt: C.updatedAt,
    daily: Brand.dailySendLimit, timezone: Brand.timezone,
  }).from(C).innerJoin(Brand, eq(Brand.id, C.brandId)).where(eq(C.id, id)).limit(1);
  return row ?? null;
}

function turnOf(funnel: Funnel, action: string | null): "user" | "them" | "done" {
  if (action) return "user";
  if (funnel === "closed" || funnel === "completed") return "done";
  return "them";
}

function personRow(p: BoardPerson, email: string | null, since: string | null) {
  const handle = p.handle.replace(/^@/, "");
  return {
    id: p.id,
    kind: "creator",
    handle,
    email,
    status: p.funnel,
    action: p.action,
    drafted: p.drafted,
    turn: turnOf(p.funnel, p.action),
    since,
    next: p.next,
    alert: /past the deadline|no reply for/i.test(p.next),
    meta: { name: p.name, inbounds: p.inbounds },
  };
}

/** The board shape the Python tools already read. `staleDays` keeps only creators who have been waiting at least that long. */
export async function internalBoard(id: string, staleDays: number | null) {
  const camp = await campaign(id);
  if (!camp) return null;
  const board = await getKayBoard(camp.brandId, id);
  if (!board) return null;
  const ids = board.people.map((p) => p.id).concat(board.applicants.map((a) => a.id));
  const known = ids.length
    ? await db.select({ id: CI.id, email: I.email }).from(CI).innerJoin(I, eq(I.id, CI.influencerId)).where(and(eq(CI.campaignId, id), inArray(CI.id, ids)))
    : [];
  const emailOf = new Map(known.map((r) => [r.id, r.email]));
  const onCampaign = new Set(known.map((r) => r.id));
  const last = ids.length
    ? await db.select({ ci: T.campaignInfluencerId, at: sql<Date>`max(${M.receivedAt})` }).from(M).innerJoin(T, eq(T.id, M.threadId)).where(inArray(T.campaignInfluencerId, ids)).groupBy(T.campaignInfluencerId)
    : [];
  const sinceOf = new Map(last.map((r) => [r.ci, r.at instanceof Date ? r.at.toISOString() : new Date(r.at).toISOString()]));
  let people = board.people.filter((p) => onCampaign.has(p.id)).map((p) => personRow(p, emailOf.get(p.id) ?? null, sinceOf.get(p.id) ?? null));
  for (const a of board.applicants) {
    if (!onCampaign.has(a.id)) continue;
    people.push({
      id: a.id, kind: "creator", handle: a.handle.replace(/^@/, ""), email: a.email || null,
      status: "not_contacted", action: "select", drafted: false, turn: "user", since: a.at, next: "Your turn — applied through the form. Decide whether to add them.",
      alert: false, meta: { name: a.name, inbounds: 0 },
    });
  }
  if (staleDays != null && Number.isFinite(staleDays)) {
    const cutoff = Date.now() - staleDays * 86_400_000;
    people = people.filter((p) => p.turn === "them" && p.since != null && new Date(p.since).getTime() <= cutoff);
  }
  const count = (key: "status" | "action" | "turn") => {
    const out: Record<string, number> = {};
    for (const p of people) {
      const value = p[key];
      if (!value) continue;
      out[value] = (out[value] ?? 0) + 1;
    }
    return out;
  };
  const day = brandDay(new Date(), camp.timezone);
  const [sent] = await db.select({
    total: sql<number>`count(*)::int`,
    firstTouch: sql<number>`count(*) filter (where ${M.intent} = 'first_touch')::int`,
    replies: sql<number>`count(*) filter (where ${M.intent} = 'reply')::int`,
  }).from(M).innerJoin(T, eq(T.id, M.threadId)).innerJoin(CI, eq(CI.id, T.campaignInfluencerId)).where(and(eq(CI.campaignId, id), eq(M.direction, "outbound"), gte(M.receivedAt, day.start)));
  const queuedRows = await db.select({ intent: D.intent }).from(D).where(and(eq(D.campaignId, id), eq(D.status, "queued")));
  return {
    campaignId: id,
    campaignStage: camp.stage,
    updatedAt: camp.updatedAt.toISOString(),
    byTurn: { user: 0, them: 0, done: 0, ...count("turn") },
    statusCounts: count("status"),
    actionCounts: count("action"),
    queued: queuedRows.length,
    immediateQueue: queuedRows.filter((r) => r.intent === "reply").length,
    drafting: 0,
    sendsToday: { total: sent?.total ?? 0, firstTouch: sent?.firstTouch ?? 0, replies: sent?.replies ?? 0, firstTouchLimit: camp.daily },
    people,
  };
}

async function findCreator(campaignId: string, who: string) {
  const name = who.trim();
  const handle = name.replace(/^@/, "");
  if (!name) return null;
  const idMatch = UUID.test(name) ? sql`${CI.id} = ${name}::uuid` : sql`false`;
  const [row] = await db.select({
    id: CI.id, name: I.name, handle: I.handle, email: I.email, approval: CI.approvalStatus, contact: CI.contactStatus,
  }).from(CI).innerJoin(I, eq(I.id, CI.influencerId)).where(and(
    eq(CI.campaignId, campaignId),
    sql`(${idMatch} or lower(${I.handle}) = ${handle.toLowerCase()} or lower(coalesce(${I.name}, '')) = ${name.toLowerCase()})`,
  )).limit(1);
  return row ?? null;
}

async function threadOf(ciId: string) {
  const [thread] = await db.select({ id: T.id }).from(T).where(eq(T.campaignInfluencerId, ciId)).limit(1);
  if (!thread) return [];
  return db.select({
    direction: M.direction, at: M.receivedAt, subject: M.subject, body: M.bodyText,
  }).from(M).where(and(eq(M.threadId, thread.id), inArray(M.direction, ["inbound", "outbound"]))).orderBy(asc(M.receivedAt));
}

async function pendingOf(ciId: string) {
  const [draft] = await db.select({
    id: D.id, subject: D.subject, body: D.body, uiGroup: D.uiGroup, status: D.status, intent: D.intent,
  }).from(D).where(and(eq(D.campaignInfluencerId, ciId), eq(D.status, "pending_approval"))).limit(1);
  return draft ?? null;
}

export async function internalCreator(campaignId: string, who: string) {
  const camp = await campaign(campaignId);
  if (!camp) return null;
  const person = await findCreator(campaignId, who);
  if (!person) return { missing: true as const };
  const board = await getKayBoard(camp.brandId, campaignId);
  const card = board?.people.find((p) => p.id === person.id) ?? board?.applicants.find((a) => a.id === person.id);
  const [deal] = await db.select({
    agreementStatus: Deal.agreementStatus, offeredCompensation: Deal.offeredCompensation, negotiatedCompensation: Deal.negotiatedCompensation,
    formSentAt: Deal.formSentAt, formCompletedAt: Deal.formCompletedAt, timelineOk: Deal.timelineOk,
  }).from(Deal).where(eq(Deal.campaignInfluencerId, person.id)).limit(1);
  const [shipment] = await db.select({
    carrier: Ship.carrier, trackingNumber: Ship.trackingNumber, deliveryStatus: Ship.deliveryStatus, deliveredAt: Ship.deliveredAt, address: Ship.address,
  }).from(Ship).where(eq(Ship.campaignInfluencerId, person.id)).limit(1);
  const posts = await db.select({ id: Post.id, platform: Post.platform, status: Post.status, deadline: Post.deadline, postUrl: Post.postUrl }).from(Post).where(eq(Post.campaignInfluencerId, person.id));
  const [payment] = await db.select({ status: Pay.status, amount: Pay.amount }).from(Pay).where(eq(Pay.campaignInfluencerId, person.id)).limit(1);
  const messages = await threadOf(person.id);
  const funnel = card && "funnel" in card ? card.funnel : "not_contacted";
  const action = card && "action" in card ? card.action : card ? "select" : null;
  return {
    person: {
      id: person.id, handle: person.handle, status: funnel, action, turn: turnOf(funnel, action),
      next: card && "next" in card ? card.next : "",
    },
    email: person.email,
    status: funnel,
    statusDetail: card && "detail" in card ? card.detail : null,
    ci: { id: person.id, influencer: { handle: person.handle, name: person.name, email: person.email, platform: null } },
    thread: messages.map((m) => ({ direction: m.direction, receivedAt: m.at.toISOString(), subject: m.subject, bodyText: m.body })),
    pendingDraft: await pendingOf(person.id),
    deal: deal ?? null,
    requirements: null,
    shipment: shipment ?? null,
    posts,
    payment: payment ? { status: payment.status, amount: Number(payment.amount ?? 0) } : null,
  };
}

export async function internalContext(campaignId: string, ciId: string) {
  const got = await internalCreator(campaignId, ciId);
  if (!got || "missing" in got) return got;
  const last = [...got.thread].reverse().find((m) => m.direction === "inbound") ?? null;
  return {
    ciId: got.ci.id,
    context: {
      handle: got.person.handle, email: got.email, status: got.status, turn: got.person.turn, next: got.person.next,
      lastInbound: last ? { at: last.receivedAt, body: last.bodyText } : null,
      pendingDraft: got.pendingDraft, deal: got.deal,
    },
  };
}

export async function internalConversation(campaignId: string, ciId: string) {
  const camp = await campaign(campaignId);
  if (!camp) return null;
  const person = await findCreator(campaignId, ciId);
  if (!person) return { missing: true as const };
  const messages = await threadOf(person.id);
  return {
    ciId: person.id,
    conversation: messages.map((m) => ({ direction: m.direction, at: m.at.toISOString(), subject: m.subject, body: m.body })),
  };
}

function draftOut(row: { id: string; subject: string; body: string; uiGroup: string; status: string; campaignInfluencerId: string; intent: string }) {
  return { id: row.id, subject: row.subject, body: row.body, uiGroup: row.uiGroup, status: row.status, campaignInfluencerId: row.campaignInfluencerId, intent: row.intent };
}

async function readDraft(id: string) {
  const [row] = await db.select({
    id: D.id, subject: D.subject, body: D.body, uiGroup: D.uiGroup, status: D.status, campaignInfluencerId: D.campaignInfluencerId, intent: D.intent,
  }).from(D).where(eq(D.id, id)).limit(1);
  return row ? draftOut(row) : null;
}

export async function internalDrafts(campaignId: string) {
  if (!(await campaign(campaignId))) return null;
  const rows = await db.select({
    id: D.id, subject: D.subject, body: D.body, uiGroup: D.uiGroup, status: D.status, campaignInfluencerId: D.campaignInfluencerId, intent: D.intent, handle: I.handle,
  }).from(D).innerJoin(CI, eq(CI.id, D.campaignInfluencerId)).innerJoin(I, eq(I.id, CI.influencerId)).where(and(eq(D.campaignId, campaignId), eq(D.status, "pending_approval"))).orderBy(desc(D.createdAt));
  return { campaignId, drafts: rows.map((r) => ({ ...draftOut(r), handle: r.handle })) };
}

export async function composeDraft(body: { campaignId?: string; creator?: string; instruction?: string; draftId?: string; thread?: string }) {
  const campaignId = body.campaignId?.trim() ?? "";
  const instruction = body.instruction?.trim() ?? "";
  if (!instruction) return { status: 400, body: miss("instruction is required") };
  if (body.draftId) {
    const current = await readDraft(body.draftId);
    if (!current || current.status !== "pending_approval") return { status: 404, body: miss("That draft is not waiting for approval.") };
    if (campaignId && current && (await db.select({ id: D.campaignId }).from(D).where(eq(D.id, body.draftId)).limit(1))[0]?.id !== campaignId) {
      return { status: 404, body: miss("That draft is not on this campaign.") };
    }
    const saved = await reviseInstructedDraft(body.draftId, instruction);
    if ("error" in saved) return { status: 400, body: miss(saved.error) };
    return { status: 200, body: { action: "updated", draft: await readDraft(saved.id) } };
  }
  if (!(await campaign(campaignId))) return { status: 404, body: miss("Campaign not found") };
  const person = await findCreator(campaignId, body.creator?.trim() ?? "");
  if (!person) return { status: 404, body: miss("That creator is not on this campaign.") };
  const why = await whyFor(person.id, body.thread);
  const saved = await stageInstructedDraft(person.id, instruction, why);
  if ("error" in saved) return { status: 400, body: miss(saved.error) };
  return { status: 200, body: { action: "created", draft: await readDraft(saved.id) } };
}

async function whyFor(ciId: string, thread: string | undefined): Promise<Why> {
  if (thread === "new") return "first";
  const messages = await threadOf(ciId);
  return messages.some((m) => m.direction === "outbound") ? "reply" : "first";
}

export async function exactDraft(body: { campaignId?: string; creator?: string; subject?: string; body?: string; thread?: string }) {
  const campaignId = body.campaignId?.trim() ?? "";
  const subject = body.subject?.trim() ?? "";
  const text = body.body?.trim() ?? "";
  if (!subject || !text) return { status: 400, body: miss("Pass both subject and body.") };
  if (!(await campaign(campaignId))) return { status: 404, body: miss("Campaign not found") };
  const person = await findCreator(campaignId, body.creator?.trim() ?? "");
  if (!person) return { status: 404, body: miss("That creator is not on this campaign.") };
  const waiting = await pendingOf(person.id);
  if (waiting) return { status: 409, body: miss("A draft is already waiting for approval.") };
  const messages = await threadOf(person.id);
  const sent = messages.some((m) => m.direction === "outbound");
  const intent = sent ? "reply" : "first_touch";
  if (intent === "first_touch" && firstTouchHasForm(text)) return { status: 400, body: miss("The first email cannot include the signup form.") };
  const mode = body.thread === "new" || body.thread === "reply" ? body.thread : sent ? "reply" : "new";
  const [row] = await db.insert(D).values({
    campaignId, campaignInfluencerId: person.id, intent, threadMode: mode, subject: subject.slice(0, 200), body: text.slice(0, 20000),
    status: "pending_approval", uiGroup: intent === "first_touch" ? "first_touch" : "general", priority: 1,
  }).returning({ id: D.id });
  return { status: 200, body: { action: "created", draft: await readDraft(row.id) } };
}

export async function exactBatch(body: { campaignId?: string; drafts?: { creator?: string; subject?: string; body?: string; thread?: string }[] }) {
  const drafts = body.drafts ?? [];
  const staged: unknown[] = [];
  const missing: { creator: string; reason: string }[] = [];
  for (const item of drafts) {
    const result = await exactDraft({ campaignId: body.campaignId, creator: item.creator, subject: item.subject, body: item.body, thread: item.thread });
    if (result.status >= 400 && "error" in result.body) missing.push({ creator: item.creator ?? "", reason: result.body.error });
    else if ("draft" in result.body) staged.push({ creator: item.creator, draftId: result.body.draft?.id ?? null, action: result.body.action, draft: result.body.draft });
  }
  return { staged, missing };
}

export async function patchDraft(id: string, body: { campaignId?: string; subject?: string; body?: string; thread?: string }) {
  const [row] = await db.select({ id: D.id, campaignId: D.campaignId, status: D.status }).from(D).where(eq(D.id, id)).limit(1);
  if (!row || (body.campaignId && row.campaignId !== body.campaignId)) return { status: 404, body: miss("That draft is not on this campaign.") };
  if (row.status !== "pending_approval") return { status: 409, body: miss("That draft is not waiting for approval.") };
  const subject = body.subject?.trim();
  const text = body.body?.trim();
  const mode = body.thread === "new" || body.thread === "reply" ? body.thread : undefined;
  await db.update(D).set({
    ...(subject ? { subject: subject.slice(0, 200) } : {}),
    ...(text ? { body: text.slice(0, 20000) } : {}),
    ...(mode ? { threadMode: mode } : {}),
    updatedAt: new Date(),
  }).where(and(eq(D.id, id), eq(D.status, "pending_approval")));
  return { status: 200, body: { draft: await readDraft(id) } };
}

const KINDS = new Set(["follow_up", "content_overdue", "address", "post_pending"]);

export async function listReminders(campaignId: string, query: { status?: string; due?: string; ciId?: string }) {
  if (!(await campaign(campaignId))) return null;
  const status = query.status || "scheduled";
  const rows = await db.select({
    id: R.id, ciId: R.campaignInfluencerId, kind: R.kind, dueAt: R.dueAt, status: R.status, note: R.note,
  }).from(R).where(and(
    eq(R.campaignId, campaignId),
    eq(R.status, status),
    query.ciId && UUID.test(query.ciId) ? eq(R.campaignInfluencerId, query.ciId) : undefined,
    query.due === "1" ? sql`${R.dueAt} <= now()` : undefined,
  )).orderBy(asc(R.dueAt));
  return { reminders: rows.map((r) => ({ ...r, dueAt: r.dueAt.toISOString() })) };
}

export async function scheduleReminder(campaignId: string, body: { ciId?: string; kind?: string; days?: number; dueAt?: string; note?: string; createdBy?: string }) {
  if (!(await campaign(campaignId))) return { status: 404, body: miss("Campaign not found") };
  const ciId = body.ciId?.trim() ?? "";
  const kind = body.kind?.trim() ?? "";
  if (!UUID.test(ciId)) return { status: 400, body: miss("ciId is required") };
  if (!KINDS.has(kind)) return { status: 400, body: miss("kind is not one this campaign schedules") };
  const person = await findCreator(campaignId, ciId);
  if (!person) return { status: 404, body: miss("That creator is not on this campaign.") };
  const dueAt = body.dueAt ? new Date(body.dueAt) : new Date(Date.now() + (Number(body.days ?? 3) || 0) * 86_400_000);
  if (Number.isNaN(dueAt.getTime())) return { status: 400, body: miss("dueAt is not a time") };
  const [have] = await db.select({ id: R.id }).from(R).where(and(eq(R.campaignInfluencerId, ciId), eq(R.kind, kind), eq(R.status, "scheduled"))).limit(1);
  const note = body.note?.trim() || null;
  const row = have
    ? (await db.update(R).set({ dueAt, note, updatedAt: new Date() }).where(eq(R.id, have.id)).returning({ id: R.id, dueAt: R.dueAt, kind: R.kind, status: R.status }))[0]
    : (await db.insert(R).values({ campaignId, campaignInfluencerId: ciId, kind, dueAt, note, createdBy: body.createdBy === "tick" ? "tick" : "agent" }).returning({ id: R.id, dueAt: R.dueAt, kind: R.kind, status: R.status }))[0];
  return { status: 200, body: { reminder: { ...row, ciId, dueAt: row.dueAt.toISOString() } } };
}

export async function patchReminder(campaignId: string, body: { id?: string; action?: string }) {
  const id = body.id?.trim() ?? "";
  if (!UUID.test(id)) return { status: 400, body: miss("id is required") };
  const status = body.action === "fired" ? "fired" : "cancelled";
  const [row] = await db.update(R).set({
    status, ...(status === "fired" ? { firedAt: new Date() } : {}), updatedAt: new Date(),
  }).where(and(eq(R.id, id), eq(R.campaignId, campaignId), eq(R.status, "scheduled"))).returning({ id: R.id, kind: R.kind, status: R.status, dueAt: R.dueAt, ciId: R.campaignInfluencerId });
  if (!row) return { status: 404, body: miss("That reminder is not scheduled.") };
  return { status: 200, body: { reminder: { ...row, dueAt: row.dueAt.toISOString() } } };
}

/** Brand daily cap minus first touches already sent today. Drafts do not spend the day. */
export async function outreachCapacity(campaignId: string) {
  const camp = await campaign(campaignId);
  if (!camp) return null;
  const day = brandDay(new Date(), camp.timezone);
  const [sent] = await db.select({ n: sql<number>`count(*)::int` }).from(M).innerJoin(T, eq(T.id, M.threadId)).innerJoin(CI, eq(CI.id, T.campaignInfluencerId)).innerJoin(C, eq(C.id, CI.campaignId)).where(and(
    eq(C.brandId, camp.brandId), eq(M.direction, "outbound"), eq(M.intent, "first_touch"), gte(M.receivedAt, day.start),
  ));
  const [queued] = await db.select({ n: sql<number>`count(*)::int` }).from(Job).where(and(eq(Job.brandId, camp.brandId), eq(Job.kind, "first_touch"), inArray(Job.status, ["queued", "sending"])));
  const boxes = await db.select({ id: Conn.id }).from(Box).innerJoin(Conn, eq(Conn.id, Box.emailConnectionId)).where(and(eq(Box.brandId, camp.brandId), eq(Conn.status, "connected")));
  const sentToday = sent?.n ?? 0;
  const mailboxRoom = Math.max(0, boxes.length * MAILBOX_DAILY_CAP - sentToday);
  const brandRoom = Math.max(0, camp.daily - sentToday);
  return {
    mailboxes: boxes.length,
    dailyLimitPerMailbox: MAILBOX_DAILY_CAP,
    remainingToday: Math.min(brandRoom, mailboxRoom),
    queuedFirstTouch: queued?.n ?? 0,
    firstTouchSentToday: sentToday,
  };
}

/** Stage first-touch drafts up to today's leftover slots. Does not send. */
export async function outreachNextBatch(campaignId: string) {
  const room = await outreachCapacity(campaignId);
  if (!room) return null;
  const camp = await campaign(campaignId);
  if (!camp || camp.stage !== "live" || room.remainingToday <= 0) return { drafted: 0, batchSize: 0 };
  const waiting = Math.min(BATCH, room.remainingToday);
  const rows = (await db.execute<{ id: string }>(sql`
    select ci.id::text as id
    from campaign_influencers ci
    join campaigns camp on camp.id = ci.campaign_id
    join influencers i on i.id = ci.influencer_id
    where camp.id = ${campaignId}::uuid and camp.agent_on and camp.stage = 'live'
      and coalesce(i.email, '') <> '' and i.email !~* '(@sample\\.kaviar\\.ai|\\.test)$'
      and ci.approval_status = 'approved' and ci.contact_status = 'not_contacted' and ci.applied_at is null
      and not exists (select 1 from outreach_drafts d where d.campaign_influencer_id = ci.id and d.status in ('pending_approval', 'queued'))
      and not exists (select 1 from email_threads t where t.campaign_influencer_id = ci.id)
      and not exists (select 1 from email_optouts o where o.email = lower(trim(i.email)))
    order by ci.created_at
    limit ${waiting}`)).rows;
  let drafted = 0;
  for (const row of rows) {
    const saved = await stageInstructedDraft(row.id, FIRST, "first");
    if (!("error" in saved)) drafted += 1;
  }
  return { drafted, batchSize: rows.length };
}
