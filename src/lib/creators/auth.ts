import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { and, eq, gt, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { randomToken, sha256 } from "../crypto";

/**
 * Creators have their own sign-in, cookie and sessions. A creator is never a Kaviar member: nothing a creator holds opens the admin or
 * a brand portal, and every creator page reads only what belongs to that creator.
 */
export const CREATOR_COOKIE = "kv_creator";
const DAYS = 30;
const C = schema.creators, S = schema.creatorSessions;
export type Creator = { id: string; name: string; email: string };

export async function createCreatorSession(creatorId: string) {
  const token = randomToken(), expiresAt = new Date(Date.now() + DAYS * 864e5);
  await db.insert(S).values({ id: sha256(token), creatorId, expiresAt });
  (await cookies()).set(CREATOR_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", expires: expiresAt });
}

export async function destroyCreatorSession() {
  const jar = await cookies(), token = jar.get(CREATOR_COOKIE)?.value;
  if (token) await db.delete(S).where(eq(S.id, sha256(token)));
  jar.delete(CREATOR_COOKIE);
}

export const getCreator = cache(async (): Promise<Creator | null> => {
  await connection();
  const token = (await cookies()).get(CREATOR_COOKIE)?.value;
  if (!token) return null;
  const [row] = await db.select({ id: C.id, name: C.name, email: C.email }).from(S).innerJoin(C, eq(C.id, S.creatorId))
    .where(and(eq(S.id, sha256(token)), gt(S.expiresAt, sql`now()`))).limit(1);
  return row ?? null;
});

export async function requireCreator(): Promise<Creator> {
  const c = await getCreator();
  if (!c) redirect("/creator/login");
  return c;
}
