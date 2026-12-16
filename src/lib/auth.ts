import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { and, eq, gt, sql } from "drizzle-orm";
import { db, schema } from "./db";
import { randomToken, sha256 } from "./crypto";

export const SESSION_COOKIE = "kv_session";
const SESSION_DAYS = 30;

/** `brands` is null for the team (every brand) and a list of brand ids for a brand login or an agency login. */
export type Member = { id: string; name: string; email: string; role: string; brands: string[] | null };
export const canSee = (m: Member, brandId: string) => !m.brands || m.brands.includes(brandId);
/** Logins that see only the brands listed for them: a brand's own login, and an agency's (the brands it looks after). */
export const SCOPED = ["brand", "agency"];
/** A member's own dashboard: the team's workspace, a brand's portal, or an agency's list of brands. */
export const homeOf = (m: { role: string }) => (m.role === "agency" ? "/agency" : m.role === "brand" ? "/portal" : "/brands");

export async function createSession(memberId: string) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 864e5);
  await db.insert(schema.sessions).values({ id: sha256(token), memberId, expiresAt });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await db.delete(schema.sessions).where(eq(schema.sessions.id, sha256(token)));
  jar.delete(SESSION_COOKIE);
}

/** The signed-in team member, or null. Deduped per request. */
export const getMember = cache(async (): Promise<Member | null> => {
  // Brand data is per-request: never prerender anything behind the session check.
  await connection();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const [row] = await db
    .select({ id: schema.members.id, name: schema.members.name, email: schema.members.email, role: schema.members.role })
    .from(schema.sessions)
    .innerJoin(schema.members, eq(schema.members.id, schema.sessions.memberId))
    .where(and(eq(schema.sessions.id, sha256(token)), gt(schema.sessions.expiresAt, sql`now()`)))
    .limit(1);
  if (!row) return null;
  if (!SCOPED.includes(row.role)) return { ...row, brands: null };
  const own = await db.select({ id: schema.memberBrands.brandId }).from(schema.memberBrands).where(eq(schema.memberBrands.memberId, row.id));
  return { ...row, brands: own.map((x) => x.id) };
});

/** Every page, action and route handler that touches brand data calls this first. /login only offers the brand, agency and creator sign-ins. */
export async function requireMember(login = "/login"): Promise<Member> {
  const m = await getMember();
  if (!m) redirect(login);
  return m;
}

/** For the workspace itself — every brand, the team, new brands, leads. A brand login is sent to its brand portal. */
export async function requireTeam(): Promise<Member> {
  const m = await requireMember();
  if (m.brands) redirect(homeOf(m));
  return m;
}

/** For an agency's own pages. Anyone else is sent to their own dashboard. */
export async function requireAgency(): Promise<Member & { brands: string[] }> {
  const m = await requireMember("/agency/login");
  if (m.role !== "agency" || !m.brands) redirect(homeOf(m));
  return m as Member & { brands: string[] };
}
