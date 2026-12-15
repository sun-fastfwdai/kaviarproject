import "server-only";
import { z } from "zod";
import { and, asc, eq } from "drizzle-orm";
import { ask } from "../ai/client";
import { db, schema } from "../db";
import { firstTouchHasForm } from "./form";
import { resolveObjective, snapshotFrom, weSpokeLast, type PlaybookId } from "./objective";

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

const Written = z.object({
  subject: z.string().min(1).max(200),
  body: z.string().min(1).max(6000),
});

const SYSTEM = `You write one email for a creator campaign. A person approves it before it sends. You do not send it.

The instruction says what the email must do. You write the subject and body. Use only the facts given. Never invent a fee, a deadline, or a promise. Never write a signup link. Never use a placeholder like [Your Name]. Sign with the brand name. A gifted campaign is free product, not a paid partnership. Plain sentences, no markdown.`;

/**
 * The draft model. Kay's agent never writes this email: it only passes an
 * instruction, and this call returns the subject and body.
 */
export async function composeInstructedEmail(campaignInfluencerId: string, instruction: string): Promise<{ subject: string; body: string } | { error: string }> {
  const text = instruction.trim();
  if (!text) return { error: "instruction is required" };
  const [who] = await db.select({
    name: I.name, handle: I.handle, brand: Brand.name, playbook: C.playbook, campaign: C.name,
    objective: B.objective, guidelines: B.contentGuidelines, product: B.productInfo, compensation: B.compensation,
    agreement: Deal.agreementStatus, formSent: Deal.formSentAt, formDone: Deal.formCompletedAt, timelineOk: Deal.timelineOk,
    offered: Deal.offeredCompensation, negotiated: Deal.negotiatedCompensation, address: Ship.address,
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
  const [thread] = await db.select({ id: T.id }).from(T).where(eq(T.campaignInfluencerId, campaignInfluencerId)).limit(1);
  const messages = thread
    ? await db.select({ direction: M.direction, body: M.bodyText, at: M.receivedAt }).from(M).where(eq(M.threadId, thread.id)).orderBy(asc(M.receivedAt))
    : [];
  const outbound = messages.filter((m) => m.direction === "outbound").length;
  const lastOut = [...messages].reverse().find((m) => m.direction === "outbound");
  const lastIn = [...messages].reverse().find((m) => m.direction === "inbound");
  const snapshot = snapshotFrom({
    agreement: who.agreement, formSentAt: who.formSent, formCompletedAt: who.formDone, timelineOk: who.timelineOk,
    offered: who.offered ?? who.compensation, negotiated: who.negotiated, address: who.address,
    ships: who.playbook !== "affiliate" && who.playbook !== "paid_direct",
  }, {
    outboundCount: outbound, inboundCount: messages.length - outbound,
    lastOutboundAt: lastOut?.at ?? null, lastInboundAt: lastIn?.at ?? null,
  });
  if (weSpokeLast(snapshot)) return { error: "They have not written back. Silence is not a draft." };
  const playbook = (who.playbook === "paid_direct" ? "paid_collab_call" : who.playbook) as PlaybookId;
  const objective = resolveObjective(snapshot, playbook === "product_seeding" || playbook === "affiliate" || playbook === "paid_collab_call" ? playbook : "product_seeding");
  const product = (who.product as { name?: string } | null)?.name ?? who.campaign;
  const transcript = messages.slice(-6).map((m) => `${m.direction === "inbound" ? "Creator" : "Us"}: ${(m.body || "").slice(0, 700)}`).join("\n\n");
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
      `Playbook: ${who.playbook}`,
      `Creator: ${who.name || who.handle} (@${who.handle})`,
      objective ? `Aim: ${objective.goal}` : "Only answer what they raised.",
      `Instruction: ${text}`,
      transcript ? `Thread:\n${transcript}` : "No messages yet.",
    ].join("\n"),
  });
  if (!written) return { error: "The draft model returned nothing." };
  let body = written.body.trim();
  if (outbound === 0) body = body.replace(/https?:\/\/\S*\/f\/c\/\S*/gi, "").trim();
  if (outbound === 0 && firstTouchHasForm(body)) return { error: "A first email cannot include the signup form." };
  const callsItPaid = /paid partnership/i.test(`${written.subject}\n${body}`.replace(/not a paid partnership/gi, ""));
  if (who.playbook === "product_seeding" && callsItPaid) return { error: "A gifted campaign cannot call this a paid partnership." };
  return { subject: written.subject.trim().slice(0, 200), body };
}

/** Store the composed email for approval. There is no send job. */
export async function stageInstructedDraft(campaignInfluencerId: string, instruction: string): Promise<{ id: string } | { error: string }> {
  const [pending] = await db.select({ id: D.id }).from(D).where(and(eq(D.campaignInfluencerId, campaignInfluencerId), eq(D.status, "pending_approval"))).limit(1);
  if (pending) return { error: "A draft is already waiting for approval." };
  const [row] = await db.select({ campaignId: CI.campaignId }).from(CI).where(eq(CI.id, campaignInfluencerId)).limit(1);
  if (!row) return { error: "That creator is not on a campaign." };
  const written = await composeInstructedEmail(campaignInfluencerId, instruction);
  if ("error" in written) return written;
  const [thread] = await db.select({ id: T.id }).from(T).where(eq(T.campaignInfluencerId, campaignInfluencerId)).limit(1);
  const [sent] = thread
    ? await db.select({ id: M.id }).from(M).where(and(eq(M.threadId, thread.id), eq(M.direction, "outbound"))).limit(1)
    : [];
  const [draft] = await db.insert(D).values({
    campaignId: row.campaignId,
    campaignInfluencerId,
    intent: sent ? "reply" : "first_touch",
    threadMode: thread ? "reply" : "new",
    subject: written.subject,
    body: written.body,
    status: "pending_approval",
    uiGroup: "general",
    objective: instruction.slice(0, 400),
    priority: 1,
  }).returning({ id: D.id });
  return draft ? { id: draft.id } : { error: "The draft could not be saved." };
}
