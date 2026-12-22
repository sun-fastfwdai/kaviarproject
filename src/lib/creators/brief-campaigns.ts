import "server-only";
import { eq } from "drizzle-orm";
import { db, schema } from "../db";
import { listKayCampaigns } from "./kay";

export type BriefCampaign = { id: string; title: string; stage: string; live: boolean; creators: number; briefId: string | null; briefTitle: string | null };

/** This brand's creator campaigns, with the creator brief each one has now. A brief page sends itself through one of them. */
export async function briefCampaigns(brandId: string): Promise<BriefCampaign[]> {
  const C = schema.kayCampaigns, B = schema.kayCampaignBriefs, BR = schema.creatorBriefs;
  const [list, links] = await Promise.all([
    listKayCampaigns(brandId),
    db.select({ id: C.id, briefId: B.studioBriefId, briefTitle: BR.title }).from(C).innerJoin(B, eq(B.campaignId, C.id)).leftJoin(BR, eq(BR.id, B.studioBriefId)).where(eq(C.brandId, brandId)),
  ]);
  const linkOf = new Map(links.map((l) => [l.id, l]));
  return list.map((c) => ({
    id: c.id, title: c.title, stage: c.stage, live: c.stage === "live" || c.stage === "complete", creators: c.creators,
    briefId: linkOf.get(c.id)?.briefId ?? null, briefTitle: linkOf.get(c.id)?.briefTitle ?? null,
  }));
}
