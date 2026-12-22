import "server-only";
import { env } from "../env";
import { randomBytes } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { aiReady } from "../ai/client";
import { db, schema } from "../db";
import { gmailCanRead } from "../mail/gmail";
import { syncMailbox } from "../mail/inbound";
import { newMessageId, postGmail } from "../mail/mime";
import { drainMailQueue } from "../mail/queue";
import { fetchGmailThread, findByMessageId } from "../mail/read";
import { isAllowedTestCreatorEmail, testRecipientsOnly } from "../mail/testRecipients";
import { gmailAccess } from "../mail/tokens";
import { runDraftAgent } from "./agent";
import { runAgentTick } from "./hermes-tick";
import { confirmCampaignBrief } from "./form";
import type { InboundRead } from "./inbound-read";
import { createKayCampaign, getKayBoard } from "./kay";
import { approveDraft } from "./workflow";

/**
 * Four conversations, with real mail between two mailboxes we own: one plays the brand, the other plays the creator. Each run makes its
 * own campaign on its own brand, so no brand's data is touched and nothing from an earlier run is in the way. The person who starts it
 * approves the emails by starting it; the agent only writes them.
 */
const C = schema.emailConnections, B = schema.brands, CI = schema.campaignInfluencers, D = schema.outreachDrafts, V = schema.creatorEvents, M = schema.emailMessages, T = schema.emailThreads;
const SLUG = "outreach-test";

export const SCENARIOS = {
  accepted: { say: ["Hi! Sounds great, count me in!"], reads: ["accepted"], funnel: "awaiting_reply", drafts: 1, sends: 2, link: true },
  negotiation: { say: ["Hi, this looks fun. My rate is $300 per video, could that work?"], reads: ["counter"], funnel: "awaiting_reply", drafts: 1, sends: 2, link: true },
  declined: { say: ["Thanks for thinking of me, but I'm not interested this time."], reads: ["declined"], funnel: "closed", drafts: 0, sends: 1, link: false },
  silent: { say: [], reads: [], funnel: "awaiting_reply", drafts: 0, sends: 1, link: false },
} as const satisfies Record<string, { say: readonly string[]; reads: readonly InboundRead[]; funnel: string; drafts: number; sends: number; link: boolean }>;
export type Scenario = keyof typeof SCENARIOS;
export type SimLine = { scenario: Scenario; check: string; ok: boolean; got: string };
export type SimReport = { campaignId: string; campaign: string; lines: SimLine[]; ok: boolean };
type Setup = { from: string; to: string; as: string };

/** What is missing before a run can start. Empty when it is ready. Reads only. */
export async function simProblems(v: Setup): Promise<string[]> {
  const out: string[] = [], boxes = await db.select({ email: C.email, status: C.status, scope: C.scope }).from(C), emails = [v.from, v.to].map((e) => e.trim().toLowerCase());
  if (emails[0] === emails[1]) out.push("Use two different mailboxes.");
  if (testRecipientsOnly() && !isAllowedTestCreatorEmail(emails[1])) {
    out.push(`${emails[1]} is not an owned test inbox — use sun@kaviarproject.com or jlee@kaviarproject.com`);
  }
  for (const e of emails) {
    const box = boxes.find((b) => b.email.toLowerCase() === e);
    if (!box) out.push(`${e} is not connected. Connect it under Mail.`);
    else if (box.status !== "connected") out.push(`${e} needs to be connected again.`);
    else if (!gmailCanRead(box.scope)) out.push(`${e} can't read mail. Connect it again and allow reading.`);
  }
  const [who] = await db.select({ role: schema.members.role }).from(schema.members).where(sql`lower(${schema.members.email}) = ${v.as.trim().toLowerCase()}`).limit(1);
  if (!who || !["owner", "operator"].includes(who.role)) out.push(`${v.as || "Nobody"} is not on the team. The run needs a person who approves its emails.`);
  if (!aiReady()) out.push("The AI key is missing, so the agent can't write.");
  return out;
}

