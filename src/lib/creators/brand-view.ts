import "server-only";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { withDbRetry } from "../db/retry";
import { listUgcAds, ugcCounts, type UgcAd } from "./ugc";
import { snapshotOf } from "../tikhub/read-post";
import { uniqueVideos } from "./post-url";
import { onCampaign } from "./on";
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

const Person = schema.campaignInfluencers, Inf = schema.influencers, Post = schema.contentPosts;

async function assignedCounts(campaignIds: string[]): Promise<Map<string, number>> {
  if (!campaignIds.length) return new Map();
  const rows = await db.select({ id: Person.campaignId, n: sql<number>`count(*)::int` }).from(Person)
    .where(and(inArray(Person.campaignId, campaignIds), onCampaign)).groupBy(Person.campaignId);
  return new Map(rows.map((r) => [r.id, r.n]));
}

/** Live posts saved on a campaign, counted once per link. */
async function postedCounts(campaignIds: string[]): Promise<Map<string, number>> {
  if (!campaignIds.length) return new Map();
  const rows = await db.select({ id: Person.campaignId, n: sql<number>`count(*)::int` }).from(Post)
    .innerJoin(Person, eq(Person.id, Post.campaignInfluencerId))
    .where(and(inArray(Person.campaignId, campaignIds), sql`${Post.postUrl} is not null`))
    .groupBy(Person.campaignId);
  return new Map(rows.map((r) => [r.id, r.n]));
}

const creatorStatus = (approval: string, posted: boolean): SendStatus =>
  approval === "dropped" || approval === "rejected" || approval === "declined" ? "declined" : posted ? "approved" : approval === "approved" ? "accepted" : "sent";

/** Creators assigned on the campaign itself, and the live TikTok or Instagram posts they put up. */
async function liveRoster(campaignId: string): Promise<{ creators: BrandCreator[]; posts: BrandVideo[] }> {
  const people = await db.select({ id: Person.id, approval: Person.approvalStatus, name: Inf.name, handle: Inf.handle, platform: Inf.platform, followers: Inf.followers })
    .from(Person).innerJoin(Inf, eq(Inf.id, Person.influencerId)).where(and(eq(Person.campaignId, campaignId), onCampaign)).orderBy(asc(Inf.name));
  const ids = people.map((p) => p.id);
  const rows = ids.length ? await db.select({ id: Post.id, ci: Post.campaignInfluencerId, url: Post.postUrl, snapshot: Post.engagementSnapshot, at: Post.updatedAt }).from(Post).where(inArray(Post.campaignInfluencerId, ids)) : [];
  const posted = new Set(rows.filter((r) => r.url).map((r) => r.ci));
  return {
    creators: people.map((p) => ({ id: p.id, name: p.name || p.handle, handle: p.handle, platform: p.platform, followers: p.followers, status: creatorStatus(p.approval, posted.has(p.id)), shipping: null, signed: false })),
    posts: uniqueVideos(rows.filter((r): r is typeof r & { url: string } => Boolean(r.url)), (r) => r.url).map((r) => {
      const who = people.find((p) => p.id === r.ci);
      const snap = snapshotOf(r.snapshot);
      return {
        id: r.id, creator: who?.name || who?.handle || "Creator", label: who?.handle ? `@${who.handle.replace(/^@/, "")}` : "Live post",
        status: "approved" as const, mime: snap?.video ? "video/mp4" : "text/uri-list", at: snap?.postedAt ?? r.at.toISOString(),
        src: snap?.video ?? null, cover: snap?.cover ?? null, href: r.url, views: snap?.views ?? null, likes: snap?.likes ?? null,
      };
    }).sort((a, b) => (b.views ?? -1) - (a.views ?? -1)),
  };
}

export type BrandLivePost = {
  id: string; creator: string; handle: string; url: string; campaignId: string; campaign: string; stat: ReturnType<typeof snapshotOf>;
};

export type BrandCampaignChoice = { id: string; name: string };

/** Campaigns a brand can filter its creator videos by, including ones that have no live post yet. */
export async function brandCampaignChoices(brandId: string): Promise<BrandCampaignChoice[]> {
  const Camp = schema.kayCampaigns;
  return withDbRetry(() => db.select({ id: Camp.id, name: Camp.name }).from(Camp).where(eq(Camp.brandId, brandId)).orderBy(desc(Camp.updatedAt)));
}

