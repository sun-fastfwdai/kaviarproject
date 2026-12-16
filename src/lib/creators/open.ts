import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { db, schema } from "../db";

export type OpenCampaign = { token: string; product: string; brand: string; paid: boolean };

/** Campaigns anyone may apply to: the form is open and the team has put it on the creators page. */
export async function openCampaigns(): Promise<OpenCampaign[]> {
  return read().catch((e) => { console.error("open campaigns", (e as Error).message); return []; }); // the page is worth showing without its list
}

async function read(): Promise<OpenCampaign[]> {
  const F = schema.campaignForms, C = schema.kayCampaigns, B = schema.kayCampaignBriefs, Brand = schema.brands;
  const rows = await db.select({ token: F.token, title: F.title, copy: F.copy, pay: B.compensation, brand: Brand.name }).from(F)
    .innerJoin(C, eq(C.id, F.campaignId)).innerJoin(Brand, eq(Brand.id, C.brandId)).leftJoin(B, eq(B.campaignId, C.id))
    .where(and(eq(F.active, true), eq(F.listed, true), eq(C.status, "active"))).orderBy(desc(F.createdAt)).limit(30);
  return rows.map((r) => ({
    token: r.token, brand: r.brand, product: (r.copy as { product?: string } | null)?.product || r.title || r.brand,
    paid: ((r.pay as { offer?: string } | null)?.offer ?? "gifted") !== "gifted",
  }));
}
