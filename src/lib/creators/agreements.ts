import "server-only";
import { revalidatePath } from "next/cache";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { agreementsCovered, type AgreementArea, type AgreementSigner, type CampaignAgreement } from "./types";
import { myCampaigns } from "./assigned";
import { sign } from "./data";
import { onCampaign } from "./on";

const C = schema.kayCampaigns;
const P = schema.campaignInfluencers;
const I = schema.influencers;
const CR = schema.creators;
const Sig = schema.campaignAgreementSignatures;

const kept = (items: CampaignAgreement[]) => items.filter((item) => item.title.trim() && item.body.trim());
const AREAS: AgreementArea[] = ["people", "ops", "content", "performance"];
const isArea = (area: string | null | undefined): area is AgreementArea => AREAS.includes(area as AgreementArea);

/** The agreements a creator agrees to before the campaign opens. */
export async function campaignAgreements(campaignId: string): Promise<CampaignAgreement[]> {
  const [camp] = await db.select({ agreements: C.agreements }).from(C).where(eq(C.id, campaignId)).limit(1);
  return kept(camp?.agreements ?? []).filter((item) => !item.area).map(({ id, title, body }) => ({ id, title, body }));
}

export type SharedAgreement = { id: string; area: AgreementArea; title: string; body: string; signed: boolean; stale: boolean; at: string | null; name: string | null };

/** Agreements shared from Ops, Creators, Content, or Performance, and whether this creator has signed the current words. */
export async function sharedAgreements(creatorId: string, campaignId: string): Promise<SharedAgreement[]> {
  const mine = (await myCampaigns(creatorId)).some((c) => c.id === campaignId);
  if (!mine) return [];
  const [camp] = await db.select({ agreements: C.agreements }).from(C).where(eq(C.id, campaignId)).limit(1);
  const items = kept(camp?.agreements ?? []).filter((item) => isArea(item.area));
  const [sig] = await db.select({ name: Sig.name, signedAt: Sig.signedAt, items: Sig.items }).from(Sig).where(and(eq(Sig.campaignId, campaignId), eq(Sig.creatorId, creatorId))).limit(1);
  return items.map((item) => {
    const had = sig?.items.find((s) => s.id === item.id);
    const current = had?.body === item.body;
    return {
      id: item.id, area: item.area as AgreementArea, title: item.title, body: item.body,
      signed: Boolean(had && current), stale: Boolean(had && !current),
      at: had ? had.at ?? sig?.signedAt.toISOString() ?? null : null, name: had ? sig?.name ?? null : null,
    };
  });
}

/** A creator who already agreed to this brief's campaign is registered: open the brief so shipping can be tracked. */
export async function openRegisteredSends(briefId: string, creatorIds: string[]): Promise<void> {
  if (!creatorIds.length) return;
  const KB = schema.kayCampaignBriefs;
  const S = schema.creatorSends;
  const [camp] = await db.select({ id: C.id, agreements: C.agreements }).from(KB).innerJoin(C, eq(C.id, KB.campaignId)).where(eq(KB.studioBriefId, briefId)).limit(1);
  const items = kept(camp?.agreements ?? []).filter((item) => !item.area);
  if (!camp || !items.length) return;
  const sigs = await db.select({ creatorId: Sig.creatorId, name: Sig.name, ip: Sig.ip, items: Sig.items }).from(Sig).where(and(eq(Sig.campaignId, camp.id), inArray(Sig.creatorId, creatorIds)));
  for (const sig of sigs) {
    if (!agreementsCovered(items, sig)) continue;
    const [send] = await db.select({ id: S.id }).from(S).where(and(eq(S.briefId, briefId), eq(S.creatorId, sig.creatorId))).limit(1);
    if (send) await sign(sig.creatorId, send.id, sig.name, sig.ip);
  }
}

/** The agreements on this brand's campaign, who has agreed to open it, and who has signed each shared agreement. */
export async function agreementState(brandId: string, campaignId: string): Promise<{ items: CampaignAgreement[]; agreed: number; people: number; byPerson: { id: string; agreed: boolean }[]; signers: AgreementSigner[] } | null> {
  const [camp] = await db.select({ agreements: C.agreements }).from(C).where(and(eq(C.id, campaignId), eq(C.brandId, brandId))).limit(1);
  if (!camp) return null;
  const items = kept(camp.agreements ?? []).map(({ id, title, body, area }) => ({ id, title, body, ...(area ? { area } : {}) }));
  const members = await db.select({ id: P.id, email: I.email, name: I.name, handle: I.handle }).from(P).innerJoin(I, eq(I.id, P.influencerId)).where(and(eq(P.campaignId, campaignId), onCampaign));
  const emails = [...new Set(members.map((m) => (m.email ?? "").trim().toLowerCase()).filter(Boolean))];
  const people = members.length;
  const creators = emails.length ? await db.select({ id: CR.id, email: CR.email }).from(CR).where(inArray(sql`lower(${CR.email})`, emails)) : [];
  const sigs = creators.length ? await db.select({ creatorId: Sig.creatorId, name: Sig.name, signedAt: Sig.signedAt, items: Sig.items }).from(Sig).where(and(eq(Sig.campaignId, campaignId), inArray(Sig.creatorId, creators.map((c) => c.id)))) : [];
  const signed = new Set(sigs.filter((s) => agreementsCovered(items, s)).map((s) => s.creatorId));
  const agreedEmails = new Set(creators.filter((c) => signed.has(c.id)).map((c) => c.email.trim().toLowerCase()));
  const byEmail = new Map(creators.map((c) => [c.email.trim().toLowerCase(), sigs.find((s) => s.creatorId === c.id)]));
  const signers: AgreementSigner[] = members.map((m) => {
    const sig = byEmail.get((m.email ?? "").trim().toLowerCase());
    return {
      id: m.id, name: m.name?.trim() || (m.handle ? `@${m.handle}` : "Creator"),
      signed: (sig?.items ?? []).map((item) => {
        const now = items.find((a) => a.id === item.id);
        return { id: item.id, title: item.title, body: item.body, at: item.at ?? sig?.signedAt.toISOString() ?? null, stale: !now || now.body !== item.body, by: sig?.name ?? "" };
      }),
    };
  });
  return { items, agreed: signers.filter((_, i) => agreedEmails.has((members[i].email ?? "").trim().toLowerCase())).length, people, byPerson: members.map((m) => ({ id: m.id, agreed: agreedEmails.has((m.email ?? "").trim().toLowerCase()) })), signers };
}

