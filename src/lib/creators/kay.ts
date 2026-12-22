import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { db, schema } from "../db";
import type { CreatorRow } from "./roster";
import { playbookFor, type OfferKind } from "./form";
import { deriveCreatorOps, type ActionKind, type Funnel, type StatusDetail } from "./status";
import { SEND, type BriefBody, type BriefTerms, type Handle, type SendStatus, type Shot, type UploadStatus } from "./types";
import { snapshotOf, type PostSnapshot } from "../tikhub/read-post";
import { uniqueVideos } from "./post-url";
import { applicant, onCampaign } from "./on";

const C = schema.kayCampaigns;
const B = schema.kayCampaignBriefs;
const I = schema.influencers;
const P = schema.campaignInfluencers;
const D = schema.campaignInfluencerDeals;
const S = schema.shipments;
const Post = schema.contentPosts;
const Sub = schema.campaignFormSubmissions;

export type KayCampaignRow = {
  id: string; title: string; product: string | null; stage: string; creators: number; due: string | null; fee: number | null; budget: number | null;
};

type BriefJson = { name?: string; offer?: string; fee?: number | null; due?: string; weeks?: number; goal?: string };

export async function listKayCampaigns(brandId: string): Promise<KayCampaignRow[]> {
  const rows = await db.select({
    id: C.id, title: C.name, stage: C.stage, updatedAt: C.updatedAt,
    budget: B.budget, productInfo: B.productInfo, timeline: B.timeline, compensation: B.compensation,
  }).from(C).leftJoin(B, eq(B.campaignId, C.id)).where(eq(C.brandId, brandId)).orderBy(desc(C.updatedAt));
  const counts = rows.length
    ? await db.select({ id: P.campaignId, n: sql<number>`count(*)::int` }).from(P).where(sql`${P.campaignId} in (${sql.join(rows.map((r) => sql`${r.id}::uuid`), sql`, `)}) and ${onCampaign}`).groupBy(P.campaignId)
    : [];
  const nOf = new Map(counts.map((c) => [c.id, c.n]));
  return rows.map((r) => {
    const product = (r.productInfo as { name?: string } | null)?.name ?? null;
    const time = r.timeline as { due?: string } | null;
    const pay = r.compensation as { fee?: number | null } | null;
    return { id: r.id, title: r.title, product, stage: r.stage, creators: nOf.get(r.id) ?? 0, due: time?.due ?? null, fee: pay?.fee ?? null, budget: r.budget };
  });
}

/** Studio briefs already attached to a campaign, so the campaign list does not show them twice. */
export async function linkedStudioBriefs(brandId: string): Promise<Set<string>> {
  const rows = await db.select({ id: B.studioBriefId }).from(B).innerJoin(C, eq(C.id, B.campaignId)).where(and(eq(C.brandId, brandId), sql`${B.studioBriefId} is not null`));
  return new Set(rows.flatMap((r) => (r.id ? [r.id] : [])));
}

/** A blank campaign. The name is set now; the product, budget and offer are filled in on the campaign, then it is launched. */
export async function startKayCampaign(brandId: string, memberId: string | null, name: string): Promise<string> {
  const id = randomUUID();
  await db.insert(C).values({ id, brandId, createdBy: memberId, name: name.trim().slice(0, 80), stage: "draft", playbook: "product_seeding" });
  await db.insert(B).values({
    campaignId: id, objective: "videos", budget: null, productInfo: { name: "" }, timeline: { weeks: 4 }, compensation: {}, intake: {}, ready: false,
  });
  return id;
}

/** Removes the campaign only when the typed name is the campaign's name. */
export async function deleteKayCampaign(brandId: string, campaignId: string, name: string): Promise<"ok" | "missing" | "name"> {
  const [c] = await db.select({ id: C.id, name: C.name }).from(C).where(and(eq(C.id, campaignId), eq(C.brandId, brandId))).limit(1);
  if (!c) return "missing";
  if (c.name.trim() !== name.trim()) return "name";
  await db.delete(C).where(eq(C.id, campaignId));
  return "ok";
}

