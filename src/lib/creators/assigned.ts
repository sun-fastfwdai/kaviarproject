import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db";
import type { SendStatus, ShipStatus, Shipping } from "./types";

const BR = schema.creatorBriefs, S = schema.creatorSends, C = schema.creators;
const shipOf = (ships: boolean, status: SendStatus, shipping: Shipping | null): ShipStatus | null => (!ships || status === "sent" || status === "opened" || status === "declined" ? null : shipping?.status ?? "preparing");

export type AssignedBrief = {
  sendId: string | null; title: string; product: string | null; status: SendStatus | null;
  fee: number | null; currency: string; due: string | null; tone: string | null; image: string | null; shipping: ShipStatus | null;
};
/** A campaign the admin assigned this creator to, and the brief once one is assigned to that campaign. */
export type MyCampaign = { id: string; title: string; brand: string; product: string | null; brief: AssignedBrief | null };

type CampHit = { id: string; title: string; brand: string; product: string | null; briefId: string | null; at: Date };

/** True when this send belongs to a brief an admin assigned to a live creator campaign. */
export async function onAssignedCampaign(creatorId: string, sendId: string): Promise<boolean> {
  const Camp = schema.kayCampaigns, KB = schema.kayCampaignBriefs;
  const [row] = await db.select({ id: S.id }).from(S)
    .innerJoin(BR, eq(BR.id, S.briefId))
    .innerJoin(KB, eq(KB.studioBriefId, BR.id))
    .innerJoin(Camp, eq(Camp.id, KB.campaignId))
    .where(and(eq(S.id, sendId), eq(S.creatorId, creatorId), eq(Camp.status, "active")))
    .limit(1);
  return Boolean(row);
}

/**
 * Campaigns an admin assigned this creator to. A brief shows inside a campaign only after the admin assigns that brief to it.
 * A loose brief that was never put on a campaign does not appear.
 */
export async function myCampaigns(creatorId: string): Promise<MyCampaign[]> {
  const Camp = schema.kayCampaigns, KB = schema.kayCampaignBriefs, P = schema.campaignInfluencers, I = schema.influencers;
  const [me] = await db.select({ email: C.email }).from(C).where(eq(C.id, creatorId)).limit(1);
  if (!me) return [];
  const email = me.email.trim().toLowerCase();
  const cols = { id: Camp.id, title: Camp.name, brand: schema.brands.name, productInfo: KB.productInfo, briefId: KB.studioBriefId, at: Camp.updatedAt };
  const [byPerson, bySend] = await Promise.all([
    db.select(cols).from(P)
      .innerJoin(I, eq(I.id, P.influencerId))
      .innerJoin(Camp, eq(Camp.id, P.campaignId))
      .innerJoin(schema.brands, eq(schema.brands.id, Camp.brandId))
      .leftJoin(KB, eq(KB.campaignId, Camp.id))
      .where(and(sql`lower(${I.email}) = ${email}`, eq(Camp.status, "active"), sql`${P.approvalStatus} <> 'dropped'`, sql`${P.contactStatus} <> 'declined'`)),
    db.select(cols).from(S)
      .innerJoin(KB, eq(KB.studioBriefId, S.briefId))
      .innerJoin(Camp, eq(Camp.id, KB.campaignId))
      .innerJoin(schema.brands, eq(schema.brands.id, Camp.brandId))
      .where(and(eq(S.creatorId, creatorId), eq(Camp.status, "active"))),
  ]);
  const campaigns = new Map<string, CampHit>();
  for (const row of [...byPerson, ...bySend]) {
    if (campaigns.has(row.id)) continue;
    campaigns.set(row.id, { id: row.id, title: row.title, brand: row.brand, product: (row.productInfo as { name?: string } | null)?.name ?? null, briefId: row.briefId, at: row.at });
  }
  const briefIds = [...new Set([...campaigns.values()].flatMap((c) => (c.briefId ? [c.briefId] : [])))];
  if (!briefIds.length) return [...campaigns.values()].sort((a, b) => b.at.getTime() - a.at.getTime()).map((c) => ({ id: c.id, title: c.title, brand: c.brand, product: c.product, brief: null }));
  const [briefs, sends] = await Promise.all([
    db.select({ id: BR.id, title: BR.title, body: BR.body, terms: BR.terms, ad: BR.ad }).from(BR).where(inArray(BR.id, briefIds)),
    db.select({ id: S.id, briefId: S.briefId, status: S.status, fee: S.fee, shipping: S.shipping }).from(S).where(and(eq(S.creatorId, creatorId), inArray(S.briefId, briefIds))),
  ]);
  const briefOf = new Map(briefs.map((b) => [b.id, b]));
  const sendOf = new Map(sends.map((s) => [s.briefId, s]));
  return [...campaigns.values()].sort((a, b) => b.at.getTime() - a.at.getTime()).map((c) => {
    const b = c.briefId ? briefOf.get(c.briefId) : undefined;
    if (!b) return { id: c.id, title: c.title, brand: c.brand, product: c.product, brief: null };
    const send = sendOf.get(b.id);
    return {
      id: c.id, title: c.title, brand: c.brand, product: c.product ?? b.body.product?.name ?? null,
      brief: {
        sendId: send?.id ?? null, title: b.title, product: b.body.product?.name ?? null, status: send?.status ?? null,
        fee: send?.fee ?? b.terms.fee, currency: b.terms.currency, due: b.terms.due, tone: b.ad?.tone ?? null, image: b.ad?.image ?? null,
        shipping: send ? shipOf(b.terms.ships, send.status, send.shipping ?? null) : null,
      },
    };
  });
}
