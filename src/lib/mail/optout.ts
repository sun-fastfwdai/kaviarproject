import "server-only";
import { and, eq, inArray, ne, or, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { sign, unsign } from "../crypto";
import { env } from "../env";
import { applyDealPatch } from "../creators/deal";
import { record } from "../creators/events";

/**
 * Who must not get outreach any more. It is kept by address, not by campaign: someone who asked one brand to stop is not written to by
 * the next one from the same mailboxes. The queue reads this list when an email is written, when it is due, and again right before it leaves.
 */
const O = schema.emailOptouts, I = schema.influencers, CI = schema.campaignInfluencers, D = schema.outreachDrafts, J = schema.outreachSendJobs, R = schema.creatorReminders, Camp = schema.kayCampaigns, B = schema.brands;
export type OptoutReason = "unsubscribed" | "bounced" | "complained";
const clean = (email: string) => email.trim().toLowerCase();

export async function optedOut(email: string | null | undefined): Promise<OptoutReason | null> {
  if (!email) return null;
  const [r] = await db.select({ reason: O.reason }).from(O).where(eq(O.email, clean(email))).limit(1);
  return r?.reason ?? null;
}

/** Stop every waiting email to one address, on every campaign, and mark them there. */
export async function stopMail(email: string, reason: OptoutReason, source: "reply" | "link" | "bounce" | "provider"): Promise<void> {
  const to = clean(email);
  if (!to) return;
  await db.insert(O).values({ email: to, reason, source }).onConflictDoUpdate({ target: O.email, set: { reason, source }, setWhere: ne(O.reason, "unsubscribed") });
  const people = await db.select({ id: CI.id }).from(CI).innerJoin(I, eq(I.id, CI.influencerId)).where(eq(sql`lower(trim(${I.email}))`, to));
  const ids = people.map((p) => p.id), now = new Date();
  if (!ids.length) return;
  const drafts = await db.update(D).set({ status: "cancelled", updatedAt: now }).where(and(inArray(D.campaignInfluencerId, ids), inArray(D.status, ["pending_approval", "queued"]))).returning({ id: D.id });
  if (drafts.length) await db.update(J).set({ status: "cancelled", lastError: reason === "bounced" ? "The address does not exist" : "Asked us to stop", updatedAt: now }).where(and(inArray(J.draftId, drafts.map((d) => d.id)), eq(J.status, "queued")));
  await db.update(R).set({ status: "cancelled", updatedAt: now }).where(and(inArray(R.campaignInfluencerId, ids), eq(R.status, "scheduled")));
  for (const id of ids) {
    if (reason === "bounced") await db.update(CI).set({ contactStatus: "bounced", updatedAt: now }).where(and(eq(CI.id, id), or(eq(CI.contactStatus, "contacted"), eq(CI.contactStatus, "not_contacted"))));
    else await applyDealPatch(id, { agreementStatus: "unsubscribed" });
    await record({ kind: reason === "bounced" ? "bounced" : "unsubscribed", key: id, person: id, meta: { source } });
  }
}

/** Signing up themselves is a yes to hearing from us again. A dead address stays off. */
export async function welcomeBack(email: string): Promise<void> {
  await db.delete(O).where(and(eq(O.email, clean(email)), eq(O.reason, "unsubscribed")));
}

// ------------------------------------------------------------------ the link in every outreach email
type Ticket = { u: string }; // campaign_influencers.id
const token = (person: string) => sign({ u: person } satisfies Ticket, env.sessionSecret());
export const stopPageUrl = (person: string) => `${env.mailLinkBase()}/u/${token(person)}`;
/** Mail apps post here themselves when someone presses their own Unsubscribe button. */
export const stopPostUrl = (person: string) => `${env.mailLinkBase()}/api/u/${token(person)}`;

export type StopFor = { person: string; email: string; brand: string; stopped: boolean };
export async function readStop(t: string): Promise<StopFor | null> {
  const id = unsign<Ticket>(t, env.sessionSecret())?.u;
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [r] = await db.select({ email: I.email, brand: B.name }).from(CI).innerJoin(I, eq(I.id, CI.influencerId)).innerJoin(Camp, eq(Camp.id, CI.campaignId)).innerJoin(B, eq(B.id, Camp.brandId)).where(eq(CI.id, id)).limit(1);
  if (!r?.email) return null;
  return { person: id, email: r.email, brand: r.brand, stopped: (await optedOut(r.email)) === "unsubscribed" };
}
export async function stopByLink(t: string): Promise<boolean> {
  const who = await readStop(t);
  if (!who) return false;
  await stopMail(who.email, "unsubscribed", "link");
  return true;
}

/** The line under a first email. The words avoid anything the reply reader takes for a no, in case it comes back quoted. */
export const stopLine = (person: string, postal: string | null) => [`Stop hearing from us: ${stopPageUrl(person)}`, ...(postal ? [postal] : [])].join("\n");