export async function saveKaySetup(brandId: string, campaignId: string, v: { name: string; product: string; goal: string; budget: number | null; weeks: number; offer: OfferKind | ""; fee: number | null }): Promise<boolean> {
  const [c] = await db.select({ id: C.id }).from(C).where(and(eq(C.id, campaignId), eq(C.brandId, brandId))).limit(1);
  if (!c || !v.name.trim()) return false;
  const due = new Date();
  due.setUTCDate(due.getUTCDate() + v.weeks * 7);
  const offer = v.offer || null;
  const [current] = await db.select({ productInfo: B.productInfo, intake: B.intake }).from(B).where(eq(B.campaignId, campaignId)).limit(1);
  const kept = (current?.productInfo as { name?: string } | null)?.name ?? "";
  const product = v.product.trim() || kept;
  const prev = current?.intake && typeof current.intake === "object" ? current.intake as Record<string, unknown> : {};
  await db.update(C).set({ name: v.name.trim().slice(0, 80), ...(offer ? { playbook: playbookFor(offer) } : {}), updatedAt: new Date() }).where(eq(C.id, campaignId));
  await db.update(B).set({
    objective: v.goal,
    budget: v.budget,
    ...(v.product.trim() ? { productInfo: { name: v.product.trim().slice(0, 120) } } : {}),
    timeline: { due: due.toISOString().slice(0, 10), weeks: v.weeks },
    compensation: offer ? { fee: offer === "gifted" ? null : v.fee, offer } : {},
    intake: { ...prev, product, objective: v.goal, budget: v.budget, weeks: v.weeks, offer, fee: v.fee },
    updatedAt: new Date(),
  }).where(eq(B.campaignId, campaignId));
  return true;
}

/** Portal creators already placed on this campaign, so a brief assigned later still reaches them. */
export async function creatorIdsOnCampaign(campaignId: string): Promise<string[]> {
  const CR = schema.creators;
  const rows = await db.select({ email: I.email }).from(P).innerJoin(I, eq(I.id, P.influencerId)).where(and(eq(P.campaignId, campaignId), onCampaign));
  const emails = [...new Set(rows.map((r) => (r.email ?? "").trim().toLowerCase()).filter(Boolean))];
  if (!emails.length) return [];
  const people = await db.select({ id: CR.id, email: CR.email }).from(CR).where(inArray(sql`lower(${CR.email})`, emails));
  return people.map((p) => p.id);
}

/** Live only after the form, the creator brief, the first emails, and at least one creator are in place. Launch queues those emails. */
export async function launchKayCampaign(brandId: string, campaignId: string, memberId: string): Promise<{ ok: true } | { error: string }> {
  const [row] = await db.select({ id: C.id, ready: B.ready, briefId: B.studioBriefId, productInfo: B.productInfo, budget: B.budget, compensation: B.compensation, agreements: C.agreements }).from(C).leftJoin(B, eq(B.campaignId, C.id)).where(and(eq(C.id, campaignId), eq(C.brandId, brandId))).limit(1);
  if (!row) return { error: "That campaign isn’t on this brand." };
  const product = (row.productInfo as { name?: string } | null)?.name?.trim() ?? "";
  const offer = (row.compensation as { offer?: string } | null)?.offer ?? "";
  if (!product || !(Number(row.budget) > 0) || !offer || !row.ready) return { error: "Save the campaign brief and confirm it to open the form." };
  if (!(row.agreements ?? []).some((a) => !a.area && a.title.trim() && a.body.trim())) return { error: "Write the usage rights creators agree to before this opens." };
  if (!row.briefId) return { error: "Assign a creator brief, or make one." };
  const [n] = await db.select({ n: sql<number>`count(*)::int` }).from(P).where(and(eq(P.campaignId, campaignId), onCampaign));
  if (!n?.n) return { error: "Find at least one creator and assign them." };
  const { firstTouchesReady, mailboxReady, reachableCreators, startLaunchMail } = await import("./launch-mail");
  if (!(await reachableCreators(campaignId))) return { error: "Add an email for at least one creator." };
  if (!(await firstTouchesReady(campaignId))) return { error: "Write the first email and read it before this opens." };
  const { prepareFirstTouches } = await import("./launch-mail");
  await prepareFirstTouches(campaignId);
  if (!(await mailboxReady(brandId))) return { error: "Connect a Gmail address for this brand under Mail first." };
  await db.update(C).set({ stage: "live", updatedAt: new Date() }).where(eq(C.id, campaignId));
  try { await startLaunchMail(brandId, campaignId, memberId); }
  catch (e) { console.error("[launch mail]", e instanceof Error ? e.message : e); }
  return { ok: true };
}

