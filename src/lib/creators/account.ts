import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { openRegisteredSends } from "./agreements";
import { sendBrief } from "./data";
import { letIn, postLetter } from "./email";
import { record } from "./events";
import type { Handle } from "./types";

/**
 * From "yes" to a portal: whoever signs up on a campaign gets an account and one email with the link to it. They sign in with a code
 * sent to that address, so the email is also what proves the address is theirs.
 */
const C = schema.creators, CI = schema.campaignInfluencers, I = schema.influencers, Camp = schema.kayCampaigns, B = schema.kayCampaignBriefs, Brand = schema.brands;

/** The account for an email, made if there is none. One that exists keeps its name and address: a form can't rewrite someone's account. */
export async function accountFor(v: { email: string; name: string; handle: string | null; platform: string | null; followers?: number | null; address: string | null; picked: boolean }): Promise<string | null> {
  const email = v.email.trim().toLowerCase();
  const handles: Handle[] = v.handle && v.platform && v.platform !== "unknown" ? [{ platform: v.platform, handle: v.handle, followers: v.followers ?? null }] : [];
  const [made] = await db.insert(C).values({ email, name: v.name.trim().slice(0, 80), handles, address: v.address, isSample: false, ...(v.picked ? { approvedAt: new Date() } : { appliedAt: new Date() }) }).onConflictDoNothing({ target: C.email }).returning({ id: C.id });
  if (made) return made.id;
  const [have] = await db.select({ id: C.id, sample: C.isSample }).from(C).where(eq(sql`lower(${C.email})`, email)).limit(1);
  if (!have || have.sample) return null;
  if (v.picked) {
    await letIn([have.id]);
    if (v.address) await db.update(C).set({ address: v.address }).where(and(eq(C.id, have.id), isNull(C.address)));
  }
  return have.id;
}

/** Tell someone who is on a campaign what happens next, once: their portal link, and the brief already inside it. */
export async function welcome(person: string, creatorId: string): Promise<void> {
  const [w] = await db.select({
    campaignId: Camp.id, campaign: Camp.name, playbook: Camp.playbook, brandId: Brand.id, brand: Brand.name, briefId: B.studioBriefId, name: C.name, email: C.email,
  }).from(CI).innerJoin(Camp, eq(Camp.id, CI.campaignId)).innerJoin(Brand, eq(Brand.id, Camp.brandId)).leftJoin(B, eq(B.campaignId, Camp.id)).innerJoin(C, eq(C.id, creatorId)).where(eq(CI.id, person)).limit(1);
  if (!w) return;
  if (w.briefId) {
    await sendBrief({ id: w.brandId, name: w.brand }, w.briefId, [creatorId], true);
    await openRegisteredSends(w.briefId, [creatorId]);
  }
  if (!(await record({ kind: "confirmed", key: person, person, campaignId: w.campaignId, creatorId }))) return;
  const ships = w.playbook !== "paid_direct" && w.playbook !== "affiliate";
  const letter = await postLetter({
    creatorId, sendId: null, kind: "joined", to: w.email, subject: `You’re in: ${w.brand}`, button: "Open your portal",
    lines: [`Hi ${w.name.split(" ")[0]},`, `You’re signed up for “${w.campaign}” with ${w.brand}.`, "What happens next:",
      "1. Open your portal and agree to the usage rights.", ships ? "2. We send the product. The tracking number shows in your portal." : "2. Read the brief in your portal.", "3. Film it, then upload the video there.",
      `Sign in with ${w.email}. We email you a 6-digit code, so there is no password.`],
  });
  await db.update(schema.creatorEvents).set({ meta: { email: letter.id } }).where(eq(schema.creatorEvents.dedupeKey, `confirmed:${person}`));
}

/** The person on a campaign, as an account, once the team or the form has said yes. */
export async function openPortalFor(person: string): Promise<string | null> {
  const [p] = await db.select({ email: I.email, name: I.name, handle: I.handle, platform: I.platform, followers: I.followers, address: schema.shipments.address })
    .from(CI).innerJoin(I, eq(I.id, CI.influencerId)).leftJoin(schema.shipments, eq(schema.shipments.campaignInfluencerId, CI.id)).where(eq(CI.id, person)).limit(1);
  if (!p?.email) return null;
  const id = await accountFor({ email: p.email, name: p.name || p.handle, handle: p.handle, platform: p.platform, followers: p.followers, address: (p.address as { line?: string } | null)?.line ?? null, picked: true });
  if (id) await welcome(person, id);
  return id;
}
