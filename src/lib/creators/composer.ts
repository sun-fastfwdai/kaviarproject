import "server-only";
import { z } from "zod";
import { and, asc, eq, sql } from "drizzle-orm";
import { aiFailure, ask } from "../ai/client";
import { db, schema } from "../db";
import { firstTouchHasForm } from "./form";
import { resolveObjective, snapshotFrom, weSpokeLast, type PlaybookId, type UiGroup } from "./objective";
import { record } from "./events";
import { creatorWrittenText } from "./inbound-read";
import type { BriefBody, BriefTerms } from "./types";

const CI = schema.campaignInfluencers;
const I = schema.influencers;
const C = schema.kayCampaigns;
const B = schema.kayCampaignBriefs;
const Brand = schema.brands;
const T = schema.emailThreads;
const M = schema.emailMessages;
const D = schema.outreachDrafts;
const Deal = schema.campaignInfluencerDeals;
const Ship = schema.shipments;
const Conn = schema.emailConnections;
const Brief = schema.creatorBriefs;
const DAY = 86_400_000;
const ymd = (d: Date) => d.toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

/** What the creator brief asks them to film, short enough to send with every reply. */
function briefLines(brief: { body: BriefBody; terms: BriefTerms } | undefined, deliveredAt: Date | null): string[] {
  if (!brief) return [];
  const b = brief.body, t = brief.terms;
  const clip = (xs: string[] | undefined, n: number) => (xs ?? []).map((x) => x.trim()).filter(Boolean).slice(0, n).join("; ");
  const film = [b.goal, b.angle && `angle: ${b.angle}`, (b.deliverables ?? []).map((d) => [d.label, d.seconds ? `${d.seconds}s` : "", d.ratio].filter(Boolean).join(" ")).join(", ")].filter(Boolean).join(" · ");
  const due = t.due ? `by ${ymd(new Date(`${t.due}T00:00:00Z`))}` : deliveredAt ? `by ${ymd(new Date(deliveredAt.getTime() + 14 * DAY))} (14 days after it arrived)` : "14 days after the product arrives";
  return [
    `Creator brief, what to film: ${film}`.slice(0, 400),
    clip(b.hooks, 3) ? `Hooks: ${clip(b.hooks, 3)}`.slice(0, 240) : "",
    clip(b.dos, 4) ? `Do: ${clip(b.dos, 4)}`.slice(0, 240) : "",
    clip(b.donts, 4) ? `Don't: ${clip(b.donts, 4)}`.slice(0, 240) : "",
    `Video due: ${due}`,
    t.usage === "ads" ? `Usage: the brand may use the video in ads${t.usageDays ? ` for ${t.usageDays} days` : ""}.` : "Usage: organic posts only.",
  ].filter(Boolean);
}

/** Where the parcel is, in one line. */
function shippingLine(ships: boolean, s: { status: string | null; carrier: string | null; tracking: string | null; shippedAt: Date | null; deliveredAt: Date | null }): string {
  if (!ships) return "";
  if (s.status === "delivered") return `Shipping: delivered${s.deliveredAt ? ` on ${ymd(s.deliveredAt)}` : ""}.`;
  if (s.tracking) return `Shipping: on the way${s.carrier ? ` with ${s.carrier}` : ""}, tracking ${s.tracking}${s.shippedAt ? `, sent ${ymd(s.shippedAt)}` : ""}.`;
  return "Shipping: not sent yet. It ships after they sign up with their address.";
}

const Written = z.object({
  subject: z.string().min(1).max(200),
  body: z.string().min(1).max(6000),
});

/** A first email carries no button, so a sentence that points at one is replaced with the step that does exist: replying. */
export function withoutButtonLine(body: string): string {
  return body.replace(/[^.!?\n]*\b(?:sign[- ]?up|signup) (?:button|form|link)\b[^.!?\n]*[.!?]?/gi, "Reply to this email if you would like to take part.").trim();
}