/** Every live post on the brand, across its campaigns. */
export async function brandLiveVideos(brandId: string): Promise<BrandLivePost[]> {
  const Camp = schema.kayCampaigns;
  const rows = await withDbRetry(() => db.select({
    id: Post.id, url: Post.postUrl, snapshot: Post.engagementSnapshot,
    name: Inf.name, handle: Inf.handle, campaignId: Camp.id, campaign: Camp.name,
  }).from(Post)
    .innerJoin(Person, eq(Person.id, Post.campaignInfluencerId))
    .innerJoin(Inf, eq(Inf.id, Person.influencerId))
    .innerJoin(Camp, eq(Camp.id, Person.campaignId))
    .where(and(eq(Camp.brandId, brandId), sql`${Post.postUrl} is not null`, sql`${Person.approvalStatus} <> 'dropped'`)));
  return uniqueVideos(rows.filter((r): r is typeof r & { url: string } => Boolean(r.url)), (r) => r.url, (r) => r.campaignId).map((r) => ({
    id: r.id, creator: r.name || r.handle, handle: `@${r.handle.replace(/^@/, "")}`, url: r.url,
    campaignId: r.campaignId, campaign: r.campaign, stat: snapshotOf(r.snapshot),
  }));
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
  const ids = camps.map((c) => c.id);
  const [ups, posted, assigned] = await Promise.all([videos(sends.map((s) => s.id)), postedCounts(ids), assignedCounts(ids)]);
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
      invited: mine.length || assigned.get(c.id) || 0, accepted: mine.length ? mine.filter((s) => IN.includes(s.status)).length : 0, videos: v.length + (posted.get(c.id) ?? 0), approved: v.filter((u) => u.status === "approved").length, ads: c.briefId ? ads.get(c.briefId)?.published ?? 0 : 0,
    };
  });
}

export type BrandCreator = { id: string; name: string; handle: string | null; platform: string | null; followers: number | null; status: SendStatus; shipping: ShipStatus | null; signed: boolean };
export type BrandVideo = {
  id: string; creator: string; label: string; status: UploadStatus; mime: string; at: string;
  /** A live post's playable file and cover, when the video is on TikTok or Instagram rather than stored here. */
  src?: string | null; cover?: string | null; href?: string | null; views?: number | null; likes?: number | null;
};
export type BrandCampaignView = BrandCampaign & { ships: boolean; creators: BrandCreator[]; content: BrandVideo[]; published: UgcAd[] };
export async function brandCampaign(brandId: string, id: string): Promise<BrandCampaignView | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const Camp = schema.kayCampaigns, KB = schema.kayCampaignBriefs;
  const [camp] = await db.select({ id: Camp.id, title: Camp.name, stage: Camp.stage, productInfo: KB.productInfo, timeline: KB.timeline, briefId: KB.studioBriefId }).from(Camp).leftJoin(KB, eq(KB.campaignId, Camp.id)).where(and(eq(Camp.id, id), eq(Camp.brandId, brandId))).limit(1);
  if (camp) {
    const row = (await brandCampaigns(brandId)).find((c) => c.id === camp.id);
    if (!row) return null;
    const live = await liveRoster(camp.id);
    if (!camp.briefId) return { ...row, ships: false, creators: live.creators, content: live.posts, published: [] };
    const full = await briefCampaign(brandId, camp.briefId);
    if (!full) return { ...row, ships: false, creators: live.creators, content: live.posts, published: [] };
    return { ...full, id: camp.id, title: camp.title, product: row.product, due: row.due, stage: row.stage, creators: full.creators.length ? full.creators : live.creators, content: [...live.posts, ...full.content], videos: full.videos + live.posts.length };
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

/**
 * What a brand sees of its creator work. The creator list is internal (Sun, Dec 18 2026): a brand that has it can hire the creators
 * around Kaviar. So a brand gets the videos, their numbers and how far a campaign has got, never names, handles, follower counts or
 * post links, and none of it is sent to the browser either.
 */
export const unnamedPost = (p: BrandLivePost) => ({
  id: p.id, postId: p.id, creator: "", handle: "", url: null, platform: /instagram\.com/i.test(p.url) ? "instagram" : /tiktok\.com/i.test(p.url) ? "tiktok" : "other", campaignId: p.campaignId, campaign: p.campaign, stat: p.stat,
});
export type BrandProgress = { creators: number; signed: number; delivered: number | null; approved: number; posted: number };
export type BrandCampaignShown = Pick<BrandCampaignView, "title" | "product" | "due" | "stage"> & { progress: BrandProgress; published: { id: string; name: string; mime: string; published: string | null }[] };
export function shownToBrand(c: BrandCampaignView, posted: number): BrandCampaignShown {
  const on = c.creators.filter((p) => p.status !== "declined");
  return {
    title: c.title, product: c.product, due: c.due, stage: c.stage,
    progress: { creators: on.length, signed: on.filter((p) => p.signed).length, delivered: c.ships ? on.filter((p) => p.shipping === "delivered").length : null, approved: on.filter((p) => p.status === "approved").length, posted },
    published: c.published.map((a) => ({ id: a.id, name: a.name, mime: a.mime, published: a.published })),
  };
}
