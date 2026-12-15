import "server-only";
import { randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import type { CreatorRow } from "./roster";
import { SEND, type BriefBody, type BriefTerms, type Handle, type SendStatus } from "./types";

const C = schema.kayCampaigns;
const B = schema.kayCampaignBriefs;
const I = schema.influencers;
const P = schema.campaignInfluencers;
const D = schema.campaignInfluencerDeals;
const S = schema.shipments;
const Post = schema.contentPosts;

export type KayCampaignRow = {
  id: string; title: string; product: string | null; stage: string; creators: number; due: string | null; fee: number | null; budget: number | null;
};

type BriefJson = { name?: string; offer?: string; fee?: number | null; due?: string; weeks?: number; goal?: string };

export async function listKayCampaigns(brandId: string): Promise<KayCampaignRow[]> {
  const rows = await db.select({
    id: C.id, title: C.name, stage: C.stage, updatedAt: C.updatedAt,
    budget: B.budget, productInfo: B.productInfo, timeline: B.timeline, compensation: B.compensation,
  }).from(C).leftJoin(B, eq(B.campaignId, C.id)).where(eq(C.brandId, brandId)).orderBy(desc(C.updatedAt));
  const counts = rows.length
    ? await db.select({ id: P.campaignId, n: sql<number>`count(*)::int` }).from(P).where(sql`${P.campaignId} in (${sql.join(rows.map((r) => sql`${r.id}::uuid`), sql`, `)})`).groupBy(P.campaignId)
    : [];
  const nOf = new Map(counts.map((c) => [c.id, c.n]));
  return rows.map((r) => {
    const product = (r.productInfo as { name?: string } | null)?.name ?? null;
    const time = r.timeline as { due?: string } | null;
    const pay = r.compensation as { fee?: number | null } | null;
    return { id: r.id, title: r.title, product, stage: r.stage, creators: nOf.get(r.id) ?? 0, due: time?.due ?? null, fee: pay?.fee ?? null, budget: r.budget };
  });
}

export async function createKayCampaign(brandId: string, memberId: string, v: { name: string; product: string; goal: string; budget: number; weeks: number; offer: "gifted" | "paid" | "paid_affiliate"; fee: number | null }): Promise<string> {
  const id = randomUUID();
  const due = new Date();
  due.setUTCDate(due.getUTCDate() + v.weeks * 7);
  const playbook = v.offer === "gifted" ? "product_seeding" : v.offer === "paid_affiliate" ? "affiliate" : "paid_direct";
  await db.insert(C).values({ id, brandId, createdBy: memberId, name: v.name, playbook });
  await db.insert(B).values({
    campaignId: id,
    objective: v.goal,
    budget: v.budget,
    productInfo: { name: v.product },
    timeline: { due: due.toISOString().slice(0, 10), weeks: v.weeks },
    compensation: { fee: v.fee, offer: v.offer } satisfies BriefJson,
    ready: true,
  });
  return id;
}

export type BoardPerson = {
  id: string; name: string; handle: string; followers: string; fee: string; status: string; tone: "" | "green" | "amber" | "red" | "blue";
  lane: "outreach" | "contract" | "seed" | "review" | null;
};
export type KayBoard = {
  id: string; title: string; stage: string; product: string | null; goal: string; offer: string; due: string | null; fee: number | null; budget: number | null; ships: boolean;
  people: BoardPerson[];
  /** The Creative Studio brief this campaign runs. Its creators and their videos show on the board. */
  brief: { id: string; title: string; hooks: string[]; usage: string; usageDays: number | null } | null;
  uploads: { id: string; creator: string; name: string; status: string }[];
};

const followers = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, "")}K` : String(n));

function lane(agreement: string | null, delivery: string | null, posted: boolean): BoardPerson["lane"] {
  if (agreement === "declined" || agreement === "unsubscribed") return null;
  if (posted) return "review";
  if (delivery === "pending" || delivery === "in_transit") return "seed";
  if (agreement === "agreed" || agreement === "verbally_agreed" || agreement === "negotiating") return "contract";
  return "outreach";
}
const toneOf = (agreement: string | null, posted: boolean): BoardPerson["tone"] =>
  posted ? "green" : agreement === "negotiating" ? "amber" : agreement === "agreed" || agreement === "verbally_agreed" ? "blue" : "";

export async function getKayBoard(brandId: string, id: string): Promise<KayBoard | null> {
  const [row] = await db.select({
    id: C.id, title: C.name, stage: C.stage, budget: B.budget, productInfo: B.productInfo, timeline: B.timeline, compensation: B.compensation, objective: B.objective, playbook: C.playbook, briefId: B.studioBriefId,
  }).from(C).leftJoin(B, eq(B.campaignId, C.id)).where(and(eq(C.id, id), eq(C.brandId, brandId))).limit(1);
  if (!row) return null;
  const people = await db.select({
    id: P.id, stage: P.stage, handle: I.handle, name: I.name, followers: I.followers, platform: I.platform,
    agreement: D.agreementStatus, delivery: S.deliveryStatus,
    posted: sql<boolean>`exists (select 1 from content_posts cp where cp.campaign_influencer_id = ${P.id} and cp.status in ('submitted', 'approved', 'posted'))`,
  }).from(P).innerJoin(I, eq(I.id, P.influencerId)).leftJoin(D, eq(D.campaignInfluencerId, P.id)).leftJoin(S, eq(S.campaignInfluencerId, P.id)).where(eq(P.campaignId, id));
  const pay = row.compensation as { fee?: number | null; offer?: string } | null;
  const time = row.timeline as { due?: string } | null;
  const fee = pay?.fee ?? null;
  const usd = (n: number | null) => (n == null ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n));
  const studio = row.briefId ? await studioSide(brandId, row.briefId, usd) : null;
  return {
    id: row.id, title: row.title, stage: row.stage, product: (row.productInfo as { name?: string } | null)?.name ?? null,
    goal: row.objective ?? "", offer: pay?.offer ?? row.playbook, due: time?.due ?? null, fee, budget: row.budget, ships: row.playbook !== "paid_direct",
    people: people.map((p) => ({
      id: p.id, name: p.name || p.handle, handle: `@${p.handle}`, followers: followers(p.followers), fee: usd(fee),
      status: p.posted ? "Content in" : p.agreement && p.agreement !== "none" ? p.agreement.replaceAll("_", " ") : p.stage,
      tone: toneOf(p.agreement, p.posted), lane: lane(p.agreement, p.delivery, p.posted),
    })).concat(studio?.people ?? []),
    brief: studio?.brief ?? null, uploads: studio?.uploads ?? [],
  };
}

const BR = schema.creatorBriefs, SD = schema.creatorSends, CR = schema.creators, UP = schema.creatorUploads;
/** The brief a campaign runs: the creators it was sent to, placed in the same four lanes, and the videos they sent in. */
async function studioSide(brandId: string, briefId: string, usd: (n: number | null) => string): Promise<Pick<KayBoard, "people" | "uploads"> & { brief: NonNullable<KayBoard["brief"]> } | null> {
  const [b] = await db.select({ id: BR.id, title: BR.title, body: BR.body, terms: BR.terms }).from(BR).where(and(eq(BR.id, briefId), eq(BR.brandId, brandId))).limit(1);
  if (!b) return null;
  const body = b.body as BriefBody, terms = b.terms as BriefTerms;
  const sends = await db.select({ id: SD.id, status: SD.status, fee: SD.fee, name: CR.name, email: CR.email, handles: CR.handles }).from(SD).innerJoin(CR, eq(CR.id, SD.creatorId)).where(eq(SD.briefId, briefId));
  const ups = sends.length
    ? await db.select({ id: UP.id, sendId: UP.sendId, name: UP.name, status: UP.status }).from(UP).where(sql`${UP.sendId} in (${sql.join(sends.map((s) => sql`${s.id}::uuid`), sql`, `)})`).orderBy(desc(UP.createdAt))
    : [];
  const laneOf = (s: SendStatus): BoardPerson["lane"] => (s === "declined" ? null : s === "sent" || s === "opened" ? "outreach" : s === "accepted" ? (terms.ships ? "seed" : "contract") : "review");
  return {
    brief: { id: b.id, title: b.title, hooks: body.hooks.filter((h) => h.trim()), usage: terms.usage, usageDays: terms.usageDays },
    people: sends.map((s) => {
      const top = [...(s.handles as Handle[])].sort((x, y) => (y.followers ?? 0) - (x.followers ?? 0))[0];
      return { id: s.id, name: s.name, handle: top ? `@${top.handle}` : s.email, followers: top?.followers != null ? followers(top.followers) : "—", fee: usd(s.fee ?? terms.fee), status: SEND[s.status].label, tone: SEND[s.status].tone, lane: laneOf(s.status) };
    }),
    uploads: ups.map((u) => ({ id: u.id, creator: sends.find((s) => s.id === u.sendId)?.name ?? "", name: u.name, status: u.status === "review" ? "To review" : u.status === "changes" ? "Changes asked" : "Approved" })),
  };
}

/** Give a campaign its brief, or take it off (null). Both must belong to the brand. */
export async function assignBrief(brandId: string, campaignId: string, briefId: string | null): Promise<boolean> {
  const [c] = await db.select({ id: C.id }).from(C).where(and(eq(C.id, campaignId), eq(C.brandId, brandId))).limit(1);
  if (!c) return false;
  if (briefId) { const [b] = await db.select({ id: BR.id }).from(BR).where(and(eq(BR.id, briefId), eq(BR.brandId, brandId))).limit(1); if (!b) return false; }
  await db.update(B).set({ studioBriefId: briefId, updatedAt: new Date() }).where(eq(B.campaignId, campaignId));
  await db.update(C).set({ updatedAt: new Date() }).where(eq(C.id, campaignId));
  return true;
}

/** Add one roster row per handle. The pool lists these rows. */
export async function addInfluencer(v: { name: string; email: string; niche: string | null; country: string | null; handles: { platform: string; handle: string }[] }): Promise<{ id: string } | { error: string }> {
  const handles = v.handles.filter((h) => h.handle);
  if (!handles.length) return { error: "Add an Instagram or TikTok handle." };
  try {
    const rows = await db.insert(I).values(handles.map((h) => ({
      handle: h.handle, platform: h.platform, name: v.name, email: v.email, followers: 0,
      niche: v.niche ? [v.niche] : null, locationCountry: v.country,
    }))).returning({ id: I.id });
    const id = rows[0]?.id;
    return id ? { id } : { error: "That creator couldn’t be added." };
  } catch (e) {
    const code = (e as { code?: string; cause?: { code?: string } }).code ?? (e as { cause?: { code?: string } }).cause?.code;
    if (code === "23505") return { error: "That handle is already on the list." };
    throw e;
  }
}

/** The Kay roster, biggest accounts first. */
export async function listInfluencers(limit = 10000): Promise<CreatorRow[]> {
  const rows = await db.select({
    id: I.id, handle: I.handle, platform: I.platform, name: I.name, email: I.email, followers: I.followers, niche: I.niche, country: I.locationCountry,
  }).from(I).orderBy(desc(I.followers)).limit(limit);
  return rows.map((r) => ({
    id: r.id, name: r.name || r.handle, email: r.email || "", niche: r.niche?.[0] ?? r.platform, country: r.country,
    handles: [{ platform: r.platform, handle: r.handle, followers: r.followers }] satisfies Handle[],
    rate: null, address: null, sample: false, invited: false, seenAt: null, active: 0, approved: 0,
  }));
}