const SYSTEM = `You write one email for a creator campaign. A person approves it before it sends. You do not send it.

The instruction says what the email must do. You write the subject and body. A reply answers what they asked first, then the next step, in under 90 words. If this is a reply and they have not signed up, the last line says the Sign up button is below; say it once. A first email, when there are no messages yet, has no button and no form: never mention one, and end by asking them to reply if they would like to take part. Do not repeat terms they were already sent unless they ask. Use only the facts given. A fact given here outranks the instruction: if the instruction calls something unknown and a fact states it, use the fact. Never invent a fee, a deadline, or a promise. Never write a signup link. Never use a placeholder like [Your Name]. Sign with the brand name. A gifted campaign is free product, not a paid partnership. Plain sentences, no markdown.`;

const OFFER: Record<string, (fee: number | null) => string> = {
  gifted: () => "Gifted. They get the product free. No fee. If they ask to be paid, say kindly that this one is product only, and do not offer money or a paid campaign.",
  paid: (fee) => (fee ? `Paid, $${fee} per video.` : "Paid. The fee is not set yet: say it is paid, not how much."),
  paid_affiliate: (fee) => `${fee ? `Paid, $${fee} per video,` : "Paid,"} plus a commission on sales.`,
};
/** first: nobody has written to them. reply: they wrote last. reminder: something is due, so writing twice in a row is right. */
export type Why = "first" | "reply" | "reminder";

/**
 * The draft model. Kay's agent never writes this email: it only passes an
 * instruction, and this call returns the subject and body.
 */
