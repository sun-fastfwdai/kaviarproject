import "server-only";
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { db, schema } from "../db";
import { copyStored, removeStored } from "./files";

/**
 * Ads the team makes from creators' videos. Every cut of a video is kept here with the team; the brand sees one only once it is
 * published.
 */
const G = schema.ugcAds, U = schema.creatorUploads, S = schema.creatorSends, C = schema.creators, BR = schema.creatorBriefs;
export const cutPath = (briefId: string, id: string) => `ugc/${briefId}/${id}`;

export type UgcAd = { id: string; briefId: string; name: string; mime: string; size: number; published: string | null; createdAt: string; uploadId: string | null; creator: string | null };
const cols = { id: G.id, briefId: G.briefId, name: G.name, mime: G.mime, size: G.size, publishedAt: G.publishedAt, createdAt: G.createdAt, uploadId: G.uploadId, creator: C.name };
type Row = { id: string; briefId: string; name: string; mime: string; size: number; publishedAt: Date | null; createdAt: Date; uploadId: string | null; creator: string | null };
const shape = (r: Row): UgcAd => ({ id: r.id, briefId: r.briefId, name: r.name, mime: r.mime, size: r.size, published: r.publishedAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString(), uploadId: r.uploadId, creator: r.creator });

/** A brief's ads, newest first. `published` keeps only what the brand may see. */
export async function listUgcAds(brandId: string, briefId: string, published = false): Promise<UgcAd[]> {
  const rows = await db.select(cols).from(G).leftJoin(U, eq(U.id, G.uploadId)).leftJoin(S, eq(S.id, U.sendId)).leftJoin(C, eq(C.id, S.creatorId))
    .where(and(eq(G.brandId, brandId), eq(G.briefId, briefId), published ? isNotNull(G.publishedAt) : undefined)).orderBy(desc(G.createdAt));
  return rows.map(shape);
}

/** Approved videos an ad can be cut from. */
export type UgcSource = { id: string; creator: string; label: string; mime: string };
export async function ugcSources(brandId: string, briefId: string): Promise<UgcSource[]> {
  const rows = await db.select({ id: U.id, slot: U.slot, mime: U.mime, creator: C.name, body: BR.body }).from(U).innerJoin(S, eq(S.id, U.sendId)).innerJoin(BR, eq(BR.id, S.briefId)).innerJoin(C, eq(C.id, S.creatorId))
    .where(and(eq(BR.brandId, brandId), eq(BR.id, briefId), eq(U.status, "approved"))).orderBy(desc(U.createdAt));
  return rows.filter((r) => r.slot >= 0 && r.mime.startsWith("video/")).map((r) => ({ id: r.id, creator: r.creator, label: r.body.deliverables[r.slot]?.label ?? `Video ${r.slot + 1}`, mime: r.mime }));
}

/** The brief an ad is being added to, checked against the brand; and the video it is cut from, when one is named. */
export async function ugcTarget(brandId: string, briefId: string, uploadId: string | null): Promise<boolean> {
  const [b] = await db.select({ id: BR.id }).from(BR).where(and(eq(BR.id, briefId), eq(BR.brandId, brandId))).limit(1);
  if (!b) return false;
  if (!uploadId) return true;
  const [u] = await db.select({ id: U.id }).from(U).innerJoin(S, eq(S.id, U.sendId)).where(and(eq(U.id, uploadId), eq(S.briefId, briefId))).limit(1);
  return Boolean(u);
}

export async function recordUgcAd(v: { id: string; brandId: string; briefId: string; uploadId: string | null; name: string; mime: string; size: number; stored: string | null; data: Buffer | null; memberId: string }) {
  await db.insert(G).values({ id: v.id, brandId: v.brandId, briefId: v.briefId, uploadId: v.uploadId, name: v.name.trim().slice(0, 80) || "Ad", mime: v.mime, size: v.size, stored: v.stored, data: v.data, createdBy: v.memberId });
}

/** An approved video used as an ad as it is: a second copy, so the creator's upload stays as it was sent. */
export async function copyAsAd(brandId: string, memberId: string, briefId: string, uploadId: string, name: string): Promise<boolean> {
  const [u] = await db.select({ mime: U.mime, size: U.size, stored: U.stored, data: U.data }).from(U).innerJoin(S, eq(S.id, U.sendId)).innerJoin(BR, eq(BR.id, S.briefId))
    .where(and(eq(U.id, uploadId), eq(S.briefId, briefId), eq(BR.brandId, brandId), eq(U.status, "approved"))).limit(1);
  if (!u) return false;
  const id = randomUUID();
  if (u.stored) {
    if (!(await copyStored(u.stored, cutPath(briefId, id)))) return false;
    await recordUgcAd({ id, brandId, briefId, uploadId, name, mime: u.mime, size: u.size, stored: cutPath(briefId, id), data: null, memberId });
  } else {
    if (!u.data?.length) return false;
    await recordUgcAd({ id, brandId, briefId, uploadId, name, mime: u.mime, size: u.size, stored: null, data: Buffer.from(u.data), memberId });
  }
  return true;
}

export async function publishUgcAd(brandId: string, id: string, on: boolean): Promise<void> {
  await db.update(G).set({ publishedAt: on ? new Date() : null }).where(and(eq(G.brandId, brandId), eq(G.id, id)));
}

export async function removeUgcAd(brandId: string, id: string): Promise<void> {
  const [r] = await db.delete(G).where(and(eq(G.brandId, brandId), eq(G.id, id))).returning({ stored: G.stored });
  if (r?.stored) await removeStored(r.stored);
}

/** One ad's file, for whoever may open it: the team always, a brand login once it is published. */
export async function ugcFile(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [r] = await db.select({ id: G.id, brandId: G.brandId, name: G.name, mime: G.mime, stored: G.stored, publishedAt: G.publishedAt }).from(G).where(eq(G.id, id)).limit(1);
  return r ?? null;
}
export async function ugcBytes(id: string): Promise<Buffer | null> {
  const [r] = await db.select({ data: G.data }).from(G).where(eq(G.id, id)).limit(1);
  return r?.data ? Buffer.from(r.data) : null;
}

/** How many ads each brief has, and how many of them the brand can see. */
export async function ugcCounts(briefIds: string[]): Promise<Map<string, { all: number; published: number }>> {
  const out = new Map<string, { all: number; published: number }>();
  if (!briefIds.length) return out;
  for (const r of await db.select({ briefId: G.briefId, publishedAt: G.publishedAt }).from(G).where(inArray(G.briefId, briefIds))) {
    const n = out.get(r.briefId) ?? { all: 0, published: 0 };
    n.all++; if (r.publishedAt) n.published++;
    out.set(r.briefId, n);
  }
  return out;
}