const tagged = (email: string, tag: string) => email.trim().toLowerCase().replace("@", `+${tag}@`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<X>(find: () => Promise<X | null>, ms: number, every: number): Promise<X | null> {
  for (const end = Date.now() + ms; ;) { const hit = await find(); if (hit || Date.now() >= end) return hit; await sleep(every); }
}

export async function runSim(v: Setup & { only?: Scenario[]; wait?: number; every?: number; log?: (line: string) => void }): Promise<SimReport> {
  const problems = await simProblems(v);
  if (problems.length) throw new Error(problems.join("\n"));
  const log = v.log ?? (() => {}), wait = v.wait ?? 120_000, every = v.every ?? 5_000, names = v.only?.length ? v.only : (Object.keys(SCENARIOS) as Scenario[]);
  const [[from], [to], [me]] = await Promise.all([
    db.select({ id: C.id, email: C.email }).from(C).where(sql`lower(${C.email}) = ${v.from.trim().toLowerCase()}`).limit(1),
    db.select({ id: C.id, email: C.email }).from(C).where(sql`lower(${C.email}) = ${v.to.trim().toLowerCase()}`).limit(1),
    db.select({ id: schema.members.id }).from(schema.members).where(sql`lower(${schema.members.email}) = ${v.as.trim().toLowerCase()}`).limit(1),
  ]);

  // A brand of its own, marked as a sample. All four first emails may leave together.
  await db.insert(B).values({ slug: SLUG, name: "Outreach test", isSample: true, sendsPerBurst: 10, sendEveryMinutes: 1 }).onConflictDoNothing({ target: B.slug });
  const [brand] = await db.select({ id: B.id }).from(B).where(eq(B.slug, SLUG)).limit(1);
  await db.insert(schema.brandOutreachMailboxes).values({ brandId: brand.id, emailConnectionId: from.id }).onConflictDoNothing();
  await db.delete(schema.brandOutreachMailboxes).where(and(eq(schema.brandOutreachMailboxes.brandId, brand.id), sql`${schema.brandOutreachMailboxes.emailConnectionId} <> ${from.id}`));

  const run = `${new Date().toISOString().slice(5, 16).replace(/[-T:]/g, "")}${randomBytes(2).toString("hex")}`, campaign = `Test run ${run}`;
  const campaignId = await createKayCampaign(brand.id, me.id, { name: campaign, product: "Jelly mist", goal: "videos", budget: 1000, weeks: 4, offer: "gifted", fee: null });
  await db.update(schema.kayCampaigns).set({ agentOn: false }).where(eq(schema.kayCampaigns.id, campaignId)); // ours to run: the live cron leaves it alone
  const form = await confirmCampaignBrief(brand.id, campaignId, { objective: "videos", product: "Jelly mist", products: [], guidelines: "Show the texture in daylight.", budget: 1000, weeks: 4, offer: "gifted", fee: null });
  if ("error" in form) throw new Error(form.error);
  const people = new Map<Scenario, { ci: string; email: string }>();
  for (const s of names) {
    const email = tagged(to.email, `${s}-${run}`), handle = `test_${s}_${run}`;
    const [i] = await db.insert(schema.influencers).values({ handle, platform: "test", name: `Test ${s}`, email, followers: 0 }).returning({ id: schema.influencers.id });
    const [p] = await db.insert(CI).values({ campaignId, influencerId: i.id, approvalStatus: "approved" }).returning({ id: CI.id });
    people.set(s, { ci: p.id, email });
  }
  await db.update(schema.kayCampaigns).set({ stage: "live" }).where(eq(schema.kayCampaigns.id, campaignId));
  log(`${campaign}: ${names.length} ${names.length === 1 ? "conversation" : "conversations"}, ${from.email} to ${to.email}`);

  const agent = async () => {
    await db.update(schema.kayCampaigns).set({ agentOn: true }).where(eq(schema.kayCampaigns.id, campaignId));
    try {
      // No agent service: the whole draft loop, first emails included. With one, its turn first, and the loop only if it failed.
      if (!env.ascentServiceUrl()) {
        log("Hermes is not configured, so this run uses the draft loop.");
        return await runDraftAgent({ campaignId, trigger: "simulation" });
      }
      const tick = await runAgentTick(campaignId, "reply");
      if (!("error" in tick)) return { drafted: 0, reply: tick.reply ?? "" };
      log(tick.error);
      return await runDraftAgent({ campaignId, trigger: "simulation" });
    } finally { await db.update(schema.kayCampaigns).set({ agentOn: false }).where(eq(schema.kayCampaigns.id, campaignId)); }
  };
  const waiting = () => db.select({ id: D.id, ci: D.campaignInfluencerId }).from(D).where(and(eq(D.campaignId, campaignId), eq(D.status, "pending_approval")));
  const outbound = (ci: string) => db.select({ rfc: M.rfcMessageId, body: M.bodyText }).from(M).innerJoin(T, eq(T.id, M.threadId)).where(and(eq(T.campaignInfluencerId, ci), eq(M.direction, "outbound"))).orderBy(asc(M.receivedAt));
  const approveAll = async () => { for (const d of await waiting()) { const r = await approveDraft(brand.id, me.id, d.id); if ("error" in r) throw new Error(r.error); } };
  // The live cron may pick up one of these jobs first; either way, wait until nothing is on its way.
  const J = schema.outreachSendJobs;
  const send = async () => { await drainMailQueue(campaignId); await until(async () => ((await db.select({ id: J.id }).from(J).where(and(eq(J.campaignId, campaignId), inArray(J.status, ["queued", "sending"]))).limit(1)).length ? null : true), wait, every); };
  const lines: SimLine[] = [], check = (scenario: Scenario, name: string, ok: boolean, got: unknown) => { lines.push({ scenario, check: name, ok, got: String(got) }); log(`${ok ? "ok  " : "FAIL"} ${scenario}: ${name}${ok ? "" : ` (got ${got})`}`); };

  // 1. The agent writes the first emails. Nothing leaves until they are approved.
  await agent();
  const firsts = await waiting();
  await drainMailQueue(campaignId);
  for (const s of names) {
    const p = people.get(s)!;
    check(s, "the agent wrote a first email", firsts.some((d) => d.ci === p.ci), firsts.length);
    check(s, "nothing left before it was approved", !(await outbound(p.ci)).length, (await outbound(p.ci)).length);
  }
  await approveAll();
  await send();

  // 2. The creator's mailbox receives each one, and answers in the same thread.
  const live = await gmailAccess(to.id);
  for (const s of names) {
    const p = people.get(s)!, [first] = await outbound(p.ci);
    const thread = first?.rfc ? await until(() => findByMessageId(live.token, first.rfc!), wait, every) : null;
    check(s, "it arrived", Boolean(thread), thread ? "yes" : "no");
    check(s, "it says how to stop, and has no sign-up link", /\/u\//.test(first?.body ?? "") && !/\/f\/c\//.test(first?.body ?? ""), first ? "sent" : "not sent");
    if (!thread || !first?.rfc) continue;
    const got = (await fetchGmailThread(live.token, thread)).at(-1);
    for (const text of SCENARIOS[s].say) await postGmail({ accessToken: live.token, from: to.email, to: from.email, subject: `Re: ${got?.subject ?? "Hi"}`, text, messageId: newMessageId(), threadId: thread, inReplyTo: first.rfc, references: [first.rfc] });
  }

  // 3. Our side reads the mailbox, the board moves, and the agent writes the answers that are owed.
  const owed = names.reduce((n, s) => n + SCENARIOS[s].say.length, 0);
  const inbox = async () => { await syncMailbox(from.id, { lookback: true }); return db.select({ ci: T.campaignInfluencerId }).from(M).innerJoin(T, eq(T.id, M.threadId)).innerJoin(CI, eq(CI.id, T.campaignInfluencerId)).where(and(eq(CI.campaignId, campaignId), eq(M.direction, "inbound"))); };
  await until(async () => ((await inbox()).length >= owed ? true : null), wait, every);
  await agent();
  const answers = await waiting();
  for (const s of names) {
    const p = people.get(s)!, plan = SCENARIOS[s], reads = (await db.select({ meta: V.meta }).from(V).where(and(eq(V.campaignInfluencerId, p.ci), eq(V.kind, "reply_read"))).orderBy(asc(V.at))).map((e) => String((e.meta as { read?: string }).read));
    check(s, plan.reads.length ? `the reply is read as "${plan.reads.join(", ")}"` : "no reply is recorded", reads.join() === plan.reads.join(), reads.join() || "none");
    const col = (await getKayBoard(brand.id, campaignId))?.people.find((x) => x.id === p.ci)?.funnel;
    check(s, `the board has them in ${plan.funnel.replace("_", " ")}`, col === plan.funnel, col);
    const mine = answers.filter((d) => d.ci === p.ci).length;
    check(s, plan.drafts ? "an answer is waiting for a person" : "nothing is written to them", mine === plan.drafts, mine);
  }

  // 4. The answers go out, in the same conversation, with the sign-up link.
  await approveAll();
  await send();
  for (const s of names) {
    const p = people.get(s)!, plan = SCENARIOS[s], sent = await outbound(p.ci), last = sent.at(-1);
    check(s, `${plan.sends} ${plan.sends === 1 ? "email" : "emails"} went out`, sent.length === plan.sends, sent.length);
    if (plan.link) {
      check(s, "the answer carries the sign-up link", /\/f\/c\//.test(last?.body ?? ""), last ? "sent" : "not sent");
      check(s, "the answer arrived", Boolean(last?.rfc && await until(() => findByMessageId(live.token, last.rfc!), wait, every)), "no");
    }
  }
  const loose = await db.select({ id: D.id }).from(D).where(and(eq(D.campaignId, campaignId), eq(D.status, "sent"), sql`${D.approvedBy} is null`));
  check(names[0], "every email had a person's approval", !loose.length, `${loose.length} without`);
  await db.update(schema.kayCampaigns).set({ stage: "complete" }).where(eq(schema.kayCampaigns.id, campaignId));
  return { campaignId, campaign, lines, ok: lines.every((l) => l.ok) };
}