export async function composeInstructedEmail(campaignInfluencerId: string, instruction: string, why: Why = "reply"): Promise<{ subject: string; body: string; group: UiGroup } | { error: string }> {
  const text = instruction.trim();
  if (!text) return { error: "instruction is required" };
  const [who] = await db.select({
    name: I.name, handle: I.handle, niche: I.niche, platform: I.platform, brand: Brand.name, playbook: C.playbook, campaign: C.name,
    objective: B.objective, guidelines: B.contentGuidelines, product: B.productInfo, compensation: B.compensation,
    agreement: Deal.agreementStatus, formSent: Deal.formSentAt, formDone: Deal.formCompletedAt, timelineOk: Deal.timelineOk,
    offered: Deal.offeredCompensation, negotiated: Deal.negotiatedCompensation, address: Ship.address,
    studioBrief: B.studioBriefId, shipStatus: Ship.deliveryStatus, carrier: Ship.carrier, tracking: Ship.trackingNumber, shippedAt: Ship.shippedAt, deliveredAt: Ship.deliveredAt,
  }).from(CI)
    .innerJoin(I, eq(I.id, CI.influencerId))
    .innerJoin(C, eq(C.id, CI.campaignId))
    .innerJoin(Brand, eq(Brand.id, C.brandId))
    .leftJoin(B, eq(B.campaignId, C.id))
    .leftJoin(Deal, eq(Deal.campaignInfluencerId, CI.id))
    .leftJoin(Ship, eq(Ship.campaignInfluencerId, CI.id))
    .where(eq(CI.id, campaignInfluencerId))
    .limit(1);
  if (!who) return { error: "That creator is not on a campaign." };
  const [thread] = await db.select({ id: T.id, box: T.emailConnectionId }).from(T).where(eq(T.campaignInfluencerId, campaignInfluencerId)).limit(1);
  const [mailbox] = thread?.box
    ? await db.select({ email: Conn.email }).from(Conn).where(eq(Conn.id, thread.box)).limit(1)
    : [];
  const messages = thread
    ? await db.select({ direction: M.direction, body: M.bodyText, at: M.receivedAt }).from(M).where(eq(M.threadId, thread.id)).orderBy(asc(M.receivedAt))
    : [];
  const outbound = messages.filter((m) => m.direction === "outbound").length, inbound = messages.filter((m) => m.direction === "inbound").length;
  const lastOut = [...messages].reverse().find((m) => m.direction === "outbound");
  const lastIn = [...messages].reverse().find((m) => m.direction === "inbound");
  const snapshot = snapshotFrom({
    agreement: who.agreement, formSentAt: who.formSent, formCompletedAt: who.formDone, timelineOk: who.timelineOk,
    offered: who.offered ?? who.compensation, negotiated: who.negotiated, address: who.address,
    ships: who.playbook !== "affiliate" && who.playbook !== "paid_direct",
  }, {
    outboundCount: outbound, inboundCount: inbound,
    lastOutboundAt: lastOut?.at ?? null, lastInboundAt: lastIn?.at ?? null,
  });
  if (why !== "reminder" && weSpokeLast(snapshot)) return { error: "They have not written back. Silence is not a draft." };
  const playbook = (who.playbook === "paid_direct" ? "paid_collab_call" : who.playbook) as PlaybookId;
  const objective = resolveObjective(snapshot, playbook === "product_seeding" || playbook === "affiliate" || playbook === "paid_collab_call" ? playbook : "product_seeding");
  const product = (who.product as { name?: string } | null)?.name ?? who.campaign;
  const pay = who.compensation as { offer?: string; fee?: number | null } | null;
  // Their own words only: the quoted history under a reply is already in the thread, and sending it again costs tokens on every draft.
  const transcript = messages.filter((m) => m.direction !== "system").slice(-6).map((m) => m.direction === "inbound"
    ? `Creator: ${(creatorWrittenText(m.body || "") || m.body || "").slice(0, 700)}`
    : `Us: ${(m.body || "").slice(0, 500)}`).join("\n\n");
  const [brief] = who.studioBrief ? await db.select({ body: Brief.body, terms: Brief.terms }).from(Brief).where(eq(Brief.id, who.studioBrief)).limit(1) : [];
  const ships = who.playbook !== "affiliate" && who.playbook !== "paid_direct";
  const written = await ask("kaya", {
    system: SYSTEM,
    maxTokens: 1200,
    schema: Written,
    content: [
      `Brand: ${who.brand}`,
      `Campaign: ${who.campaign}`,
      `Product: ${product}`,
      `Goal: ${who.objective ?? ""}`,
      `Guidelines: ${(who.guidelines ?? "").slice(0, 800)}`,
      `Offer: ${OFFER[pay?.offer ?? ""]?.(pay?.fee ?? null) ?? "Not set. Do not name one."}`,
      `Playbook: ${who.playbook}`,
      ...briefLines(brief, who.deliveredAt),
      shippingLine(ships, { status: who.shipStatus, carrier: who.carrier, tracking: who.tracking, shippedAt: who.shippedAt, deliveredAt: who.deliveredAt }),
      who.formDone ? "Signed up: yes." : who.formSent ? "Signed up: not yet. The signup form link is added under the email automatically." : "",
      `Creator: ${who.name || who.handle} (@${who.handle}${who.platform && who.platform !== "unknown" ? ` on ${who.platform}` : ""})${who.niche?.length ? `, posts about ${who.niche.slice(0, 3).join(", ")}` : ""}`,
      mailbox?.email ? `Write as: ${mailbox.email}. This email leaves from the same mailbox that already wrote this creator.` : "",
      objective ? `Aim: ${objective.goal}` : "Only answer what they raised.",
      `Instruction: ${text}`,
      transcript ? `Thread:\n${transcript}` : "No messages yet.",
    ].filter(Boolean).join("\n"),
  });
  if (!written) return { error: aiFailure() || "The draft model returned nothing." };
  let body = written.body.trim();
  if (outbound === 0) body = withoutButtonLine(body.replace(/https?:\/\/\S*\/f\/c\/\S*/gi, "").trim());
  if (outbound === 0 && firstTouchHasForm(body)) return { error: "A first email cannot include the signup form." };
  const callsItPaid = /paid partnership/i.test(`${written.subject}\n${body}`.replace(/not a paid partnership/gi, ""));
  if (who.playbook === "product_seeding" && callsItPaid) return { error: "A gifted campaign cannot call this a paid partnership." };
  if (/\[[^\]\n]{2,40}\]/.test(`${written.subject}\n${body}`)) return { error: "The draft had a blank left in it." };
  return { subject: written.subject.trim().slice(0, 200), body, group: outbound === 0 ? "first_touch" : why === "reminder" ? "general" : objective?.uiGroup ?? "general" };
}

