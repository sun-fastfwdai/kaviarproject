import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { agreementsCovered, type CampaignAgreement } from "./types";
import { myCampaigns } from "./assigned";
import { sign } from "./data";

const C = schema.kayCampaigns;
const P = schema.campaignInfluencers;
const I = schema.influencers;
const CR = schema.creators;
const Sig = schema.campaignAgreementSignatures;

const kept = (items: CampaignAgreement[]) => items.filter((item) => item.title.trim() && item.body.trim());

/** The agreements stored on a campaign, as the creator is asked to agree to them. */
export async function campaignAgreements(campaignId: string): Promise<CampaignAgreement[]> {
  const [camp] = await db.select({ agreements: C.agreements }).from(C).where(eq(C.id, campaignId)).limit(1);
  return kept(camp?.agreements ?? []);
}

/** A creator who already agreed to this brief's campaign is registered: open the brief so shipping can be tracked. */
export async function openRegisteredSends(briefId: string, creatorIds: string[]): Promise<void> {
  if (!creatorIds.length) return;
  const KB = schema.kayCampaignBriefs;
  const S = schema.creatorSends;
  const [camp] = await db.select({ id: C.id, agreements: C.agreements }).from(KB).innerJoin(C, eq(C.id, KB.campaignId)).where(eq(KB.studioBriefId, briefId)).limit(1);
  const items = kept(camp?.agreements ?? []);
  if (!camp || !items.length) return;
  const sigs = await db.select({ creatorId: Sig.creatorId, name: Sig.name, ip: Sig.ip, items: Sig.items }).from(Sig).where(and(eq(Sig.campaignId, camp.id), inArray(Sig.creatorId, creatorIds)));
  for (const sig of sigs) {
    if (!agreementsCovered(items, sig)) continue;
    const [send] = await db.select({ id: S.id }).from(S).where(and(eq(S.briefId, briefId), eq(S.creatorId, sig.creatorId))).limit(1);
    if (send) await sign(sig.creatorId, send.id, sig.name, sig.ip);
  }
}

/** The agreements on this brand's campaign, who among the assigned creators has agreed to them as they stand, and how many. */
export async function agreementState(brandId: string, campaignId: string): Promise<{ items: CampaignAgreement[]; agreed: number; people: number; byPerson: { id: string; agreed: boolean }[] } | null> {
  const [camp] = await db.select({ agreements: C.agreements }).from(C).where(and(eq(C.id, campaignId), eq(C.brandId, brandId))).limit(1);
  if (!camp) return null;
  const items = kept(camp.agreements ?? []);
  const members = await db.select({ id: P.id, email: I.email }).from(P).innerJoin(I, eq(I.id, P.influencerId)).where(and(eq(P.campaignId, campaignId), sql`${P.approvalStatus} <> 'dropped'`));
  const emails = [...new Set(members.map((m) => (m.email ?? "").trim().toLowerCase()).filter(Boolean))];
  const people = members.length;
  const none = () => ({ items, agreed: 0, people, byPerson: members.map((m) => ({ id: m.id, agreed: false })) });
  if (!items.length || !emails.length) return none();
  const creators = await db.select({ id: CR.id, email: CR.email }).from(CR).where(inArray(sql`lower(${CR.email})`, emails));
  if (!creators.length) return none();
  const sigs = await db.select({ creatorId: Sig.creatorId, items: Sig.items }).from(Sig).where(and(eq(Sig.campaignId, campaignId), inArray(Sig.creatorId, creators.map((c) => c.id))));
  const signed = new Set(sigs.filter((s) => agreementsCovered(items, s)).map((s) => s.creatorId));
  const agreedEmails = new Set(creators.filter((c) => signed.has(c.id)).map((c) => c.email.trim().toLowerCase()));
  const byPerson = members.map((m) => ({ id: m.id, agreed: agreedEmails.has((m.email ?? "").trim().toLowerCase()) }));
  return { items, agreed: byPerson.filter((p) => p.agreed).length, people, byPerson };
}

/** Replace the agreements stored on the campaign. A creator who already agreed must agree again if a term changes. */
export async function saveCampaignAgreements(brandId: string, campaignId: string, items: CampaignAgreement[]): Promise<boolean> {
  const [camp] = await db.select({ id: C.id }).from(C).where(and(eq(C.id, campaignId), eq(C.brandId, brandId))).limit(1);
  if (!camp) return false;
  const ids = new Set(items.map((item) => item.id));
  if (ids.size !== items.length) return false;
  await db.update(C).set({ agreements: items.map((item) => ({ id: item.id, title: item.title.trim(), body: item.body.trim() })), updatedAt: new Date() }).where(eq(C.id, campaignId));
  return true;
}

/**
 * The creator okays every agreement on the campaign. That registers them: the brief opens, and shipping can be followed from here.
 * The words they agreed to are kept on their signature, so a later edit does not rewrite what they signed.
 */
export async function okayCampaign(creatorId: string, campaignId: string, name: string, ip: string | null): Promise<{ error?: string }> {
  const mine = (await myCampaigns(creatorId)).find((c) => c.id === campaignId);
  if (!mine) return { error: "This campaign isn’t yours." };
  const typed = name.trim();
  if (typed.length < 2) return { error: "Type your full name to agree." };
  const [camp] = await db.select({ agreements: C.agreements }).from(C).where(eq(C.id, campaignId)).limit(1);
  const items = kept(camp?.agreements ?? []);
  if (!items.length) return { error: "This campaign has no agreement to sign." };
  await db.insert(Sig).values({ campaignId, creatorId, name: typed.slice(0, 80), ip, items, signedAt: new Date() }).onConflictDoUpdate({
    target: [Sig.campaignId, Sig.creatorId],
    set: { name: typed.slice(0, 80), ip, items, signedAt: new Date() },
  });
  if (mine.brief?.sendId) await sign(creatorId, mine.brief.sendId, typed, ip);
  return {};
}
