import "server-only";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "../db";
import { listUgcAds, ugcCounts, type UgcAd } from "./ugc";
import { stageOf, type Handle, type SendStatus, type ShipStatus, type Stage, type UploadStatus } from "./types";

/**
 * What a brand sees of its creator campaigns in the brand portal: who was asked and where each of them is, the videos they sent in,
 * and the ads published to the brand. It reads only; no emails, no fees, and never the example creators.
 */
const BR = schema.creatorBriefs, S = schema.creatorSends, C = schema.creators, U = schema.creatorUploads;
const IN: SendStatus[] = ["accepted", "changes", "submitted", "approved"];

type SendRow = { id: string; briefId: string; status: SendStatus };
type UpRow = { id: string; sendId: string; slot: number; version: number; status: UploadStatus; mime: string; createdAt: Date };
/** The newest version of each video, per creator. Raw footage is left out. */
async function videos(sendIds: string[]): Promise<UpRow[]> {
  if (!sendIds.length) return [];
  const rows = await db.select({ id: U.id, sendId: U.sendId, slot: U.slot, version: U.version, status: U.status, mime: U.mime, createdAt: U.createdAt }).from(U).where(inArray(U.sendId, sendIds)).orderBy(asc(U.slot), desc(U.version));
  const seen = new Set<string>();
  return rows.filter((r) => { const k = `${r.sendId}:${r.slot}`; if (r.slot < 0 || seen.has(k)) return false; seen.add(k); return true; });
}

export type BrandCampaign = { id: string; title: string; product: string | null; image: string | null; tone: string | null; due: string | null; stage: Stage; invited: number; accepted: number; videos: number; approved: number; ads: number };

/** The brand portal lists the same creator campaigns the admin runs, including ones that do not have a brief or an invite yet. */
export async function brandCampaigns(brandId: string): Promise<BrandCampaign[]> {
  const Camp = schema.kayCampaigns, KB = schema.kayCampaignBriefs;
  const camps = await db.select({ id: Camp.id, title: Camp.name, stage: Camp.stage, updatedAt: Camp.updatedAt, productInfo: KB.productInfo, timeline: KB.timeline, briefId: KB.studioBriefId })
    .from(Camp).leftJoin(KB, eq(KB.campaignId, Camp.id)).where(eq(Camp.brandId, brandId)).orderBy(desc(Camp.updatedAt));
  if (!camps.length) return [];
  const briefIds = camps.flatMap((c) => (c.briefId ? [c.briefId] : []));
  const [briefs, sends, ads] = await Promise.all([
    briefIds.length ? db.select({ id: BR.id, body: BR.body, terms: BR.terms, ad: BR.ad }).from(BR).where(inArray(BR.id, briefIds)) : [],
    briefIds.length ? db.select({ id: S.id, briefId: S.briefId, status: S.status }).from(S).innerJoin(C, eq(C.id, S.creatorId)).where(and(inArray(S.briefId, briefIds), eq(C.isSample, false))) : [] as SendRow[],
    ugcCounts(briefIds),
  ]);
  const [ups] = await Promise.all([videos(sends.map((s) => s.id))]);
  return camps.map((c) => {
    const brief = briefs.find((b) => b.id === c.briefId);
    const mine = sends.filter((s) => s.briefId === c.briefId);
    const ids = new Set(mine.map((s) => s.id));
    const v = ups.filter((u) => ids.has(u.sendId));
    const time = c.timeline as { due?: string } | null;
    const product = brief?.body.product?.name ?? (c.productInfo as { name?: string } | null)?.name ?? null;
    const stage: Stage = mine.length ? stageOf(mine.map((s) => s.status)) : c.stage === "live" || c.stage === "recruiting" ? "sent" : "draft";
    return {
      id: c.id, title: c.title, product: product || null, image: brief?.body.product?.image ?? null, tone: brief?.ad?.tone ?? null, due: brief?.terms.due ?? time?.due ?? null, stage,
      invited: mine.length, accepted: mine.filter((s) => IN.includes(s.status)).length, videos: v.length, approved: v.filter((u) => u.status === "approved").length, ads: c.briefId ? ads.get(c.briefId)?.published ?? 0 : 0,
    };
  });
}

