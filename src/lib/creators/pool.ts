import "server-only";
import { desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { listCreators, type CreatorRow } from "./roster";
import type { Handle } from "./types";

/**
 * Everyone a brief can go to, as one list. Two places hold people: the roster (every account the team knows about, one row per handle)
 * and the creators who have a portal sign-in. A person moves from the first to the second the first time a brief is sent to them, so the
 * list shows each person once: with their sign-in if they have one, from the roster otherwise.
 */
const I = schema.influencers, C = schema.creators;
export type PoolRow = CreatorRow & { from: "portal" | "roster" };
const ROSTER = "roster:";
const mail = (s: string | null) => (s ?? "").trim().toLowerCase();

export async function listPool(o: { emailOnly?: boolean; limit?: number } = {}): Promise<PoolRow[]> {
  const [mine, rows] = await Promise.all([
    listCreators(),
    db.select({ id: I.id, handle: I.handle, platform: I.platform, name: I.name, email: I.email, followers: I.followers, niche: I.niche, country: I.locationCountry })
      .from(I).where(o.emailOnly ? isNotNull(I.email) : undefined).orderBy(desc(I.followers)).limit(o.limit ?? 5000),
  ]);
  const taken = new Set(mine.map((c) => mail(c.email)));
  const byMail = new Map<string, PoolRow>(), roster: PoolRow[] = [];
  for (const r of rows) {
    const e = mail(r.email), h: Handle = { platform: r.platform, handle: r.handle, followers: r.followers };
    if (o.emailOnly && !e) continue;
    if (e && taken.has(e)) continue; // already has a sign-in: shown from there
    const hit = e ? byMail.get(e) : undefined;
    if (hit) { hit.handles.push(h); continue; } // the same person on a second platform
    const row: PoolRow = {
      id: ROSTER + r.id, from: "roster", name: r.name || r.handle, email: e, niche: r.niche?.[0] ?? null, country: r.country, handles: [h],
      rate: null, address: null, sample: false, invited: false, seenAt: null, active: 0, approved: 0,
    };
    if (e) byMail.set(e, row);
    roster.push(row);
  }
  const portal = mine.map((c): PoolRow => ({ ...c, from: "portal" }));
  // Real people first, the example people last.
  return [...portal.filter((c) => !c.sample), ...roster, ...portal.filter((c) => c.sample)];
}

/**
 * Turn picked people into creators a brief can be sent to. Someone picked from the roster gets a creator record (found by email, or
 * made from their roster rows); their sign-in is made when the brief is sent. People without an email are left out.
 */
export async function enlist(ids: string[]): Promise<string[]> {
  const out = ids.filter((i) => !i.startsWith(ROSTER));
  const picked = ids.filter((i) => i.startsWith(ROSTER)).map((i) => i.slice(ROSTER.length));
  if (!picked.length) return out;
  const first = await db.select({ email: I.email }).from(I).where(inArray(I.id, picked));
  const emails = [...new Set(first.map((r) => mail(r.email)).filter(Boolean))];
  if (!emails.length) return out;
  const rows = await db.select({ handle: I.handle, platform: I.platform, name: I.name, email: I.email, followers: I.followers, niche: I.niche, country: I.locationCountry })
    .from(I).where(inArray(sql`lower(trim(${I.email}))`, emails)).orderBy(desc(I.followers));
  for (const e of emails) {
    const [have] = await db.select({ id: C.id }).from(C).where(eq(sql`lower(${C.email})`, e)).limit(1);
    if (have) { out.push(have.id); continue; }
    const own = rows.filter((r) => mail(r.email) === e), top = own[0];
    if (!top) continue;
    const [made] = await db.insert(C).values({
      email: e, name: top.name || top.handle, niche: top.niche?.[0] ?? null, country: top.country, isSample: false,
      handles: own.map((r) => ({ platform: r.platform, handle: r.handle, followers: r.followers })),
    }).onConflictDoNothing({ target: C.email }).returning({ id: C.id });
    const id = made?.id ?? (await db.select({ id: C.id }).from(C).where(eq(C.email, e)).limit(1))[0]?.id;
    if (id) out.push(id);
  }
  return [...new Set(out)];
}