export async function createKayCampaign(brandId: string, memberId: string, v: { name: string; product: string; goal: string; budget: number; weeks: number; offer: OfferKind; fee: number | null }): Promise<string> {
  const id = randomUUID();
  const due = new Date();
  due.setUTCDate(due.getUTCDate() + v.weeks * 7);
  const intake = { product: v.product, objective: v.goal, budget: v.budget, weeks: v.weeks, offer: v.offer, fee: v.fee };
  await db.insert(C).values({ id, brandId, createdBy: memberId, name: v.name, playbook: playbookFor(v.offer) });
  await db.insert(B).values({
    campaignId: id,
    objective: v.goal,
    budget: v.budget,
    productInfo: { name: v.product },
    timeline: { due: due.toISOString().slice(0, 10), weeks: v.weeks },
    compensation: { fee: v.fee, offer: v.offer } satisfies BriefJson,
    intake,
    ready: false,
  });
  return id;
}

export type BoardPerson = {
  id: string; name: string; handle: string; followers: string; fee: string; status: string; tone: "" | "green" | "amber" | "red" | "blue";
  lane: "outreach" | "contract" | "seed" | "review" | null;
  funnel: Funnel; detail: StatusDetail | null; sentence: string; action: ActionKind | null; rowLabel: string; next: string; inbounds: number;
  /** Approved first email waiting for the first-touch queue. The mail has not left yet. */
  queued: boolean;
  /** Approved reply waiting for the reply queue. The mail has not left yet. */
  replyQueued: boolean;
  /** A draft is waiting for a person to approve it. */
  drafted: boolean;
  /** Where their product goes, for the person shipping it. */
  address: string | null;
};
/** Someone who applied through the open form and is waiting for a yes or no. */
export type Applicant = { id: string; name: string; handle: string; email: string; at: string | null; timelineOk: boolean | null; note: string | null };
export type BoardDraft = { id: string; personId: string; name: string; handle: string; group: string; intent: string; subject: string; preview: string };
export type KayBoard = {
  id: string; title: string; stage: string; product: string | null; goal: string; offer: string; due: string | null; fee: number | null; budget: number | null; ships: boolean;
  people: BoardPerson[];
  drafts: BoardDraft[];
  /** First emails approved and waiting to leave. */
  queued: number;
  /** Replies approved and waiting to leave. */
  replyQueued: number;
  applicants: Applicant[];
  /** Whether the agent may write drafts here. It never sends either way. */
  agentOn: boolean;
  /** The Creative Studio brief this campaign runs. Its videos show on the board. */
  brief: CampaignBriefView | null;
  uploads: CampaignUpload[];
  /** Every creator assigned to the campaign, and the live post — its video and last read counts — when they posted one. */
  posts: { id: string; postId: string | null; creator: string; handle: string; url: string | null; stat: PostSnapshot | null }[];
};