export type BrandCreator = { id: string; name: string; handle: string | null; platform: string | null; followers: number | null; status: SendStatus; shipping: ShipStatus | null; signed: boolean };
export type BrandVideo = { id: string; creator: string; label: string; status: UploadStatus; mime: string; at: string };
export type BrandCampaignView = BrandCampaign & { ships: boolean; creators: BrandCreator[]; content: BrandVideo[]; published: UgcAd[] };
export async function brandCampaign(brandId: string, id: string): Promise<BrandCampaignView | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const Camp = schema.kayCampaigns, KB = schema.kayCampaignBriefs;
  const [camp] = await db.select({ id: Camp.id, title: Camp.name, stage: Camp.stage, productInfo: KB.productInfo, timeline: KB.timeline, briefId: KB.studioBriefId }).from(Camp).leftJoin(KB, eq(KB.campaignId, Camp.id)).where(and(eq(Camp.id, id), eq(Camp.brandId, brandId))).limit(1);
  if (camp) {
    const row = (await brandCampaigns(brandId)).find((c) => c.id === camp.id);
    if (!row) return null;
    if (!camp.briefId) return { ...row, ships: false, creators: [], content: [], published: [] };
    const full = await briefCampaign(brandId, camp.briefId);
    return full ? { ...full, id: camp.id, title: camp.title, product: row.product, due: row.due, stage: row.stage } : { ...row, ships: false, creators: [], content: [], published: [] };
  }
  return briefCampaign(brandId, id);
}

async function briefCampaign(brandId: string, id: string): Promise<BrandCampaignView | null> {
  const [b] = await db.select({ id: BR.id, title: BR.title, body: BR.body, terms: BR.terms, ad: BR.ad }).from(BR).where(and(eq(BR.brandId, brandId), eq(BR.id, id))).limit(1);
  if (!b) return null;
  const sends = await db.select({ id: S.id, status: S.status, shipping: S.shipping, agreement: S.agreement, name: C.name, handles: C.handles }).from(S).innerJoin(C, eq(C.id, S.creatorId))
    .where(and(eq(S.briefId, id), eq(C.isSample, false))).orderBy(asc(S.createdAt));
  const [ups, published] = await Promise.all([videos(sends.map((s) => s.id)), listUgcAds(brandId, id, true)]);
  const ships = b.terms.ships;
  return {
    id: b.id, title: b.title, product: b.body.product?.name ?? null, image: b.body.product?.image ?? null, tone: b.ad?.tone ?? null, due: b.terms.due, stage: stageOf(sends.map((s) => s.status)), ships,
    invited: sends.length, accepted: sends.filter((s) => IN.includes(s.status)).length, videos: ups.length, approved: ups.filter((u) => u.status === "approved").length, ads: published.length,
    creators: sends.map((s) => {
      const top = [...(s.handles as Handle[])].sort((x, y) => (y.followers ?? 0) - (x.followers ?? 0))[0];
      return { id: s.id, name: s.name, handle: top?.handle ?? null, platform: top?.platform ?? null, followers: top?.followers ?? null, status: s.status, signed: Boolean(s.agreement), shipping: ships && IN.includes(s.status) ? s.shipping?.status ?? "preparing" : null };
    }),
    content: ups.map((u) => ({ id: u.id, creator: sends.find((s) => s.id === u.sendId)?.name ?? "", label: b.body.deliverables[u.slot]?.label ?? `Video ${u.slot + 1}`, status: u.status, mime: u.mime, at: u.createdAt.toISOString() })).sort((x, y) => y.at.localeCompare(x.at)),
    published,
  };
}
