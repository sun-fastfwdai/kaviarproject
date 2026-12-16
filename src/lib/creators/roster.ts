import "server-only";
import { desc, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { hashPassword, randomToken } from "../crypto";
import type { Handle } from "./types";

/**
 * The creator list. This is the one place the rest of Kaviar reads creators from: today it is Kaviar's own table, filled with example
 * people until the real creator database is connected — then that feeds this table and nothing else changes.
 */
const C = schema.creators;
export type CreatorRow = {
  id: string; name: string; email: string; niche: string | null; country: string | null; handles: Handle[]; rate: number | null; address: string | null;
  sample: boolean; invited: boolean; applied: boolean; seenAt: Date | null; active: number; approved: number;
};

const ig = (handle: string, followers: number): Handle => ({ platform: "instagram", handle, followers });
const tt = (handle: string, followers: number): Handle => ({ platform: "tiktok", handle, followers });
const yt = (handle: string, followers: number): Handle => ({ platform: "youtube", handle, followers });
/** Example creators: invented people, marked Sample everywhere they show. */
const SAMPLE: { name: string; niche: string; country: string; rate: number; handles: Handle[] }[] = [
  { name: "Mina Seo", niche: "Skincare", country: "US", rate: 220, handles: [tt("minaglows", 184_000), ig("mina.seo", 62_400)] },
  { name: "Jordan Ellis", niche: "Skincare", country: "US", rate: 180, handles: [tt("jordanskin", 96_300), ig("jordan.ellis", 41_200)] },
  { name: "Priya Nair", niche: "Haircare", country: "UK", rate: 160, handles: [ig("priyacurls", 73_800), tt("priyacurls", 121_000)] },
  { name: "Camila Reyes", niche: "Makeup", country: "US", rate: 250, handles: [tt("camilabeat", 312_000), ig("camila.reyes", 88_100)] },
  { name: "Hana Kim", niche: "K-beauty", country: "KR", rate: 200, handles: [ig("hana.kbeauty", 141_000), yt("HanaKim", 58_200)] },
  { name: "Olivia Brandt", niche: "Wellness", country: "DE", rate: 140, handles: [ig("oliviabrandt", 38_900), tt("livwell", 52_700)] },
  { name: "Tasha Monroe", niche: "Haircare", country: "US", rate: 190, handles: [tt("tashacoils", 208_000), ig("tasha.monroe", 77_300)] },
  { name: "Noor Rahman", niche: "Skincare", country: "CA", rate: 150, handles: [ig("noor.skin", 29_400), tt("noorskin", 64_800)] },
  { name: "Elena Costa", niche: "Lifestyle", country: "ES", rate: 120, handles: [ig("elenacosta", 45_600)] },
  { name: "Sofia Lindqvist", niche: "Skincare", country: "SE", rate: 170, handles: [tt("sofiaskinlab", 133_000), ig("sofia.lindqvist", 51_900)] },
  { name: "Aiko Tanaka", niche: "K-beauty", country: "JP", rate: 210, handles: [ig("aiko.tanaka", 96_700), tt("aikobeauty", 157_000)] },
  { name: "Grace Whitfield", niche: "Mom & family", country: "US", rate: 130, handles: [ig("gracewhitfield", 34_200), tt("gracewh", 41_500)] },
  { name: "Maya Okafor", niche: "Makeup", country: "UK", rate: 230, handles: [tt("mayaokafor", 265_000), ig("maya.okafor", 102_000)] },
  { name: "Lena Fischer", niche: "Wellness", country: "DE", rate: 110, handles: [ig("lena.fischer", 22_800)] },
  { name: "Ruby Tran", niche: "Skincare", country: "AU", rate: 160, handles: [tt("rubyglow", 87_400), ig("ruby.tran", 36_100)] },
  { name: "Isabel Moreau", niche: "Fragrance", country: "FR", rate: 240, handles: [ig("isabelmoreau", 118_000), yt("IsabelMoreau", 44_300)] },
  { name: "Dana Petrov", niche: "Fitness", country: "US", rate: 150, handles: [tt("danamoves", 142_000), ig("dana.petrov", 58_700)] },
  { name: "Yuna Park", niche: "K-beauty", country: "US", rate: 280, handles: [tt("yunapark", 402_000), ig("yuna.park", 156_000)] },
  { name: "Chloe Bennett", niche: "Lifestyle", country: "UK", rate: 100, handles: [ig("chloebennett", 18_300), tt("chloeb", 27_900)] },
  { name: "Amara Diallo", niche: "Haircare", country: "FR", rate: 170, handles: [tt("amaradiallo", 113_000), ig("amara.diallo", 49_800)] },
  { name: "Zoe Carter", niche: "Skincare", country: "US", rate: 90, handles: [tt("zoecarterskin", 12_600)] },
  { name: "Nina Volkova", niche: "Makeup", country: "PL", rate: 130, handles: [ig("nina.volkova", 55_400), tt("ninavolk", 71_200)] },
  { name: "Leah Goldberg", niche: "Wellness", country: "US", rate: 200, handles: [ig("leahgoldberg", 91_300), yt("LeahGoldberg", 37_600)] },
  { name: "Sara Haddad", niche: "Fragrance", country: "AE", rate: 220, handles: [ig("sarahaddad", 126_000), tt("sarahaddad", 98_500)] },
];
const sampleEmail = (name: string) => `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@sample.kaviar.ai`;

let filled: Promise<unknown> | null = null;
/** Put the example creators in the table once. They never have a password, so none of them can sign in. */
const ensureSample = () => (filled ??= db.insert(C).values(SAMPLE.map((s) => ({ ...s, email: sampleEmail(s.name), isSample: true }))).onConflictDoNothing({ target: C.email }).catch(() => { filled = null; }));

export async function listCreators(): Promise<CreatorRow[]> {
  await ensureSample();
  const rows = await db.select({
    id: C.id, name: C.name, email: C.email, niche: C.niche, country: C.country, handles: C.handles, rate: C.rate, address: C.address, sample: C.isSample,
    invited: sql<boolean>`${C.passwordHash} is not null`, applied: sql<boolean>`${C.appliedAt} is not null`, seenAt: C.seenAt,
    active: sql<number>`(select count(*)::int from creator_sends s where s.creator_id = ${C.id} and s.status not in ('declined', 'approved'))`,
    approved: sql<number>`(select count(*)::int from creator_sends s where s.creator_id = ${C.id} and s.status = 'approved')`,
  }).from(C).orderBy(C.isSample, desc(C.createdAt), C.name);
  return rows;
}

/** A new creator on the list (a real person the team adds by hand). */
export async function addCreator(v: { name: string; email: string; niche: string | null; country: string | null; rate: number | null; handles: Handle[] }): Promise<{ id: string } | { error: string }> {
  const [hit] = await db.select({ id: C.id }).from(C).where(eq(C.email, v.email)).limit(1);
  if (hit) return { error: "That email is already on the list." };
  const [row] = await db.insert(C).values({ ...v, isSample: false }).returning({ id: C.id });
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