const followers = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, "")}K` : String(n));
const M = schema.emailMessages;
const Thread = schema.emailThreads;
const Draft = schema.outreachDrafts;
const Job = schema.outreachSendJobs;
const Pay = schema.creatorPayments;

/** The brief a launched campaign shows on its Creator brief tab. Read-only; editing stays on the brief page. */
export type CampaignBriefView = {
  id: string; title: string; product: string | null; goal: string; angle: string; keep: string[]; hooks: string[];
  shots: Shot[]; dos: string[]; donts: string[]; deliverables: { label: string; seconds: number; ratio: string }[];
  raw: boolean; caption: string; fee: number | null; due: string | null; usage: BriefTerms["usage"]; usageDays: number | null; ships: boolean;
};
export type CampaignUpload = { id: string; creator: string; name: string; label: string; status: UploadStatus; mime: string };

const lines = (rows: string[] | undefined) => (rows ?? []).map((s) => s.trim()).filter(Boolean);

const laneOf = (funnel: Funnel): BoardPerson["lane"] =>
  funnel === "closed" ? null : funnel === "posted" || funnel === "completed" ? "review" : funnel === "shipped" || funnel === "delivered" ? "seed" : funnel === "accepted" ? "contract" : "outreach";
const toneOf = (funnel: Funnel, action: ActionKind | null): BoardPerson["tone"] =>
  action ? "amber" : funnel === "completed" || funnel === "posted" ? "green" : funnel === "closed" ? "red" : funnel === "accepted" ? "blue" : "";

export async function getKayBoard(brandId: string, id: string): Promise<KayBoard | null> {
  const [row] = await db.select({
    id: C.id, title: C.name, stage: C.stage, budget: B.budget, productInfo: B.productInfo, timeline: B.timeline, compensation: B.compensation, objective: B.objective, playbook: C.playbook, briefId: B.studioBriefId, agentOn: C.agentOn,
  }).from(C).leftJoin(B, eq(B.campaignId, C.id)).where(and(eq(C.id, id), eq(C.brandId, brandId))).limit(1);
  if (!row) return null;
  const people = await db.select({
    id: P.id, approval: P.approvalStatus, contact: P.contactStatus, appliedAt: P.appliedAt,
    handle: I.handle, name: I.name, email: I.email, followers: I.followers,
    agreement: D.agreementStatus, formCompletedAt: D.formCompletedAt,
    tracking: S.trackingNumber, carrier: S.carrier, delivery: S.deliveryStatus, deliveredAt: S.deliveredAt, address: S.address,
    payStatus: Pay.status, payAmount: Pay.amount,
  }).from(P).innerJoin(I, eq(I.id, P.influencerId)).leftJoin(D, eq(D.campaignInfluencerId, P.id)).leftJoin(S, eq(S.campaignInfluencerId, P.id)).leftJoin(Pay, eq(Pay.campaignInfluencerId, P.id)).where(and(eq(P.campaignId, id), sql`not ${applicant}`));
  const ids = people.map((p) => p.id);
  const applied = await db.select({ id: P.id, name: I.name, handle: I.handle, email: I.email, at: P.appliedAt, timelineOk: Sub.timelineOk, note: Sub.timelineNote })
    .from(P).innerJoin(I, eq(I.id, P.influencerId)).leftJoin(Sub, eq(Sub.campaignInfluencerId, P.id)).where(and(eq(P.campaignId, id), applicant)).orderBy(asc(P.appliedAt));
  const posts = ids.length ? await db.select({ id: Post.id, ci: Post.campaignInfluencerId, status: Post.status, deadline: Post.deadline, url: Post.postUrl, snapshot: Post.engagementSnapshot }).from(Post).where(inArray(Post.campaignInfluencerId, ids)) : [];
  const mail = ids.length ? await db.select({
    ci: Thread.campaignInfluencerId, direction: M.direction, at: M.receivedAt,
    body: sql<string>`case when ${M.direction} = 'inbound' then left(${M.bodyText}, 2000) else '' end`,
  }).from(M).innerJoin(Thread, eq(Thread.id, M.threadId)).where(and(inArray(Thread.campaignInfluencerId, ids), inArray(M.direction, ["inbound", "outbound"]))).orderBy(asc(M.receivedAt)) : [];
  const drafts = await db.select({
    id: Draft.id, personId: Draft.campaignInfluencerId, group: Draft.uiGroup, subject: Draft.subject, body: Draft.body,
    mode: Draft.threadMode, at: Draft.createdAt, focus: Draft.focusKeys, status: Draft.status, intent: Draft.intent,
  }).from(Draft).where(and(eq(Draft.campaignId, id), inArray(Draft.status, ["pending_approval", "queued"])));
  const waiting = drafts.filter((d) => d.status === "pending_approval");
  const queuedOf = new Set(drafts.filter((d) => d.status === "queued" && d.intent === "first_touch").map((d) => d.personId));
  const replyQueuedOf = new Set(drafts.filter((d) => d.status === "queued" && d.intent === "reply").map((d) => d.personId));
  const queuedDrafts = drafts.filter((d) => d.status === "queued");
  const holds = queuedDrafts.length
    ? await db.select({ draftId: Job.draftId, defer: Job.deferReason }).from(Job).where(inArray(Job.draftId, queuedDrafts.map((d) => d.id)))
    : [];
  const holdsMap = new Map(holds.map((j) => [j.draftId, j.defer]));
  const holdOf = new Map(queuedDrafts.map((d) => [`${d.personId}:${d.intent}`, holdsMap.get(d.id) ?? null]));
  const waitLine = (personId: string, intent: "first_touch" | "reply", fallback: string) => {
    const why = holdOf.get(`${personId}:${intent}`);
    if (why === "creator_cooldown") return "Queued · this creator was written today";
    if (why === "mailbox_cooldown") return "Queued · waiting for the send interval";
    if (why === "brand_quota" || why === "mailbox_quota") return "Queued · today's send limit is reached";
    if (why === "gmail_rate_limit") return "Queued · Gmail asked us to wait";
    return fallback;
  };
  const today = new Date().toISOString().slice(0, 10);
  const postsOf = new Map<string, { status: string; overdue: boolean; deadline: string | null }[]>();
  for (const post of posts) {
    const deadline = post.deadline;
    const list = postsOf.get(post.ci) ?? [];
    list.push({ status: post.status, deadline, overdue: Boolean(deadline && deadline < today && post.status !== "posted") });
    postsOf.set(post.ci, list);
  }
  const mailOf = new Map<string, { direction: "inbound" | "outbound"; at: Date; body: string }[]>();
  for (const line of mail) {
    const list = mailOf.get(line.ci) ?? [];
    list.push({ direction: line.direction === "inbound" ? "inbound" : "outbound", at: line.at, body: line.body });
    mailOf.set(line.ci, list);
  }
  const draftOf = new Map(waiting.map((d) => [d.personId, d]));
  const pay = row.compensation as { fee?: number | null; offer?: string } | null;
  const time = row.timeline as { due?: string } | null;
  const fee = pay?.fee ?? null;
  const usd = (n: number | null) => (n == null ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n));
  const ships = row.playbook !== "paid_direct" && row.playbook !== "affiliate";
  const named = new Map(people.map((p) => [p.id, p]));
  const studio = row.briefId ? await studioSide(brandId, row.briefId, usd) : null;
  // The same person can be on the campaign and in their portal. They stay one row, and a brief invite is not a campaign send.
  const sideOf = new Map((studio?.people ?? []).map((p) => [p.email, p])), mailOfPerson = (e: string | null) => (e ?? "").trim().toLowerCase();
  return {
    id: row.id, title: row.title, stage: row.stage, product: (row.productInfo as { name?: string } | null)?.name ?? null,
    goal: row.objective ?? "", offer: pay?.offer ?? row.playbook, due: time?.due ?? null, fee, budget: row.budget, ships,
    people: people.map((p) => {
      const pending = draftOf.get(p.id);
      const ops = deriveCreatorOps({
        approval: p.approval, contact: p.contact, appliedAt: p.appliedAt, thread: mailOf.get(p.id) ?? [],
        pending: pending ? { uiGroup: pending.group, threadMode: pending.mode, createdAt: pending.at, focusKeys: pending.focus ?? [] } : null,
        deal: p.agreement ? { agreementStatus: p.agreement, formCompletedAt: p.formCompletedAt } : null,
        shipment: p.delivery || p.tracking || p.address ? { trackingNumber: p.tracking, carrier: p.carrier, deliveryStatus: p.delivery ?? "pending", deliveredAt: p.deliveredAt, address: p.address } : null,
        posts: postsOf.get(p.id) ?? [],
        payment: p.payStatus ? { status: p.payStatus, amount: Number(p.payAmount ?? 0) } : null,
        ships,
      });
      const queued = queuedOf.has(p.id) && ops.funnel === "not_contacted";
      const replyQueued = replyQueuedOf.has(p.id);
      const drafted = Boolean(pending);
      const held = queued || replyQueued;
      return ahead({
        id: p.id, name: p.name || p.handle, handle: `@${p.handle}`, followers: followers(p.followers), fee: usd(fee),
        status: drafted ? (pending?.intent === "first_touch" ? "Approve send" : "Review email") : held ? "Queued" : ops.rowLabel,
        tone: drafted || held ? "amber" : toneOf(ops.funnel, ops.action), lane: laneOf(ops.funnel),
        funnel: ops.funnel, detail: ops.detail,
        sentence: drafted ? (pending?.intent === "first_touch" ? "First email drafted · waiting for approval" : "Reply drafted · waiting for approval") : queued ? waitLine(p.id, "first_touch", "Queued · waiting to send") : replyQueued ? waitLine(p.id, "reply", "Queued · reply waiting to send") : ops.sentence,
        action: drafted ? (pending?.intent === "first_touch" ? "send_outreach" : "review_reply") : held ? null : ops.action,
        rowLabel: drafted ? (pending?.intent === "first_touch" ? "Approve send" : "Review email") : held ? "Queued" : ops.rowLabel,
        next: drafted ? "Your turn — review this email and decide whether to send it." : queued ? "Waiting — this first email is queued to send." : replyQueued ? "Waiting — this reply is queued to send." : ops.next,
        inbounds: (mailOf.get(p.id) ?? []).filter((m) => m.direction === "inbound").length,
        queued, replyQueued, drafted, address: (p.address as { line?: string } | null)?.line?.trim() || null,
      }, sideOf.get(mailOfPerson(p.email)));
    }),
    applicants: applied.map((a) => ({ id: a.id, name: a.name || a.handle, handle: `@${a.handle}`, email: a.email ?? "", at: a.at?.toISOString() ?? null, timelineOk: a.timelineOk, note: a.note })),
    agentOn: row.agentOn,
    queued: queuedOf.size,
    replyQueued: replyQueuedOf.size,
    drafts: waiting.map((d) => {
      const who = named.get(d.personId);
      return { id: d.id, personId: d.personId, name: who?.name || who?.handle || "Creator", handle: who ? `@${who.handle}` : "", group: d.group, intent: d.intent, subject: d.subject, preview: d.body.replace(/\s+/g, " ").trim().slice(0, 140) };
    }),
    brief: studio?.brief ?? null,
    uploads: studio?.uploads ?? [],
    posts: people.flatMap((p): KayBoard["posts"] => {
      const mine = uniqueVideos(posts.filter((post) => post.ci === p.id && post.url), (post) => post.url);
      const who = { creator: p.name || p.handle, handle: `@${p.handle}` };
      if (!mine.length) return [{ id: p.id, postId: null, ...who, url: null, stat: null }];
      return mine.map((post) => ({ id: post.id, postId: post.id, ...who, url: post.url, stat: snapshotOf(post.snapshot) }));
    }),
  };
}

const FAR: Record<Funnel, number> = { closed: -1, not_contacted: 0, awaiting_reply: 1, accepted: 2, shipped: 3, delivered: 4, posted: 5, completed: 6 };
/** Their campaign row, moved on when the portal is further along. A brief invite stays behind campaign mail. */
function ahead(p: BoardPerson, side: BoardPerson | undefined): BoardPerson {
  if (!side || p.funnel === "closed") return p;
  const saidNo = side.funnel === "closed" && FAR[p.funnel] < FAR.accepted; // turned the brief down in their portal
  if (!saidNo && (FAR[side.funnel] < FAR.accepted || FAR[side.funnel] <= FAR[p.funnel])) return p;
  if (p.drafted && p.funnel !== "not_contacted") return { ...p, funnel: side.funnel, lane: side.lane };
  const action = p.action === "review_reply" ? p.action : null;
  return { ...p, funnel: side.funnel, status: side.status, tone: side.tone, lane: side.lane, sentence: `${side.status} in their portal`, action, next: action ? p.next : "" };
}

const BR = schema.creatorBriefs, SD = schema.creatorSends, CR = schema.creators, UP = schema.creatorUploads;
/** The brief a campaign runs: the creators it was sent to, placed in the same four lanes, and the videos they sent in. */
async function studioSide(brandId: string, briefId: string, usd: (n: number | null) => string): Promise<Pick<KayBoard, "uploads"> & { people: (BoardPerson & { email: string })[] } & { brief: NonNullable<KayBoard["brief"]> } | null> {
  const [b] = await db.select({ id: BR.id, title: BR.title, body: BR.body, terms: BR.terms }).from(BR).where(and(eq(BR.id, briefId), eq(BR.brandId, brandId))).limit(1);
  if (!b) return null;
  const body = b.body as BriefBody, terms = b.terms as BriefTerms;
  const sends = await db.select({ id: SD.id, status: SD.status, fee: SD.fee, shipping: SD.shipping, agreement: SD.agreement, name: CR.name, email: CR.email, handles: CR.handles }).from(SD).innerJoin(CR, eq(CR.id, SD.creatorId)).where(and(eq(SD.briefId, briefId), eq(CR.isSample, false)));
  const ups = sends.length
    ? await db.select({ id: UP.id, sendId: UP.sendId, slot: UP.slot, name: UP.name, mime: UP.mime, status: UP.status }).from(UP).where(sql`${UP.sendId} in (${sql.join(sends.map((s) => sql`${s.id}::uuid`), sql`, `)})`).orderBy(desc(UP.createdAt))
    : [];
  const seen = new Set<string>();
  const latest = ups.filter((u) => { const k = `${u.sendId}:${u.slot}`; if (seen.has(k)) return false; seen.add(k); return true; });
  // Accepted: waiting on a signature first, then on the product until it arrives, then on the video.
  const laneOf = (s: SendStatus, signed: boolean, delivered: boolean): BoardPerson["lane"] => (s === "declined" ? null : s === "sent" || s === "opened" ? "outreach" : s === "accepted" ? (!signed ? "contract" : terms.ships && !delivered ? "seed" : "review") : "review");
  return {
    brief: {
      id: b.id, title: b.title, product: body.product?.name ?? null, goal: (body.goal ?? "").trim(), angle: (body.angle ?? "").trim(),
      keep: lines(body.keep), hooks: lines(body.hooks),
      shots: (body.shots ?? []).filter((s) => s.scene.trim() || s.see.trim() || s.say.trim() || s.text.trim()),
      dos: lines(body.dos), donts: lines(body.donts),
      deliverables: (body.deliverables ?? []).filter((d) => d.label.trim()).map((d) => ({ label: d.label.trim(), seconds: d.seconds, ratio: d.ratio })),
      raw: Boolean(body.raw), caption: (body.caption ?? "").trim(), fee: terms.fee, due: terms.due, usage: terms.usage, usageDays: terms.usageDays, ships: terms.ships,
    },
    people: sends.map((s) => {
      const top = [...(s.handles as Handle[])].sort((x, y) => (y.followers ?? 0) - (x.followers ?? 0))[0];
      const funnel: Funnel = s.status === "declined" ? "closed" : s.status === "sent" || s.status === "opened" ? "awaiting_reply" : s.status === "accepted" ? "accepted" : "posted";
      return {
        id: s.id, email: s.email.trim().toLowerCase(), address: null, name: s.name, handle: top ? `@${top.handle}` : s.email, followers: top?.followers != null ? followers(top.followers) : "—", fee: usd(s.fee ?? terms.fee),
        status: SEND[s.status].label, tone: SEND[s.status].tone, lane: laneOf(s.status, Boolean(s.agreement), s.shipping?.status === "delivered"),
        funnel, detail: null, sentence: "", action: null, rowLabel: SEND[s.status].label, next: "", inbounds: 0, queued: false, replyQueued: false, drafted: false,
      };
    }),
    uploads: latest.map((u) => ({
      id: u.id, creator: sends.find((s) => s.id === u.sendId)?.name ?? "", name: u.name,
      label: u.slot < 0 ? "Raw footage" : body.deliverables[u.slot]?.label ?? u.name, status: u.status, mime: u.mime,
    })),
  };
}

export type AssignableCampaign = { id: string; title: string; product: string | null; briefId: string | null; briefTitle: string | null; on: boolean };

/** This brand's creator campaigns, and whether this person is already on each one. */
export async function assignableCampaigns(brandId: string, creatorId: string | null): Promise<AssignableCampaign[]> {
  const BR = schema.creatorBriefs, SD = schema.creatorSends, CR = schema.creators;
  const rows = await db.select({ id: C.id, title: C.name, productInfo: B.productInfo, briefId: B.studioBriefId, briefTitle: BR.title })
    .from(C).leftJoin(B, eq(B.campaignId, C.id)).leftJoin(BR, eq(BR.id, B.studioBriefId)).where(eq(C.brandId, brandId)).orderBy(desc(C.updatedAt));
  const onCampaign = new Set<string>(), onBrief = new Set<string>();
  if (creatorId) {
    const [person] = await db.select({ email: CR.email }).from(CR).where(eq(CR.id, creatorId)).limit(1);
    if (person) {
      const memberships = await db.select({ id: P.campaignId }).from(P).innerJoin(I, eq(I.id, P.influencerId))
        .where(and(sql`lower(${I.email}) = ${person.email.trim().toLowerCase()}`, sql`${P.approvalStatus} <> 'dropped'`, sql`${P.contactStatus} <> 'declined'`));
      for (const m of memberships) onCampaign.add(m.id);
    }
    const sends = await db.select({ briefId: SD.briefId }).from(SD).where(eq(SD.creatorId, creatorId));
    for (const s of sends) onBrief.add(s.briefId);
  }
  return rows.map((r) => ({
    id: r.id, title: r.title, product: (r.productInfo as { name?: string } | null)?.name ?? null, briefId: r.briefId, briefTitle: r.briefTitle,
    on: onCampaign.has(r.id) || Boolean(r.briefId && onBrief.has(r.briefId)),
  }));
}

/**
 * Put a portal creator on a campaign. Returns the campaign's brief when one is assigned, so the caller can send it.
 * The creator then sees that campaign, and the brief inside it.
 */
export async function placeOnCampaign(brandId: string, campaignId: string, creatorId: string): Promise<{ briefId: string | null } | { error: string }> {
  const [camp] = await db.select({ id: C.id, briefId: B.studioBriefId }).from(C).leftJoin(B, eq(B.campaignId, C.id)).where(and(eq(C.id, campaignId), eq(C.brandId, brandId))).limit(1);
  if (!camp) return { error: "That campaign isn’t on this brand." };
  const CR = schema.creators;
  const [person] = await db.select({ id: CR.id, name: CR.name, email: CR.email, handles: CR.handles }).from(CR).where(eq(CR.id, creatorId)).limit(1);
  if (!person) return { error: "That creator isn’t on the list." };
  const handle = (person.handles as Handle[]).find((h) => h.handle.trim());
  if (!handle) return { error: "This creator has no handle to assign." };
  const platform = handle.platform || "instagram";
  const name = handle.handle.replace(/^@/, "");
  const [have] = await db.select({ id: I.id }).from(I).where(and(eq(I.platform, platform), eq(I.handle, name))).limit(1);
  let influencerId = have?.id;
  if (!influencerId) {
    const [made] = await db.insert(I).values({ handle: name, platform, name: person.name, email: person.email, followers: handle.followers ?? 0 }).onConflictDoNothing({ target: [I.platform, I.handle] }).returning({ id: I.id });
    influencerId = made?.id ?? (await db.select({ id: I.id }).from(I).where(and(eq(I.platform, platform), eq(I.handle, name))).limit(1))[0]?.id;
  }
  if (!influencerId) return { error: "That creator couldn’t be assigned." };
  await db.insert(P).values({ campaignId, influencerId, approvalStatus: "approved" }).onConflictDoNothing({ target: [P.campaignId, P.influencerId] });
  await db.update(P).set({ approvalStatus: "approved", updatedAt: new Date() }).where(and(eq(P.campaignId, campaignId), eq(P.influencerId, influencerId)));
  return { briefId: camp.briefId };
}

/** Give a campaign its brief, or take it off (null). Both must belong to the brand. */
export async function assignBrief(brandId: string, campaignId: string, briefId: string | null): Promise<boolean> {
  const [c] = await db.select({ id: C.id }).from(C).where(and(eq(C.id, campaignId), eq(C.brandId, brandId))).limit(1);
  if (!c) return false;
  if (briefId) { const [b] = await db.select({ id: BR.id }).from(BR).where(and(eq(BR.id, briefId), eq(BR.brandId, brandId))).limit(1); if (!b) return false; }
  await db.update(B).set({ studioBriefId: briefId, updatedAt: new Date() }).where(eq(B.campaignId, campaignId));
  await db.update(C).set({ updatedAt: new Date() }).where(eq(C.id, campaignId));
  return true;
}

/** Add one roster row per handle. The pool lists these rows. */
export async function addInfluencer(v: { name: string; email: string; niche: string | null; country: string | null; handles: { platform: string; handle: string }[] }): Promise<{ id: string } | { error: string }> {
  const handles = v.handles.filter((h) => h.handle);
  if (!handles.length) return { error: "Add an Instagram or TikTok handle." };
  try {
    const rows = await db.insert(I).values(handles.map((h) => ({
      handle: h.handle, platform: h.platform, name: v.name, email: v.email, followers: 0,
      niche: v.niche ? [v.niche] : null, locationCountry: v.country,
    }))).returning({ id: I.id });
    const id = rows[0]?.id;
    return id ? { id } : { error: "That creator couldn’t be added." };
  } catch (e) {
    const code = (e as { code?: string; cause?: { code?: string } }).code ?? (e as { cause?: { code?: string } }).cause?.code;
    if (code === "23505") return { error: "That handle is already on the list." };
    throw e;
  }
}

/** The Kay roster, biggest accounts first. */
export async function listInfluencers(limit = 10000): Promise<CreatorRow[]> {
  const rows = await db.select({
    id: I.id, handle: I.handle, platform: I.platform, name: I.name, email: I.email, followers: I.followers, niche: I.niche, country: I.locationCountry,
  }).from(I).where(notInArray(I.platform, ["applied", "test"])).orderBy(desc(I.followers)).limit(limit);
  return rows.map((r) => ({
    id: r.id, name: r.name || r.handle, email: r.email || "", niche: r.niche?.[0] ?? r.platform, country: r.country,
    handles: [{ platform: r.platform, handle: r.handle, followers: r.followers }] satisfies Handle[],
    rate: null, address: null, sample: false, invited: false, applied: false, seenAt: null, active: 0, approved: 0,
  }));
}

/** Let the agent write drafts on this campaign, or stop it. */
export async function setAgent(brandId: string, campaignId: string, on: boolean): Promise<boolean> {
  return (await db.update(C).set({ agentOn: on, updatedAt: new Date() }).where(and(eq(C.id, campaignId), eq(C.brandId, brandId))).returning({ id: C.id })).length > 0;
}