/** Replace the agreements for one place on the campaign. Other places stay. A changed term asks that creator to sign again. */
export async function saveCampaignAgreements(brandId: string, campaignId: string, area: AgreementArea | null, items: CampaignAgreement[]): Promise<boolean> {
  const [camp] = await db.select({ id: C.id, agreements: C.agreements }).from(C).where(and(eq(C.id, campaignId), eq(C.brandId, brandId))).limit(1);
  if (!camp) return false;
  const ids = new Set(items.map((item) => item.id));
  if (ids.size !== items.length) return false;
  const rest = kept(camp.agreements ?? []).filter((item) => (area ? item.area !== area : Boolean(item.area))).map(({ id, title, body, area: had }) => ({ id, title: title.trim(), body: body.trim(), ...(had ? { area: had } : {}) }));
  const next = items.map((item) => ({ id: item.id, title: item.title.trim(), body: item.body.trim(), ...(area ? { area } : {}) }));
  await db.update(C).set({ agreements: [...rest, ...next], updatedAt: new Date() }).where(eq(C.id, campaignId));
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
  const items = kept(camp?.agreements ?? []).filter((item) => !item.area);
  if (!items.length) return { error: "This campaign has no agreement to sign." };
  const [existing] = await db.select({ items: Sig.items }).from(Sig).where(and(eq(Sig.campaignId, campaignId), eq(Sig.creatorId, creatorId))).limit(1);
  const now = new Date().toISOString();
  const keptShared = (existing?.items ?? []).filter((item) => item.area);
  const signed = [...items.map((item) => ({ id: item.id, title: item.title, body: item.body, at: now })), ...keptShared];
  await db.insert(Sig).values({ campaignId, creatorId, name: typed.slice(0, 80), ip, items: signed, signedAt: new Date() }).onConflictDoUpdate({
    target: [Sig.campaignId, Sig.creatorId],
    set: { name: typed.slice(0, 80), ip, items: signed, signedAt: new Date() },
  });
  if (mine.brief?.sendId) await sign(creatorId, mine.brief.sendId, typed, ip);
  return {};
}

/** The creator signs one agreement shared from Ops, Creators, Content, or Performance. The words they signed stay on the signature. */
export async function signSharedAgreement(creatorId: string, campaignId: string, agreementId: string, name: string, ip: string | null): Promise<{ error?: string }> {
  const mine = (await myCampaigns(creatorId)).find((c) => c.id === campaignId);
  if (!mine?.open) return { error: "Agree to join the campaign first." };
  const typed = name.trim();
  if (typed.length < 2) return { error: "Type your full name to sign." };
  const [camp] = await db.select({ agreements: C.agreements, slug: schema.brands.slug }).from(C).innerJoin(schema.brands, eq(schema.brands.id, C.brandId)).where(eq(C.id, campaignId)).limit(1);
  const item = kept(camp?.agreements ?? []).find((a) => a.id === agreementId && isArea(a.area));
  if (!item) return { error: "That agreement isn’t on this campaign." };
  const [existing] = await db.select({ items: Sig.items }).from(Sig).where(and(eq(Sig.campaignId, campaignId), eq(Sig.creatorId, creatorId))).limit(1);
  const now = new Date().toISOString();
  const rest = (existing?.items ?? []).filter((had) => had.id !== item.id);
  const signed = [...rest, { id: item.id, title: item.title.trim(), body: item.body.trim(), area: item.area, at: now }];
  await db.insert(Sig).values({ campaignId, creatorId, name: typed.slice(0, 80), ip, items: signed, signedAt: new Date() }).onConflictDoUpdate({
    target: [Sig.campaignId, Sig.creatorId],
    set: { name: typed.slice(0, 80), ip, items: signed, signedAt: new Date() },
  });
  if (camp?.slug) revalidatePath(`/brands/${camp.slug}/creators`, "layout");
  return {};
}

/** What this creator signed to join the campaign: the words as they stood that day, their typed name, and when. */
export async function mySignedAgreement(creatorId: string, campaignId: string): Promise<{ id: string; name: string; at: string; items: { title: string; body: string; at: string }[] } | null> {
  const mine = (await myCampaigns(creatorId)).find((c) => c.id === campaignId);
  if (!mine) return null;
  const [row] = await db.select({ id: Sig.id, name: Sig.name, at: Sig.signedAt, items: Sig.items }).from(Sig).where(and(eq(Sig.campaignId, campaignId), eq(Sig.creatorId, creatorId))).limit(1);
  if (!row) return null;
  return { id: row.id, name: row.name, at: row.at.toISOString(), items: (row.items ?? []).filter((item) => item.title?.trim() && item.body?.trim()).map((item) => ({ title: item.title, body: item.body, at: item.at ?? row.at.toISOString() })) };
}