/** Rewrite a draft that is still waiting. The instruction is the only new input. Nothing is sent. */
export async function reviseInstructedDraft(draftId: string, instruction: string): Promise<{ id: string } | { error: string }> {
  const text = instruction.trim();
  if (!text) return { error: "instruction is required" };
  const [draft] = await db.select({ id: D.id, ci: D.campaignInfluencerId, status: D.status }).from(D).where(eq(D.id, draftId)).limit(1);
  if (!draft || draft.status !== "pending_approval") return { error: "That draft is not waiting for approval." };
  const written = await composeInstructedEmail(draft.ci, text, "reminder");
  if ("error" in written) return written;
  const saved = await db.update(D).set({
    subject: written.subject, body: written.body, uiGroup: written.group, objective: text.slice(0, 400), updatedAt: new Date(),
  }).where(and(eq(D.id, draft.id), eq(D.status, "pending_approval"))).returning({ id: D.id });
  return saved[0] ? { id: saved[0].id } : { error: "That draft is not waiting for approval." };
}

/** Store the composed email for approval. There is no send job. */
export async function stageInstructedDraft(campaignInfluencerId: string, instruction: string, why: Why = "reply"): Promise<{ id: string } | { error: string }> {
  const [pending] = await db.select({ id: D.id }).from(D).where(and(eq(D.campaignInfluencerId, campaignInfluencerId), eq(D.status, "pending_approval"))).limit(1);
  if (pending) return { error: "A draft is already waiting for approval." };
  const [row] = await db.select({ campaignId: CI.campaignId }).from(CI).where(eq(CI.id, campaignInfluencerId)).limit(1);
  if (!row) return { error: "That creator is not on a campaign." };
  const written = await composeInstructedEmail(campaignInfluencerId, instruction, why);
  if ("error" in written) return written;
  // Writing takes seconds. Someone else may have staged one, or the creator may have asked us to stop, while it was being written.
  const [now] = await db.select({ email: I.email, contact: CI.contactStatus, agreement: Deal.agreementStatus }).from(CI).innerJoin(I, eq(I.id, CI.influencerId)).leftJoin(Deal, eq(Deal.campaignInfluencerId, CI.id)).where(eq(CI.id, campaignInfluencerId)).limit(1);
  if (!now || now.contact === "bounced" || now.agreement === "unsubscribed" || now.agreement === "declined") return { error: "This creator is not taking mail." };
  const [raced] = await db.select({ id: D.id }).from(D).where(and(eq(D.campaignInfluencerId, campaignInfluencerId), eq(D.status, "pending_approval"))).limit(1);
  if (raced) return { error: "A draft is already waiting for approval." };
  const [thread] = await db.select({ id: T.id }).from(T).where(eq(T.campaignInfluencerId, campaignInfluencerId)).limit(1);
  const [sent] = thread
    ? await db.select({ id: M.id }).from(M).where(and(eq(M.threadId, thread.id), eq(M.direction, "outbound"))).limit(1)
    : [];
  // A reply goes out as "Re:" and the thread's first subject, so the draft shows the subject the creator will see.
  const [opening] = sent && thread ? await db.select({ subject: M.subject }).from(M).where(and(eq(M.threadId, thread.id), sql`${M.subject} is not null`)).orderBy(asc(M.receivedAt)).limit(1) : [];
  const subject = opening?.subject ? `Re: ${opening.subject.replace(/^(\s*(re|fwd?)\s*:\s*)+/i, "")}`.slice(0, 200) : written.subject;
  const [draft] = await db.insert(D).values({
    campaignId: row.campaignId,
    campaignInfluencerId,
    intent: sent ? "reply" : "first_touch",
    threadMode: thread ? "reply" : "new",
    subject,
    body: written.body,
    status: "pending_approval",
    uiGroup: written.group,
    objective: instruction.slice(0, 400),
    priority: 1,
  }).returning({ id: D.id });
  if (draft) await record({ kind: "agent_drafted", key: draft.id, person: campaignInfluencerId, campaignId: row.campaignId, meta: { why } });
  return draft ? { id: draft.id } : { error: "The draft could not be saved." };
}
