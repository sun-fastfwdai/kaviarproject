import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db";
import type { CreatorEventKind } from "../db/schema";

/**
 * What each creator has reached, one row a step. The launch check counts these rows, so every step a creator takes writes its own.
 * Writing one never breaks the thing being recorded: a mail that left must not look failed because its count couldn't be kept.
 */
const V = schema.creatorEvents, CI = schema.campaignInfluencers, I = schema.influencers, C = schema.creators, B = schema.kayCampaignBriefs, S = schema.creatorSends;

export type EventIn = { kind: CreatorEventKind; key: string; campaignId?: string | null; person?: string | null; creatorId?: string | null; meta?: Record<string, unknown>; at?: Date };

/** True the first time this step is written for them. */
export async function record(v: EventIn): Promise<boolean> {
  try {
    const campaignId = v.campaignId ?? (v.person ? (await db.select({ id: CI.campaignId }).from(CI).where(eq(CI.id, v.person)).limit(1))[0]?.id ?? null : null);
    const made = await db.insert(V).values({ kind: v.kind, dedupeKey: `${v.kind}:${v.key}`.slice(0, 300), campaignId, campaignInfluencerId: v.person ?? null, creatorId: v.creatorId ?? null, meta: v.meta ?? {}, ...(v.at ? { at: v.at } : {}) }).onConflictDoNothing({ target: V.dedupeKey }).returning({ id: V.id });
    return made.length > 0;
  } catch (e) {
    console.error("[creator event]", v.kind, (e as Error).message.slice(0, 160));
    return false;
  }
}

/** Everywhere a portal creator sits on a campaign: joined on the email both lists keep. */
export async function placesOf(creatorId: string): Promise<{ person: string; campaignId: string }[]> {
  return db.select({ person: CI.id, campaignId: CI.campaignId }).from(CI).innerJoin(I, eq(I.id, CI.influencerId)).innerJoin(C, sql`lower(trim(${I.email})) = lower(${C.email})`).where(eq(C.id, creatorId));
}

/** A step a portal creator took, written on each campaign they are on. */
export async function recordCreator(creatorId: string, kind: CreatorEventKind, key: string, meta?: Record<string, unknown>): Promise<void> {
  try {
    const places = await placesOf(creatorId);
    if (!places.length) return void await record({ kind, key: `${creatorId}:${key}`, creatorId, meta });
    for (const p of places) await record({ kind, key: `${p.person}:${key}`, person: p.person, campaignId: p.campaignId, creatorId, meta });
  } catch (e) {
    console.error("[creator event]", kind, (e as Error).message.slice(0, 160));
  }
}

/** The same, for a step taken on one brief: only the campaigns running that brief. */
export async function recordSend(sendId: string, kind: CreatorEventKind, meta?: Record<string, unknown>): Promise<void> {
  try {
    const rows = await db.select({ creatorId: S.creatorId, campaignId: B.campaignId }).from(S).leftJoin(B, eq(B.studioBriefId, S.briefId)).where(eq(S.id, sendId));
    if (!rows.length) return;
    const places = await placesOf(rows[0].creatorId), on = places.filter((p) => rows.some((r) => r.campaignId === p.campaignId));
    if (!on.length) return void await record({ kind, key: sendId, creatorId: rows[0].creatorId, campaignId: rows[0].campaignId, meta });
    for (const p of on) await record({ kind, key: `${p.person}:${sendId}`, person: p.person, campaignId: p.campaignId, creatorId: rows[0].creatorId, meta });
  } catch (e) {
    console.error("[creator event]", kind, (e as Error).message.slice(0, 160));
  }
}

/** Whether the agent wrote this email, or the team did. */
export async function byAgent(draftId: string): Promise<boolean> {
  return Boolean((await db.select({ id: V.id }).from(V).where(eq(V.dedupeKey, `agent_drafted:${draftId}`)).limit(1)).length);
}

/** How many different people on a campaign reached each step. */
export async function reached(campaignId: string, kinds: CreatorEventKind[]): Promise<Map<CreatorEventKind, Set<string>>> {
  const rows = await db.select({ kind: V.kind, person: V.campaignInfluencerId }).from(V).where(and(eq(V.campaignId, campaignId), inArray(V.kind, kinds)));
  const out = new Map<CreatorEventKind, Set<string>>(kinds.map((k) => [k, new Set<string>()]));
  for (const r of rows) if (r.person) out.get(r.kind)?.add(r.person);
  return out;
}
