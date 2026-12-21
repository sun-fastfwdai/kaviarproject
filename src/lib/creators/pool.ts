import "server-only";
import { Pool } from "pg";
import { and, desc, eq, inArray, isNotNull, notInArray, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { thPhoto } from "../research/tikhub";
import { listCreators, type CreatorRow } from "./roster";
import type { Handle } from "./types";

/**
 * Everyone a brief can go to, as one list. Two places hold people: the roster (every account the team knows about, one row per handle)
 * and the creators who have a portal sign-in. A person moves from the first to the second the first time a brief is sent to them, so the
 * list shows each person once: with their sign-in if they have one, from the roster otherwise.
 */
const I = schema.influencers, C = schema.creators;
export type PoolRow = CreatorRow & {
  from: "portal" | "roster";
  /** Present on a collected or affiliate account. The roster leaves these empty. */
  place?: string | null;
  engagement?: number | null;
  videos?: number | null;
  following?: number | null;
  bio?: string | null;
  hearts?: number | null;
  verified?: boolean;
  views?: number | null; // an affiliate's video views in 30 days
};

export type CreatorDetail = {
  name: string;
  handle: string;
  email: string;
  bio: string;
  link: string | null;
  avatar: string | null;
  followers: number;
  following: number | null;
  videos: number | null;
  hearts: number | null;
  engagement: number | null;
  place: string | null;
  flags: string[];
  gmv: string | null;
  topics: string[];
  revenue: string | null;
  level: string | null;
};
const ROSTER = "roster:";
const OWN = "own:";
const AFF = "aff:";
const mail = (s: string | null) => (s ?? "").trim().toLowerCase();
/** Like totals past 2^31 were sometimes saved as the wrapped negative. Put them back. */
const likes = (n: number | null | undefined) => (n == null ? null : n < 0 ? n + 2 ** 32 : n);
/** Average likes on a video, as a percent of followers. Uses the repaired like total, so a wrapped count is not a negative rate. */
const engagementOf = (hearts: number | null | undefined, videos: number | null | undefined, followers: number | null | undefined) => {
  const total = likes(hearts);
  if (total == null || !videos || !followers || videos <= 0 || followers <= 0) return null;
  const n = total / videos / followers * 100;
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** Which list the Creator Pool is reading. Crawl and affiliate live in the own-pool database. Roster is this app. */
export const POOL_SOURCES = ["crawl", "affiliate", "roster"] as const;
export type PoolSource = (typeof POOL_SOURCES)[number];

const slots = globalThis as unknown as { __ownPool?: Pool };
/** Kay's collected TikTok accounts. Without OWN_POOL_DATABASE_URL the pool is only the roster. */
function ownPool(): Pool | null {
  const url = process.env.OWN_POOL_DATABASE_URL?.trim();
  if (!url) return null;
  return slots.__ownPool ??= new Pool({ connectionString: url, max: 2 });
}

type OwnAccount = { username: string; name: string; email: string | null; followers: number; region: string | null; is_ugc: boolean; is_beauty: boolean };

const nicheOf = (ugc: boolean, beauty: boolean) => (ugc && beauty ? "UGC · Beauty" : ugc ? "UGC" : beauty ? "Beauty" : null);

function like(q: string) {
  return `%${q.replace(/[%_\\]/g, "\\$&")}%`;
}

type AffAccount = { creator_id: string; username: string; nickname: string; email: string | null; followers: number | null; region: string; level: number };

/** Sources an admin can switch on the Creator Pool. One entry when the own-pool database is not configured. */
export function poolChoices(): PoolSource[] {
  return ownPool() ? ["crawl", "affiliate", "roster"] : ["roster"];
}

export const POOL_PAGE = 48;
/** Follower bands a brand thinks in. */
export const SIZES = { nano: [1_000, 10_000], micro: [10_000, 100_000], mid: [100_000, 1_000_000], big: [1_000_000, 2_000_000_000] } as const;
export type Size = keyof typeof SIZES;

export type PoolOption = { value: string; label: string };
export type PoolBrowse = { rows: PoolRow[]; total: number; withEmail: number; onBrief: number; signedIn: number; sample: number; page: number; pages: number; tags: string[]; countries: PoolOption[]; categories: PoolOption[] };

const CRAWL_COUNTRIES: PoolOption[] = [
  { value: "la", label: "Los Angeles" },
  { value: "california", label: "California" },
  { value: "new_york", label: "New York" },
  { value: "miami", label: "Miami" },
  { value: "intl", label: "International" },
  { value: "other", label: "Other" },
];
const CRAWL_CATEGORIES = ["mom", "lifestyle", "fashion", "collab", "tiktok_shop", "wellness", "food", "travel", "fitness", "tech", "home", "pets", "amazon", "agency", "wedding"].map((value) => ({ value, label: value.replace(/_/g, " ").replace(/\b[a-z]/g, (c) => c.toUpperCase()) }));

const matchesQuery = (c: PoolRow, q: string) => `${c.name} ${c.email} ${c.handles.map((h) => h.handle).join(" ")}`.toLowerCase().includes(q);

/** People who signed up or were added in Kaviar. A crawl tag or country does not apply to them. */
async function portalMatches(q: string): Promise<PoolRow[]> {
  const needle = q.trim().toLowerCase();
  if (!needle) return [];
  return (await listCreators()).filter((c) => !c.sample).map((c): PoolRow => ({ ...c, from: "portal" })).filter((c) => matchesQuery(c, needle));
}

/** Page 1 keeps account matches in front of the collected list, once each. */
function withAccounts(found: PoolBrowse, extra: PoolRow[], page: number): PoolBrowse {
  if (page !== 1 || !extra.length) return found;
  const seen = new Set(found.rows.map((r) => mail(r.email)).filter(Boolean));
  const add = extra.filter((p) => !mail(p.email) || !seen.has(mail(p.email)));
  if (!add.length) return found;
  return {
    ...found,
    rows: [...add, ...found.rows].slice(0, POOL_PAGE),
    total: found.total + add.length,
    withEmail: found.withEmail + add.filter((p) => p.email).length,
    signedIn: found.signedIn + add.filter((p) => p.invited).length,
  };
}

/** One page of a pool. Crawl is every collected account, not only the UGC flag. A name search also finds people who signed up. */
export async function browsePool(o: { source: PoolSource; q?: string; tag?: string; email?: boolean; country?: string; category?: string; size?: string; page?: number }): Promise<PoolBrowse> {
  const page = Math.max(1, o.page ?? 1);
  const q = (o.q ?? "").trim().toLowerCase();
  const accounts = await portalMatches(q);
  if (o.source === "crawl" || o.source === "affiliate") {
    const found = await browseExternal(o.source, { q: o.q ?? "", tag: o.tag ?? "", email: Boolean(o.email), country: o.country ?? "", category: o.category ?? "", size: o.size ?? "", page });
    if (found) return withAccounts(found, o.email ? accounts.filter((c) => c.email) : accounts, page);
  }
  const all = await listRoster({ emailOnly: Boolean(o.email) });
  const tags = [...new Set(all.map((c) => c.niche).filter((n): n is string => Boolean(n)))].sort();
  const filtered = all.filter((c) => (!o.tag || c.niche === o.tag) && (!q || matchesQuery(c, q)));
  return withAccounts({ ...pageOf(filtered, page), tags, countries: [], categories: [] }, accounts, page);
}

async function browseExternal(source: "crawl" | "affiliate", o: { q: string; tag: string; email: boolean; country: string; category: string; size: string; page: number }): Promise<PoolBrowse | null> {
  const pool = ownPool();
  if (!pool) return null;
  const where: string[] = [];
  const params: unknown[] = [];
  const q = o.q.trim().slice(0, 80);
  if (q) {
    params.push(like(q));
    const i = `$${params.length}`;
    where.push(source === "crawl"
      ? `(username ILIKE ${i} OR name ILIKE ${i} OR COALESCE(email, '') ILIKE ${i})`
      : `(username ILIKE ${i} OR nickname ILIKE ${i} OR COALESCE(email, '') ILIKE ${i})`);
  }
  if (o.email) where.push(`email IS NOT NULL AND btrim(email) <> ''`);
  if (source === "crawl" && o.tag === "ugc") where.push("is_ugc");
  else if (source === "crawl" && o.tag === "beauty") where.push("is_beauty");
  else if (source === "crawl" && o.tag === "other") where.push("NOT is_ugc AND NOT is_beauty");
  else if (source === "affiliate" && /^[0-7]$/.test(o.tag)) {
    params.push(Number(o.tag));
    where.push(`level = $${params.length}`);
  }
  if (source === "crawl" && CRAWL_COUNTRIES.some((c) => c.value === o.country)) {
    params.push(o.country);
    where.push(`metro = $${params.length}`);
  }
  if (source === "crawl" && CRAWL_CATEGORIES.some((c) => c.value === o.category)) {
    params.push(JSON.stringify([o.category]));
    where.push(`topics @> $${params.length}::jsonb`);
  }
  if (source === "affiliate" && o.category.trim()) {
    params.push(o.category.trim().slice(0, 80));
    where.push(`EXISTS (SELECT 1 FROM tiktok_kalodata_creator_categories c WHERE c.creator_id = tiktok_kalodata_creators.creator_id AND c.category_name = $${params.length})`);
  }
  if (source === "affiliate" && o.country.trim()) {
    params.push(o.country.trim().slice(0, 8));
    where.push(`region = $${params.length}`);
  }
  if (Object.hasOwn(SIZES, o.size)) {
    const [lo, hi] = SIZES[o.size as Size];
    params.push(lo, hi);
    where.push(`followers >= $${params.length - 1} AND followers < $${params.length}`);
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const table = source === "crawl" ? "tiktok_accounts" : "tiktok_kalodata_creators";
  const counts = await pool.query<{ total: number; with_email: number }>(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE email IS NOT NULL AND btrim(email) <> '')::int AS with_email FROM ${table} ${clause}`,
    params,
  );
  const total = counts.rows[0]?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / POOL_PAGE));
  const page = Math.min(o.page, pages);
  const offset = (page - 1) * POOL_PAGE;
  const listed = await pool.query<OwnAccount & AffAccount & { following: number | null; videos: number | null; engagement_rate: number | null; city: string | null; metro: string | null; revenue: string | null; bio: string | null; hearts: number | null; verified: boolean | null; views: number | null }>(
    source === "crawl"
      ? `SELECT username, name, email, followers, following, videos, engagement_rate, city, metro, region, is_ugc, is_beauty, bio, hearts::float8 AS hearts, verified FROM tiktok_accounts ${clause} ORDER BY (is_ugc OR is_beauty) DESC, (email IS NOT NULL AND btrim(email) <> '') DESC, followers DESC LIMIT ${POOL_PAGE} OFFSET ${offset}`
      : `SELECT creator_id, username, nickname, email, followers, region, level, revenue::text AS revenue, content_views::float8 AS views FROM tiktok_kalodata_creators ${clause} ORDER BY tiktok_kalodata_creators.revenue DESC NULLS LAST, followers DESC NULLS LAST LIMIT ${POOL_PAGE} OFFSET ${offset}`,
    params,
  );
  const place = (r: { city?: string | null; metro?: string | null; region?: string | null }) => [r.city, r.metro, r.region].map((s) => s?.trim()).filter(Boolean).join(", ") || null;
  const rows = listed.rows.map((r): PoolRow => source === "crawl"
    ? { id: OWN + r.username, from: "roster", name: (r.name ?? "").trim() || r.username, email: mail(r.email), niche: nicheOf(r.is_ugc, r.is_beauty), country: r.region, place: place(r), engagement: engagementOf(r.hearts, r.videos, r.followers), videos: r.videos, following: r.following, bio: r.bio?.trim() || null, hearts: likes(r.hearts), verified: Boolean(r.verified), handles: [{ platform: "tiktok", handle: r.username, followers: r.followers }], rate: null, address: null, sample: false, invited: false, applied: false, seenAt: null, active: 0, approved: 0 }
    : { id: AFF + r.creator_id, from: "roster", name: (r.nickname ?? "").trim() || r.username, email: mail(r.email), niche: `L${r.level}`, country: r.region, place: r.region, engagement: null, videos: null, following: null, views: r.views, handles: [{ platform: "tiktok", handle: r.username, followers: r.followers ?? 0 }], rate: r.revenue ? Math.round(Number(r.revenue)) : null, address: null, sample: false, invited: false, applied: false, seenAt: null, active: 0, approved: 0 });
  const categories = source === "crawl" ? CRAWL_CATEGORIES : (await pool.query<{ category_name: string }>(`SELECT category_name FROM tiktok_kalodata_creator_categories GROUP BY category_name ORDER BY count(*) DESC`)).rows.map((r) => ({ value: r.category_name, label: r.category_name }));
  const countries = source === "crawl" ? CRAWL_COUNTRIES : (await pool.query<{ region: string }>(`SELECT region FROM tiktok_kalodata_creators GROUP BY region ORDER BY count(*) DESC`)).rows.filter((r) => r.region).map((r) => ({ value: r.region, label: r.region }));
  return { rows, total, withEmail: counts.rows[0]?.with_email ?? 0, onBrief: 0, signedIn: 0, sample: 0, page, pages, tags: [], countries, categories };
}

function pageOf(rows: PoolRow[], page: number): PoolBrowse {
  const pages = Math.max(1, Math.ceil(rows.length / POOL_PAGE));
  const current = Math.min(page, pages);
  return {
    rows: rows.slice((current - 1) * POOL_PAGE, current * POOL_PAGE),
    total: rows.length,
    withEmail: rows.filter((r) => r.email).length,
    onBrief: rows.filter((r) => r.active).length,
    signedIn: rows.filter((r) => r.invited).length,
    sample: rows.filter((r) => r.sample).length,
    page: current,
    pages,
    tags: [],
    countries: [],
    categories: [],
  };
}

export async function listPool(o: { emailOnly?: boolean; limit?: number; source?: PoolSource } = {}): Promise<PoolRow[]> {
  if (o.source === "crawl" || o.source === "affiliate") return (await browsePool({ source: o.source, email: o.emailOnly, page: 1 })).rows;
  return listRoster(o);
}

/** Not people to pick from: someone still waiting on an application, and the made-up creators of a test run. */
const inPool = notInArray(I.platform, ["applied", "test"]);
async function listRoster(o: { emailOnly?: boolean; limit?: number } = {}): Promise<PoolRow[]> {
  const [mine, rows] = await Promise.all([
    listCreators(),
    db.select({ id: I.id, handle: I.handle, platform: I.platform, name: I.name, email: I.email, followers: I.followers, niche: I.niche, country: I.locationCountry })
      .from(I).where(and(inPool, o.emailOnly ? isNotNull(I.email) : undefined)).orderBy(desc(I.followers)).limit(o.limit ?? 5000),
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
      rate: null, address: null, sample: false, invited: false, applied: false, seenAt: null, active: 0, approved: 0,
    };
    if (e) byMail.set(e, row);
    roster.push(row);
  }
  const portal = mine.map((c): PoolRow => ({ ...c, from: "portal" }));
  return [...portal.filter((c) => !c.sample), ...roster];
}

/**
 * Turn picked people into creators a brief can be sent to. Someone picked from the roster gets a creator record (found by email, or
 * made from their roster rows); their sign-in is made when the brief is sent. People without an email are left out.
 */
async function enlistAffiliate(ids: string[]): Promise<string[]> {
  const pool = ownPool();
  if (!pool || !ids.length) return [];
  const { rows } = await pool.query<AffAccount>(
    `SELECT creator_id, username, nickname, email, followers, region, level FROM tiktok_kalodata_creators WHERE creator_id = ANY($1::text[])`,
    [ids],
  );
  const out: string[] = [];
  for (const r of rows) {
    const e = mail(r.email);
    if (!e) continue;
    const [have] = await db.select({ id: C.id }).from(C).where(eq(sql`lower(${C.email})`, e)).limit(1);
    if (have) { out.push(have.id); continue; }
    const [made] = await db.insert(C).values({
      approvedAt: new Date(), email: e, name: r.nickname.trim() || r.username, niche: `L${r.level}`, country: r.region, isSample: false,
      handles: [{ platform: "tiktok", handle: r.username, followers: r.followers ?? 0 }],
    }).onConflictDoNothing({ target: C.email }).returning({ id: C.id });
    const id = made?.id ?? (await db.select({ id: C.id }).from(C).where(eq(sql`lower(${C.email})`, e)).limit(1))[0]?.id;
    if (id) out.push(id);
  }
  return out;
}

async function enlistOwn(usernames: string[]): Promise<string[]> {
  const pool = ownPool();
  if (!pool || !usernames.length) return [];
  const { rows } = await pool.query<OwnAccount>(
    `SELECT username, name, email, followers, region, is_ugc FROM tiktok_accounts WHERE username = ANY($1::text[])`,
    [usernames],
  );
  const out: string[] = [];
  for (const r of rows) {
    const e = mail(r.email);
    if (!e) continue;
    const [have] = await db.select({ id: C.id }).from(C).where(eq(sql`lower(${C.email})`, e)).limit(1);
    if (have) { out.push(have.id); continue; }
    const [made] = await db.insert(C).values({
      approvedAt: new Date(), email: e, name: r.name.trim() || r.username, niche: r.is_ugc ? "UGC" : "Beauty", country: r.region, isSample: false,
      handles: [{ platform: "tiktok", handle: r.username, followers: r.followers }],
    }).onConflictDoNothing({ target: C.email }).returning({ id: C.id });
    const id = made?.id ?? (await db.select({ id: C.id }).from(C).where(eq(sql`lower(${C.email})`, e)).limit(1))[0]?.id;
    if (id) out.push(id);
  }
  return out;
}

const flag = (on: boolean, label: string) => (on ? [label] : []);
const money = (amount: number | null, currency: string | null, range: string | null) => {
  if (amount != null && amount > 0) return `${currency ? currency + " " : ""}${Math.round(amount).toLocaleString("en-US")}`;
  return range?.trim() || null;
};

/** Someone's TikTok picture: from the address the crawl kept while it works, else from TikTok now. */
export async function poolPhoto(handle: string) {
  const pool = ownPool();
  const { rows } = pool ? await pool.query<{ avatar_url: string | null }>("SELECT avatar_url FROM tiktok_accounts WHERE username = $1", [handle]).catch(() => ({ rows: [] })) : { rows: [] };
  return thPhoto(handle, rows[0]?.avatar_url ?? null);
}

/** The rest of a collected or affiliate account, for the row the team opened. */
export async function creatorDetail(id: string): Promise<CreatorDetail | null> {
  const pool = ownPool();
  if (!pool) return null;
  if (id.startsWith(OWN)) {
    const { rows } = await pool.query<{
      username: string; name: string; bio: string; email: string | null; followers: number; following: number | null;
      hearts: number | null; videos: number | null; engagement_rate: number | null; verified: boolean; tt_seller: boolean;
      private: boolean; avatar_url: string | null; bio_link: string | null; is_ugc: boolean; is_beauty: boolean;
      is_beauty_business: boolean; city: string | null; metro: string | null; region: string | null;
      shop_gmv_amount: number | null; shop_gmv_currency: string | null; shop_gmv_range: string | null; topics: unknown;
    }>(
      `SELECT username, name, bio, email, followers, following, hearts::float8 AS hearts, videos, engagement_rate,
              verified, tt_seller, private, avatar_url, bio_link, is_ugc, is_beauty, is_beauty_business,
              city, metro, region, shop_gmv_amount::float8 AS shop_gmv_amount, shop_gmv_currency, shop_gmv_range, topics
       FROM tiktok_accounts WHERE username = $1`,
      [id.slice(OWN.length)],
    );
    const r = rows[0];
    if (!r) return null;
    const topics = Array.isArray(r.topics) ? r.topics.filter((t): t is string => typeof t === "string") : [];
    return {
      name: r.name.trim() || r.username, handle: r.username, email: mail(r.email), bio: r.bio.trim(), link: r.bio_link, avatar: r.avatar_url,
      followers: r.followers, following: r.following, videos: r.videos, hearts: likes(r.hearts), engagement: engagementOf(r.hearts, r.videos, r.followers),
      place: [r.city, r.metro, r.region].map((s) => s?.trim()).filter(Boolean).join(", ") || null,
      flags: [...flag(r.is_ugc, "UGC"), ...flag(r.is_beauty, "Beauty"), ...flag(r.is_beauty_business, "Beauty business"), ...flag(r.verified, "Verified"), ...flag(r.tt_seller, "Shop"), ...flag(r.private, "Private")],
      gmv: money(r.shop_gmv_amount, r.shop_gmv_currency, r.shop_gmv_range), topics, revenue: null, level: null,
    };
  }
  if (id.startsWith(AFF)) {
    const { rows } = await pool.query<{
      username: string; nickname: string; email: string | null; followers: number | null; region: string; level: number;
      revenue: string | null; growth: string | null; views: number | null; sales: number | null; video: string | null; live: string | null;
    }>(
      `SELECT username, nickname, email, followers, region, level, revenue::text AS revenue, revenue_growth_rate::text AS growth,
              content_views::float8 AS views, sales_volume::float8 AS sales, video_revenue::text AS video, live_revenue::text AS live
       FROM tiktok_kalodata_creators WHERE creator_id = $1`,
      [id.slice(AFF.length)],
    );
    const r = rows[0];
    if (!r) return null;
    const bits = [r.revenue ? `30-day GMV $${Math.round(Number(r.revenue)).toLocaleString("en-US")}` : "", r.video ? `video $${Math.round(Number(r.video)).toLocaleString("en-US")}` : "", r.live ? `live $${Math.round(Number(r.live)).toLocaleString("en-US")}` : ""].filter(Boolean);
    return {
      name: r.nickname.trim() || r.username, handle: r.username, email: mail(r.email), bio: "", link: null, avatar: null,
      followers: r.followers ?? 0, following: null, videos: null, hearts: r.views, engagement: r.growth ? Number(r.growth) : null,
      place: r.region, flags: [`L${r.level}`], gmv: bits.join(" · ") || null, topics: [], revenue: r.sales != null ? Math.round(r.sales).toLocaleString("en-US") : null, level: `L${r.level}`,
    };
  }
  return null;
}

export async function enlist(ids: string[]): Promise<string[]> {
  const out = ids.filter((i) => !i.startsWith(ROSTER) && !i.startsWith(OWN) && !i.startsWith(AFF));
  out.push(...await enlistOwn(ids.filter((i) => i.startsWith(OWN)).map((i) => i.slice(OWN.length))));
  out.push(...await enlistAffiliate(ids.filter((i) => i.startsWith(AFF)).map((i) => i.slice(AFF.length))));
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
      approvedAt: new Date(), email: e, name: top.name || top.handle, niche: top.niche?.[0] ?? null, country: top.country, isSample: false,
      handles: own.map((r) => ({ platform: r.platform, handle: r.handle, followers: r.followers })),
    }).onConflictDoNothing({ target: C.email }).returning({ id: C.id });
    const id = made?.id ?? (await db.select({ id: C.id }).from(C).where(eq(C.email, e)).limit(1))[0]?.id;
    if (id) out.push(id);
  }
  return [...new Set(out)];
}
