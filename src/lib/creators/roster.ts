import "server-only";
import { desc, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { hashPassword, randomToken } from "../crypto";
import type { Handle } from "./types";

/** The creator list. Kaviar reads people from its own table. Example rows that were seeded earlier stay in the database and are left out of every list. */
const C = schema.creators;
export type CreatorRow = {
  id: string; name: string; email: string; niche: string | null; country: string | null; handles: Handle[]; rate: number | null; address: string | null;
  sample: boolean; invited: boolean; applied: boolean; seenAt: Date | null; active: number; approved: number;
};

export async function listCreators(): Promise<CreatorRow[]> {
  const rows = await db.select({
    id: C.id, name: C.name, email: C.email, niche: C.niche, country: C.country, handles: C.handles, rate: C.rate, address: C.address, sample: C.isSample,
    invited: sql<boolean>`${C.passwordHash} is not null`, applied: sql<boolean>`${C.appliedAt} is not null`, seenAt: C.seenAt,
    active: sql<number>`(select count(*)::int from creator_sends s where s.creator_id = ${C.id} and s.status not in ('declined', 'approved'))`,
    approved: sql<number>`(select count(*)::int from creator_sends s where s.creator_id = ${C.id} and s.status = 'approved')`,
  }).from(C).where(eq(C.isSample, false)).orderBy(desc(C.createdAt), C.name);
  return rows;
}

/** A new creator on the list (a real person the team adds by hand). */
export async function addCreator(v: { name: string; email: string; niche: string | null; country: string | null; rate: number | null; handles: Handle[] }): Promise<{ id: string } | { error: string }> {
  const [hit] = await db.select({ id: C.id }).from(C).where(eq(C.email, v.email)).limit(1);
  if (hit) return { error: "That email is already on the list." };
  const [row] = await db.insert(C).values({ ...v, isSample: false, approvedAt: new Date() }).returning({ id: C.id });
  return row;
}

/**
 * Give a creator their first sign-in: a one-time password, kept only as a hash. Returns the password once, for the invite email — it is
 * never stored in the clear. A creator who already has a sign-in keeps it (null): a second brief must not break the first email's password.
 */
export async function inviteLogin(creatorId: string): Promise<string | null> {
  const [c] = await db.select({ hash: C.passwordHash, sample: C.isSample }).from(C).where(eq(C.id, creatorId)).limit(1);
  if (!c || c.sample || c.hash) return null;
  return newPassword(creatorId);
}

/** A new sign-in for a creator who lost theirs. The old password stops working and they are signed out everywhere. */
export async function resetLogin(creatorId: string): Promise<{ email: string; password: string } | null> {
  const [c] = await db.select({ email: C.email, sample: C.isSample }).from(C).where(eq(C.id, creatorId)).limit(1);
  if (!c || c.sample) return null;
  const password = await newPassword(creatorId);
  await db.delete(schema.creatorSessions).where(eq(schema.creatorSessions.creatorId, creatorId));
  return { email: c.email, password };
}

async function newPassword(creatorId: string): Promise<string> {
  const password = randomToken(9);
  await db.update(C).set({ passwordHash: await hashPassword(password), invitedAt: new Date() }).where(eq(C.id, creatorId));
  return password;
}
