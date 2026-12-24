import "server-only";
import { crawlPool } from "../db/crawl";
import { pool as appPool } from "../db";
import { cachedRead, timedPoolQuery } from "../db/short-query";
import { placeOf } from "./page-place";
import { withCreatorRetry } from "./page-enrich-retry";

const pool = process.env.KAVIAR_CRAWL_WRITER === "1" ? crawlPool() : appPool;
const claimsFilter = (usernameSql: string) =>
  process.env.KAVIAR_CRAWL_WRITER === "1"
    ? `NOT EXISTS (SELECT 1 FROM creator_page_enrich_claims c WHERE c.username = ${usernameSql} AND c.claimed_at > NOW() - interval '${CLAIM_STALE}')`
    : "TRUE";

export type EnrichSource = "crawl" | "affiliate";
export type EnrichFilter = "all" | "yes" | "no";

export type EnrichRow = {
  creatorId: string;
  username: string;
  name: string;
  followers: number | null;
  hasEmail: boolean;
  pulledAt: string | null;
  labeledAt: string | null;
  category: string;
  tags: string[];
  keywords: string[];
  city: string;
  metro: string;
  region: string;
  videosSeen: number;
};

export type EnrichJob = {
  id: string;
  source: EnrichSource;
  status: "queued" | "running" | "stopping" | "done" | "failed";
  total: number;
  done: number;
  failed: number;
  currentUsername: string | null;
  lastError: string | null;
  concurrency: number;
};

const CONCURRENCY_MAX = Math.max(1, Math.min(16, Number(process.env.ENRICH_CONCURRENCY_MAX || 16) || 16));
const CLAIM_STALE = "10 minutes";

export function clampConcurrency(value: unknown) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1) return 16;
  return Math.min(CONCURRENCY_MAX, n);
}

const PAGE = 10;
const CAPTION_TOPICS: [string, RegExp][] = [
  ["maternity", /\b(pregnan\w*|maternity|postpartum|breastfeed\w*|nursing mom|expecting|bump|trimester)\b/i],
  ["baby", /\b(baby|babies|toddler|newborn|infant)\b/i],
  ["kids", /\b(kids|children|child)\b/i],
  ["parenting", /\b(mom|mum|mama|dad|parent|motherhood|fatherhood)\b/i],
  ["skincare", /\b(skincare|skin care|serum|moisturizer|sunscreen|cleanser)\b|스킨케어/i],
  ["makeup", /\b(makeup|mascara|foundation|lipstick|concealer)\b|메이크업|화장/i],
  ["hair", /\b(hair|haircare|hair care|shampoo|conditioner|hair oil)\b|머리/i],
  ["fragrance", /\b(perfume|fragrance|cologne)\b/i],
  ["shoes", /\b(shoes|sneakers|boots|heels|sandals)\b/i],
  ["jewelry", /\b(jewelry|necklace|bracelet|earrings|ring)\b/i],
  ["apparel", /\b(ootd|outfit|dress|jeans|sweater|jacket|leggings)\b/i],
  ["kitchen", /\b(kitchen|cookware|air fryer|blender)\b/i],
  ["home", /\b(bedding|comforter|blanket|decor|lamp)\b/i],
  ["pet", /\b(dog|cat|puppy|kitten|pet)\b/i],
  ["fitness", /\b(workout|gym|treadmill|protein)\b/i],
  ["healthcare", /\b(scrubs|nurse|healthcare|hospital)\b/i],
  ["tiktokshop", /\b(tiktokshop|tiktok shop)\b/i],
  ["deal", /\b(sale|deal|discount|coupon|price)\b/i],
];
const CATEGORIES = new Set(["beauty", "apparel", "home", "food", "toy", "fitness", "kids", "pet", "health", "other"]);
const SUBCATEGORIES = new Set(["skincare", "makeup", "hair", "fragrance", "nails", "outfit", "shoes", "jewelry", "furniture", "kitchen", "decor", "supplement", "snack", "electronics", "baby", "cleaning"]);
const TAG_NOISE = new Set(["people", "body", "setting", "action", "style", "commerce", "topic", "life-stage", "lifestage"]);
const SUBJECTS = new Set(["face", "hands", "back", "none"]);
const FRAMINGS = new Set(["product", "person", "mixed", "deal_page"]);
const SETTINGS = new Set(["home", "store", "studio", "outdoor", "unknown"]);
const AGES = new Set(["teen", "20s", "30s", "40s_plus", "unknown"]);
const GENDERS = new Set(["woman", "man", "mixed", "unknown"]);
const ROLES = new Set(["founder", "affiliate", "wearer", "unclear"]);
const COMMERCIALS = new Set(["organic", "soft", "hard"]);
const CATALOGS = new Set(["single", "many", "none"]);
const FACE_FEATURES = new Set(["round", "oval", "angular", "soft", "defined-jaw", "full-lips", "monolid", "double-eyelid", "freckles", "beard", "glasses", "makeup"]);
const APPEARANCE = new Set(["long-hair", "short-hair", "curly", "blonde", "dark-hair", "styled", "bare-face", "glam", "casual", "polished"]);
const ACCOUNT_KINDS = new Set(["person", "faceless", "synthetic", "mixed"]);

const g = globalThis as unknown as { __kaviarEnrich?: string; __kaviarEnrichQ?: Map<string, string> };

function jobQuery(id: string) {
  return g.__kaviarEnrichQ?.get(id) ?? "";
}

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "this", "that", "from", "your", "you", "are", "was", "were", "have", "has", "had",
  "not", "but", "all", "any", "can", "our", "out", "just", "like", "via", "its", "it's", "dont", "don't",
  "about", "after", "again", "also", "always", "because", "been", "before", "being", "believe", "big", "both",
  "could", "did", "does", "doing", "done", "each", "even", "ever", "every", "few", "get", "got", "how", "into",
  "let", "may", "might", "more", "most", "much", "must", "need", "needed", "now", "off", "old", "once", "only",
  "other", "over", "own", "same", "she", "should", "some", "still", "such", "than", "them", "then", "there",
  "these", "they", "those", "through", "too", "under", "until", "very", "want", "way", "well", "went", "what",
  "when", "where", "which", "while", "who", "why", "will", "would", "yet", "wait", "grow", "share", "talk",
  "thanks", "thank", "theyll", "they're", "we're", "i'm", "i've",
  "unknown", "none", "unclear",
]);
const NOISE_WORD = /^(ㅋ|ㅎ|ㅠ|ㅜ){2,}$/u;

function parseCaption(caption: string) {
  const hashtags = [...new Set([...caption.matchAll(/#([\p{L}\p{N}_]+)/gu)].map((m) => m[1].toLowerCase()))].slice(0, 20);
  const mentions = [...new Set([...caption.matchAll(/@([\p{L}\p{N}._]+)/gu)].map((m) => m[1].toLowerCase()))].slice(0, 10);
  const captionTopics = CAPTION_TOPICS.filter(([, pattern]) => pattern.test(caption) || hashtags.some((tag) => pattern.test(tag))).map(([topic]) => topic);
  const words = [...new Set([...caption.toLowerCase().matchAll(/[\p{L}\p{N}]{3,}/gu)].map((m) => m[0]).filter((word) => !STOP_WORDS.has(word) && !NOISE_WORD.test(word)))].slice(0, 40);
  return { hashtags, mentions, captionTopics, words };
}

function sourceSql(source: EnrichSource) {
  if (source === "crawl") {
    return {
      from: `tiktok_accounts a
        LEFT JOIN tiktok_kalodata_creators k ON lower(k.username) = a.username
        LEFT JOIN creator_page_profiles p ON p.creator_id = COALESCE(k.creator_id, a.username)`,
      id: "COALESCE(k.creator_id, a.username)",
      username: "a.username",
      name: "a.name",
      followers: "a.followers",
      email: "a.email",
    };
  }
  return {
    from: `tiktok_kalodata_creators a
      LEFT JOIN creator_page_profiles p ON p.creator_id = a.creator_id`,
    id: "a.creator_id",
    username: "a.username",
    name: "a.nickname",
    followers: "a.followers",
    email: "a.email",
  };
}

function whereSql(source: EnrichSource, o: { q: string; emailOnly: boolean; enriched: EnrichFilter; before: string | null }, params: unknown[]) {
  const s = sourceSql(source);
  const where: string[] = [];
  if (o.q) {
    const exact = o.q.trim().toLowerCase();
    params.push(exact);
    const token = params.length;
    params.push(`%${exact.replace(/[%_\\]/g, "\\$&")}%`);
    where.push(`(
      ${s.username} ILIKE $${params.length} OR ${s.name} ILIKE $${params.length}
      OR ${s.id} IN (
        SELECT p2.creator_id FROM creator_page_profiles p2
        WHERE p2.keywords @> ARRAY[$${token}]::text[]
           OR p2.caption_topics @> ARRAY[$${token}]::text[]
           OR p2.tags @> ARRAY[$${token}]::text[]
           OR p2.subcategories @> ARRAY[$${token}]::text[]
           OR p2.caption_hashtags @> ARRAY[$${token}]::text[]
           OR COALESCE(p2.category, '') ILIKE $${params.length}
           OR COALESCE(p2.city, '') ILIKE $${params.length}
           OR COALESCE(p2.metro, '') ILIKE $${params.length}
           OR COALESCE(p2.region, '') ILIKE $${params.length}
           OR EXISTS (SELECT 1 FROM unnest(COALESCE(p2.keywords, '{}')) kw WHERE kw ILIKE $${params.length})
        UNION
        SELECT v.creator_id FROM creator_page_videos v
        WHERE v.caption ILIKE $${params.length}
           OR v.hashtags @> ARRAY[$${token}]::text[]
           OR v.caption_topics @> ARRAY[$${token}]::text[]
      )
    )`);
  }
  if (o.emailOnly) where.push(`${s.email} IS NOT NULL AND btrim(${s.email}) <> ''`);
  if (o.enriched === "yes") where.push("p.pulled_at IS NOT NULL AND (p.videos_seen + p.pinned_skipped) > 0");
  if (o.enriched === "no") where.push("(p.pulled_at IS NULL OR (p.videos_seen + p.pinned_skipped) = 0 OR cardinality(COALESCE(p.tags, '{}')) = 0 OR cardinality(COALESCE(p.keywords, '{}')) = 0)");
  if (o.before) {
    params.push(o.before);
    where.push(`(p.pulled_at IS NULL OR p.pulled_at < $${params.length})`);
  }
  return where.length ? `WHERE ${where.join(" AND ")}` : "";
}

export async function enrichCounts(source: EnrichSource) {
  return cachedRead(`enrich-counts:${source}`, 20_000, async () => {
    if (source === "crawl") {
      const row = await timedPoolQuery<{ total: number; enriched: number; email: number }>(
        `SELECT (SELECT count(*)::int FROM tiktok_accounts) AS total,
                (SELECT count(*)::int FROM creator_page_profiles WHERE pulled_at IS NOT NULL AND (videos_seen + pinned_skipped) > 0) AS enriched,
                (SELECT count(*)::int FROM tiktok_accounts WHERE email IS NOT NULL AND btrim(email) <> '') AS email`,
      );
      return row.rows[0] ?? { total: 0, enriched: 0, email: 0 };
    }
    const s = sourceSql(source);
    const row = await timedPoolQuery<{ total: number; enriched: number; email: number }>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE p.pulled_at IS NOT NULL AND (p.videos_seen + p.pinned_skipped) > 0)::int AS enriched,
              count(*) FILTER (WHERE ${s.email} IS NOT NULL AND btrim(${s.email}) <> '')::int AS email
       FROM ${s.from}`,
    );
    return row.rows[0] ?? { total: 0, enriched: 0, email: 0 };
  });
}

export async function listEnrich(source: EnrichSource, o: { q: string; emailOnly: boolean; enriched: EnrichFilter; before: string | null; page: number }) {
  if (source === "crawl" && !o.q) {
    const rows = await pickCrawlBatch(o, PAGE);
    return { rows, total: rows.length, page: 1, pages: 1 };
  }
  const s = sourceSql(source);
  const params: unknown[] = [];
  const clause = whereSql(source, o, params);
  const count = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${s.from} ${clause}`, params);
  const total = count.rows[0]?.n ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const page = Math.min(Math.max(1, o.page), pages);
  params.push(PAGE, (page - 1) * PAGE);
  const rows = await pool.query<EnrichRow>(
    `SELECT ${s.id} AS "creatorId", ${s.username} AS username, ${s.name} AS name, ${s.followers} AS followers,
            (${s.email} IS NOT NULL AND btrim(${s.email}) <> '') AS "hasEmail",
            p.pulled_at AS "pulledAt", p.labeled_at AS "labeledAt", COALESCE(p.category, '') AS category,
            COALESCE(p.tags, '{}') AS tags, COALESCE(p.keywords, '{}') AS keywords, COALESCE(p.videos_seen, 0) AS "videosSeen",
            COALESCE(p.city, '') AS city, COALESCE(p.metro, '') AS metro, COALESCE(p.region, '') AS region
     FROM ${s.from} ${clause}
     ORDER BY p.pulled_at ASC NULLS FIRST, ${s.followers} DESC NULLS LAST, ${s.username}
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return { rows: rows.rows, total, page, pages };
}

export async function countEnrich(source: EnrichSource, o: { q: string; emailOnly: boolean; enriched: EnrichFilter; before: string | null }) {
  if (source === "crawl" && !o.q) {
    const params: unknown[] = [];
    const where: string[] = [];
    if (o.emailOnly) where.push("a.email IS NOT NULL AND btrim(a.email) <> ''");
    if (o.enriched === "yes") where.push("p.pulled_at IS NOT NULL AND (p.videos_seen + p.pinned_skipped) > 0");
    if (o.enriched === "no") where.push("(p.pulled_at IS NULL OR (p.videos_seen + p.pinned_skipped) = 0 OR cardinality(COALESCE(p.tags, '{}')) = 0 OR cardinality(COALESCE(p.keywords, '{}')) = 0)");
    if (o.before) {
      params.push(o.before);
      where.push(`(p.pulled_at IS NULL OR p.pulled_at < $${params.length})`);
    }
    const count = await timedPoolQuery<{ n: number }>(
      `SELECT count(*)::int AS n
       FROM tiktok_accounts a
       LEFT JOIN creator_page_profiles p ON p.creator_id = a.username
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}`,
      params,
    );
    return count.rows[0]?.n ?? 0;
  }
  const s = sourceSql(source);
  const params: unknown[] = [];
  const clause = whereSql(source, { q: o.q, emailOnly: o.emailOnly, enriched: o.enriched, before: o.before }, params);
  const count = await timedPoolQuery<{ n: number }>(`SELECT count(*)::int AS n FROM ${s.from} ${clause}`, params);
  return count.rows[0]?.n ?? 0;
}

function needsEnrich(row: { pulledAt: Date | string | null; videosSeen: number; pinnedSkipped: number; tags: string[] | null; keywords: string[] | null }, o: { enriched: EnrichFilter; before: string | null; skipFailedSince?: string | null }) {
  const pulled = row.pulledAt ? new Date(row.pulledAt).getTime() : null;
  if (o.skipFailedSince && pulled && pulled >= new Date(o.skipFailedSince).getTime()) return false;
  if (o.before && pulled && pulled >= new Date(o.before).getTime()) return false;
  if (o.enriched === "yes") return Boolean(pulled && row.videosSeen + row.pinnedSkipped > 0);
  if (o.enriched === "all") return true;
  return !pulled || row.videosSeen + row.pinnedSkipped === 0 || (row.tags ?? []).length === 0 || (row.keywords ?? []).length === 0;
}

async function pickCrawlBatch(o: { emailOnly: boolean; enriched: EnrichFilter; before: string | null; skipFailedSince?: string | null }, limit = 1) {
  const found: EnrichRow[] = [];
  let started = false;
  let afterFollowers = 0;
  let afterUsername = "";
  for (;;) {
    const params: unknown[] = [];
    const where: string[] = [];
    if (o.emailOnly) where.push("a.email IS NOT NULL AND btrim(a.email) <> ''");
    where.push(claimsFilter("a.username"));
    if (started) {
      params.push(afterFollowers, afterUsername);
      where.push(`(a.followers < $${params.length - 1} OR (a.followers = $${params.length - 1} AND a.username > $${params.length}))`);
    }
    params.push(80);
    const accounts = await pool.query<{ username: string; name: string; followers: number; email: string | null }>(
      `SELECT a.username, a.name, a.followers, a.email
       FROM tiktok_accounts a
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY a.followers DESC, a.username
       LIMIT $${params.length}`,
      params,
    );
    if (!accounts.rows.length) return found;
    const last = accounts.rows[accounts.rows.length - 1];
    started = true;
    afterFollowers = last.followers;
    afterUsername = last.username;
    const names = accounts.rows.map((row) => row.username);
    const joined = await pool.query<{
      username: string;
      creatorId: string;
      pulledAt: Date | string | null;
      labeledAt: Date | string | null;
      category: string;
      videosSeen: number;
      pinnedSkipped: number;
      tags: string[] | null;
      keywords: string[] | null;
      city: string;
      metro: string;
      region: string;
    }>(
      `SELECT a.username, a.username AS "creatorId",
              p.pulled_at AS "pulledAt", p.labeled_at AS "labeledAt", COALESCE(p.category, '') AS category,
              COALESCE(p.videos_seen, 0) AS "videosSeen", COALESCE(p.pinned_skipped, 0) AS "pinnedSkipped",
              p.tags, p.keywords, COALESCE(p.city, '') AS city, COALESCE(p.metro, '') AS metro, COALESCE(p.region, '') AS region
       FROM tiktok_accounts a
       LEFT JOIN creator_page_profiles p ON p.creator_id = a.username
       WHERE a.username = ANY($1::text[])`,
      [names],
    );
    const byName = new Map(joined.rows.map((row) => [row.username, row]));
    const missing = joined.rows.filter((row) => !row.pulledAt).map((row) => row.username);
    if (missing.length) {
      const mapped = await pool.query<{
        username: string;
        creatorId: string;
        pulledAt: Date | string | null;
        labeledAt: Date | string | null;
        category: string;
        videosSeen: number;
        pinnedSkipped: number;
        tags: string[] | null;
        keywords: string[] | null;
        city: string;
        metro: string;
        region: string;
      }>(
        `SELECT lower(k.username) AS username, k.creator_id AS "creatorId",
                p.pulled_at AS "pulledAt", p.labeled_at AS "labeledAt", COALESCE(p.category, '') AS category,
                COALESCE(p.videos_seen, 0) AS "videosSeen", COALESCE(p.pinned_skipped, 0) AS "pinnedSkipped",
                p.tags, p.keywords, COALESCE(p.city, '') AS city, COALESCE(p.metro, '') AS metro, COALESCE(p.region, '') AS region
         FROM tiktok_kalodata_creators k
         LEFT JOIN creator_page_profiles p ON p.creator_id = k.creator_id
         WHERE lower(k.username) = ANY($1::text[])`,
        [missing],
      );
      for (const row of mapped.rows) {
        const current = byName.get(row.username);
        if (!current || row.pulledAt) byName.set(row.username, row);
        else byName.set(row.username, { ...current, creatorId: row.creatorId });
      }
    }
    for (const account of accounts.rows) {
      const profile = byName.get(account.username);
      if (!profile || !needsEnrich({
        pulledAt: profile.pulledAt,
        videosSeen: profile.videosSeen,
        pinnedSkipped: profile.pinnedSkipped,
        tags: profile.tags,
        keywords: profile.keywords,
      }, o)) continue;
      found.push({
        creatorId: profile.creatorId,
        username: account.username,
        name: account.name,
        followers: account.followers,
        hasEmail: Boolean(account.email && account.email.trim()),
        pulledAt: profile.pulledAt ? new Date(profile.pulledAt).toISOString() : null,
        labeledAt: profile.labeledAt ? new Date(profile.labeledAt).toISOString() : null,
        category: profile.category,
        tags: profile.tags ?? [],
        keywords: profile.keywords ?? [],
        city: profile.city ?? "",
        metro: profile.metro ?? "",
        region: profile.region ?? "",
        videosSeen: profile.videosSeen,
      });
      if (found.length >= limit) return found;
    }
  }
}

async function pickEnrich(source: EnrichSource, o: { q: string; emailOnly: boolean; enriched: EnrichFilter; before: string | null; skipFailedSince?: string | null; limit?: number }) {
  if (source === "crawl" && !o.q && o.skipFailedSince) return pickCrawlBatch(o, o.limit && o.limit > 0 ? o.limit : 1);
  const s = sourceSql(source);
  const params: unknown[] = [];
  const clause = whereSql(source, { q: o.q, emailOnly: o.emailOnly, enriched: o.enriched, before: o.before }, params);
  if (o.skipFailedSince) {
    params.push(o.skipFailedSince);
    const skip = `NOT (p.pulled_at IS NOT NULL AND p.pulled_at >= $${params.length}) AND ${claimsFilter(s.username)}`;
    const next = clause ? `${clause} AND ${skip}` : `WHERE ${skip}`;
    const rows = await pool.query<EnrichRow>(
      `SELECT ${s.id} AS "creatorId", ${s.username} AS username, ${s.name} AS name, ${s.followers} AS followers,
              (${s.email} IS NOT NULL AND btrim(${s.email}) <> '') AS "hasEmail",
              p.pulled_at AS "pulledAt", p.labeled_at AS "labeledAt", COALESCE(p.category, '') AS category,
              COALESCE(p.tags, '{}') AS tags, COALESCE(p.keywords, '{}') AS keywords, COALESCE(p.videos_seen, 0) AS "videosSeen",
              COALESCE(p.city, '') AS city, COALESCE(p.metro, '') AS metro, COALESCE(p.region, '') AS region
       FROM ${s.from} ${next}
       ORDER BY ${s.followers} DESC NULLS LAST, ${s.username}${o.limit && o.limit > 0 ? ` LIMIT ${Math.floor(o.limit)}` : ""}`,
      params,
    );
    return rows.rows;
  }
  const limit = o.limit && o.limit > 0 ? ` LIMIT ${Math.floor(o.limit)}` : "";
  const rows = await pool.query<EnrichRow>(
    `SELECT ${s.id} AS "creatorId", ${s.username} AS username, ${s.name} AS name, ${s.followers} AS followers,
            (${s.email} IS NOT NULL AND btrim(${s.email}) <> '') AS "hasEmail",
            p.pulled_at AS "pulledAt", p.labeled_at AS "labeledAt", COALESCE(p.category, '') AS category,
            COALESCE(p.tags, '{}') AS tags, COALESCE(p.keywords, '{}') AS keywords, COALESCE(p.videos_seen, 0) AS "videosSeen",
            COALESCE(p.city, '') AS city, COALESCE(p.metro, '') AS metro, COALESCE(p.region, '') AS region
     FROM ${s.from} ${clause}
     ORDER BY p.pulled_at ASC NULLS FIRST, ${s.followers} DESC NULLS LAST, ${s.username}${limit}`,
    params,
  );
  return rows.rows;
}

export async function latestJob(): Promise<EnrichJob | null> {
  const row = await pool.query<EnrichJob & { stale: boolean }>(
    `SELECT id, source, status, total, done, failed, current_username AS "currentUsername", last_error AS "lastError",
            COALESCE(concurrency, 16) AS concurrency,
            updated_at < NOW() - interval '60 seconds' AS stale
     FROM creator_page_enrich_jobs ORDER BY created_at DESC LIMIT 1`,
  );
  const job = row.rows[0] ?? null;
  if (job?.status === "stopping" && job.stale && process.env.KAVIAR_CRAWL_WRITER === "1") {
    await pool.query(`UPDATE creator_page_enrich_jobs SET status = 'done', current_username = NULL, updated_at = NOW() WHERE id = $1 AND status = 'stopping'`, [job.id]);
    await pool.query(`DELETE FROM creator_page_enrich_claims WHERE job_id = $1`, [job.id]);
    return { id: job.id, source: job.source, status: "done", total: job.total, done: job.done, failed: job.failed, currentUsername: null, lastError: job.lastError, concurrency: job.concurrency };
  }
  if (!job) return null;
  return { id: job.id, source: job.source, status: job.status, total: job.total, done: job.done, failed: job.failed, currentUsername: job.currentUsername, lastError: job.lastError, concurrency: job.concurrency };
}

export async function startEnrich(input: { source: EnrichSource; q: string; emailOnly: boolean; enriched: EnrichFilter; before: string | null; concurrency?: number }) {
  const active = await pool.query<{ id: string; status: string }>(`SELECT id, status FROM creator_page_enrich_jobs WHERE status IN ('queued', 'running', 'stopping') LIMIT 1`);
  if (active.rows[0]) {
    throw new Error("An enrich job is already running.");
  }
  const total = await countEnrich(input.source, { q: input.q, emailOnly: input.emailOnly, enriched: input.enriched, before: input.before });
  if (!total) throw new Error("No creators match this filter.");
  const job = await pool.query<{ id: string }>(
    `INSERT INTO creator_page_enrich_jobs (source, status, email_only, enriched, before, q, limit_n, total, concurrency)
     VALUES ($1, 'queued', $2, $3, $4, $5, $6, $6, $7) RETURNING id`,
    [input.source, input.emailOnly, input.enriched, input.before, input.q, total, clampConcurrency(input.concurrency ?? process.env.ENRICH_CONCURRENCY ?? 16)],
  );
  const id = job.rows[0].id;
  const queries = g.__kaviarEnrichQ ?? new Map<string, string>();
  queries.set(id, input.q);
  g.__kaviarEnrichQ = queries;
  return id;
}

export async function resumeEnrich(id: string) {
  await runJob(id);
}

async function claimNext(job: { id: string; source: EnrichSource; email_only: boolean; enriched: EnrichFilter; before: Date | null; q: string; created_at: Date }, limit: number, skipIds: Set<string>) {
  await pool.query(
    `UPDATE creator_page_enrich_claims SET claimed_at = NOW()
     WHERE job_id = $1 AND creator_id = ANY($2::text[])`,
    [job.id, [...skipIds]],
  );
  await pool.query(`DELETE FROM creator_page_enrich_claims WHERE claimed_at <= NOW() - interval '${CLAIM_STALE}'`);
  const picked = await pickEnrich(job.source, {
    q: job.q,
    emailOnly: job.email_only,
    enriched: job.enriched,
    before: job.before ? job.before.toISOString() : null,
    skipFailedSince: job.created_at.toISOString(),
    limit: limit + skipIds.size,
  });
  const claimed: EnrichRow[] = [];
  for (const person of picked) {
    if (skipIds.has(person.creatorId) || claimed.length >= limit) continue;
    const row = await pool.query<{ creator_id: string }>(
      `INSERT INTO creator_page_enrich_claims (job_id, creator_id, username)
       VALUES ($1, $2, $3)
       ON CONFLICT (creator_id) DO UPDATE
         SET job_id = EXCLUDED.job_id, username = EXCLUDED.username, claimed_at = NOW()
         WHERE creator_page_enrich_claims.claimed_at <= NOW() - interval '${CLAIM_STALE}'
       RETURNING creator_id`,
      [job.id, person.creatorId, person.username],
    );
    if (row.rows[0]) claimed.push(person);
  }
  return claimed;
}

async function releaseClaim(creatorId: string) {
  await pool.query(`DELETE FROM creator_page_enrich_claims WHERE creator_id = $1`, [creatorId]);
}

async function finishJob(id: string, status: "done" | "failed", error?: string) {
  await pool.query(
    `UPDATE creator_page_enrich_jobs SET status = $2, current_username = NULL, last_error = COALESCE($3, last_error), updated_at = NOW() WHERE id = $1`,
    [id, status, error ?? null],
  );
  await pool.query(`DELETE FROM creator_page_enrich_claims WHERE job_id = $1`, [id]);
}

export async function runEnrichWorker() {
  const inflight = new Map<string, Promise<void>>();
  await pool.query(`DELETE FROM creator_page_enrich_claims`);
  for (;;) {
    const active = await pool.query<{
      id: string;
      source: EnrichSource;
      status: string;
      email_only: boolean;
      enriched: EnrichFilter;
      before: Date | null;
      q: string;
      created_at: Date;
      concurrency: number;
    }>(
      `SELECT id, source, status, email_only, enriched, before, q, created_at, COALESCE(concurrency, 16) AS concurrency
       FROM creator_page_enrich_jobs
       WHERE status IN ('queued', 'running', 'stopping')
       ORDER BY created_at DESC LIMIT 1`,
    );
    const job = active.rows[0];
    if (!job) {
      if (inflight.size) await Promise.race([...[...inflight.values()].map((task) => task.catch(() => undefined)), new Promise((resolve) => setTimeout(resolve, 500))]);
      else await new Promise((resolve) => setTimeout(resolve, 2000));
      continue;
    }
    if (job.status === "queued") {
      await pool.query(`UPDATE creator_page_enrich_jobs SET status = 'running', updated_at = NOW() WHERE id = $1 AND status = 'queued'`, [job.id]);
    }
    await pool.query(`UPDATE creator_page_enrich_jobs SET updated_at = NOW() WHERE id = $1 AND status IN ('running', 'stopping')`, [job.id]);
    if (job.status === "stopping") {
      if (!inflight.size) await finishJob(job.id, "done");
      else await Promise.race([...[...inflight.values()].map((task) => task.catch(() => undefined)), new Promise((resolve) => setTimeout(resolve, 500))]);
      continue;
    }
    const concurrency = clampConcurrency(job.concurrency);
    const held = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM creator_page_enrich_claims WHERE job_id = $1 AND claimed_at > NOW() - interval '${CLAIM_STALE}'`, [job.id]);
    const slots = Math.max(0, concurrency - Math.max(inflight.size, held.rows[0]?.n ?? 0));
    if (slots) {
      const claimed = await claimNext(job, slots, new Set(inflight.keys()));
      if (!claimed.length && !inflight.size) {
        await finishJob(job.id, "done");
        continue;
      }
      if (claimed[0]) {
        await pool.query(`UPDATE creator_page_enrich_jobs SET current_username = $2, updated_at = NOW() WHERE id = $1`, [job.id, claimed[0].username]);
      }
      for (const person of claimed) {
        const task = (async () => {
          let saved = false;
          try {
            await withCreatorRetry(() => enrichOne(person.creatorId, person.username), {
              onRetry: (attempt, err) => {
                const message = err instanceof Error ? err.message : String(err);
                console.error(`[enrich] retry @${person.username} ${attempt}/3: ${message}`);
              },
            });
            saved = true;
            await pool.query(`UPDATE creator_page_enrich_jobs SET done = done + 1, current_username = $2, updated_at = NOW() WHERE id = $1`, [job.id, person.username]);
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            console.error(`[enrich] @${person.username}: ${message}`);
            if (!saved) {
              try {
                await markAttempt(person.creatorId);
                await pool.query(`UPDATE creator_page_enrich_jobs SET failed = failed + 1, last_error = $2, updated_at = NOW() WHERE id = $1`, [job.id, `@${person.username}: ${message}`.slice(0, 400)]);
              } catch (markErr) {
                console.error(`[enrich] mark @${person.username}: ${markErr instanceof Error ? markErr.message : String(markErr)}`);
              }
            }
          } finally {
            try {
              await releaseClaim(person.creatorId);
            } catch (releaseErr) {
              console.error(`[enrich] release @${person.username}: ${releaseErr instanceof Error ? releaseErr.message : String(releaseErr)}`);
            }
            inflight.delete(person.creatorId);
          }
        })();
        inflight.set(person.creatorId, task);
      }
    }
    if (inflight.size) await Promise.race([...[...inflight.values()].map((task) => task.catch(() => undefined)), new Promise((resolve) => setTimeout(resolve, 500))]);
    else await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

export async function stopEnrich() {
  await pool.query(`UPDATE creator_page_enrich_jobs SET status = 'stopping', updated_at = NOW() WHERE status IN ('queued', 'running')`);
}

export async function scaleEnrich(concurrency: number) {
  const next = clampConcurrency(concurrency);
  const row = await pool.query<{ id: string }>(
    `UPDATE creator_page_enrich_jobs SET concurrency = $1, updated_at = NOW()
     WHERE status IN ('queued', 'running') RETURNING id`,
    [next],
  );
  if (!row.rows[0]) throw new Error("No enrich job is running.");
  return next;
}

async function runJob(id: string) {
  if (g.__kaviarEnrich) return;
  const claimed = await pool.query<{ source: EnrichSource; email_only: boolean; enriched: EnrichFilter; before: Date | null; q: string; done: number; failed: number; created_at: Date }>(
    `UPDATE creator_page_enrich_jobs
     SET status = 'running', updated_at = NOW()
     WHERE id = $1
       AND status IN ('queued', 'running')
       AND (status = 'queued' OR updated_at <= NOW() - interval '270 seconds')
     RETURNING source, email_only, enriched, before, q, done, failed, created_at`,
    [id],
  );
  const spec = claimed.rows[0];
  if (!spec) return;
  g.__kaviarEnrich = id;
  const started = Date.now();
  try {
    while (Date.now() - started < 240_000) {
      const state = await pool.query<{ status: string }>(`SELECT status FROM creator_page_enrich_jobs WHERE id = $1`, [id]);
      if (state.rows[0]?.status === "stopping") {
        await pool.query(`UPDATE creator_page_enrich_jobs SET status = 'done', current_username = NULL, updated_at = NOW() WHERE id = $1`, [id]);
        return;
      }
      if (state.rows[0]?.status !== "running") return;
      const person = (await pickEnrich(spec.source, {
        q: spec.q || jobQuery(id),
        emailOnly: spec.email_only,
        enriched: spec.enriched,
        before: spec.before ? spec.before.toISOString() : null,
        skipFailedSince: spec.created_at.toISOString(),
        limit: 1,
      }))[0];
      if (!person) {
        await pool.query(`UPDATE creator_page_enrich_jobs SET status = 'done', current_username = NULL, updated_at = NOW() WHERE id = $1`, [id]);
        return;
      }
      await pool.query(`UPDATE creator_page_enrich_jobs SET current_username = $2, updated_at = NOW() WHERE id = $1`, [id, person.username]);
      try {
        await withCreatorRetry(() => enrichOne(person.creatorId, person.username), {
          onRetry: (attempt, err) => {
            const message = err instanceof Error ? err.message : String(err);
            console.error(`[enrich] retry @${person.username} ${attempt}/3: ${message}`);
          },
        });
        await pool.query(`UPDATE creator_page_enrich_jobs SET done = done + 1, updated_at = NOW() WHERE id = $1`, [id]);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`[enrich] @${person.username}: ${message}`);
        await markAttempt(person.creatorId);
        await pool.query(`UPDATE creator_page_enrich_jobs SET failed = failed + 1, last_error = $2, updated_at = NOW() WHERE id = $1`, [id, `@${person.username}: ${message}`.slice(0, 400)]);
      }
    }
    await pool.query(`UPDATE creator_page_enrich_jobs SET updated_at = NOW() - interval '5 minutes' WHERE id = $1 AND status = 'running'`, [id]);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/statement timeout|canceling statement/i.test(message)) {
      console.error(`[enrich] ${message}`);
      await pool.query(`UPDATE creator_page_enrich_jobs SET last_error = $2, updated_at = NOW() - interval '5 minutes' WHERE id = $1 AND status = 'running'`, [id, message.slice(0, 400)]);
      return;
    }
    await pool.query(`UPDATE creator_page_enrich_jobs SET status = 'failed', last_error = $2, updated_at = NOW() WHERE id = $1`, [id, message.slice(0, 400)]);
  } finally {
    if (g.__kaviarEnrich === id) g.__kaviarEnrich = undefined;
    g.__kaviarEnrichQ?.delete(id);
  }
}

async function markAttempt(creatorId: string) {
  await pool.query(
    `INSERT INTO creator_page_profiles (creator_id, pulled_at) VALUES ($1, NOW())
     ON CONFLICT (creator_id) DO UPDATE SET pulled_at = NOW()`,
    [creatorId],
  );
}

const tikhubGate = { next: 0 };

async function tikhubSlot() {
  const rps = Math.max(1, Number(process.env.ENRICH_TIKHUB_RPS || 8) || 8);
  const gap = 1000 / rps;
  const now = Date.now();
  const wait = Math.max(0, tikhubGate.next - now);
  tikhubGate.next = Math.max(now, tikhubGate.next) + gap;
  if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
}

type AccountPlace = { name: string; bio: string; city: string | null; metro: string | null; region: string | null };

async function readAccountPlace(creatorId: string, username: string): Promise<AccountPlace> {
  const row = await pool.query<AccountPlace>(
    `SELECT COALESCE(NULLIF(a.name, ''), k.nickname, '') AS name,
            COALESCE(a.bio, '') AS bio,
            a.city, a.metro, a.region
     FROM (SELECT $1::text AS username, $2::text AS creator_id) x
     LEFT JOIN tiktok_accounts a ON a.username = x.username OR a.username = x.creator_id
     LEFT JOIN tiktok_kalodata_creators k ON k.creator_id = x.creator_id OR lower(k.username) = x.username
     LIMIT 1`,
    [username, creatorId],
  );
  return row.rows[0] ?? { name: "", bio: "", city: null, metro: null, region: null };
}

async function enrichOne(creatorId: string, username: string) {
  await pool.query(`UPDATE creator_page_enrich_jobs SET updated_at = NOW() WHERE status = 'running' AND current_username = $1`, [username]);
  const account = await readAccountPlace(creatorId, username);
  const videos = await fetchUserPosts(username);
  await pool.query(`UPDATE creator_page_enrich_jobs SET updated_at = NOW() WHERE status = 'running' AND current_username = $1`, [username]);
  const open = videos.filter((video) => !video.pinned);
  const label = await labelCreator(open, videos, account);
  applyVideoJudgment(videos, label.videos);
  await pool.query(
    `DELETE FROM creator_page_videos WHERE creator_id = $1 AND NOT (video_id = ANY($2::text[]))`,
    [creatorId, videos.map((video) => video.videoId)],
  );
  for (const video of videos) {
    await pool.query(
      `INSERT INTO creator_page_videos (
        creator_id, video_id, pinned, page_index, posted_on, plays, likes, comments, shares, collects, downloads,
        duration_s, ai_label, created_by_ai, ai_source, has_shop_anchor, on_screen_text, caption, hashtags, mentions, caption_topics,
        subject, framing, setting
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
      ON CONFLICT (creator_id, video_id) DO UPDATE SET
        pinned = EXCLUDED.pinned, page_index = EXCLUDED.page_index, posted_on = EXCLUDED.posted_on,
        plays = EXCLUDED.plays, likes = EXCLUDED.likes, comments = EXCLUDED.comments, shares = EXCLUDED.shares,
        collects = EXCLUDED.collects, downloads = EXCLUDED.downloads, duration_s = EXCLUDED.duration_s,
        ai_label = EXCLUDED.ai_label, created_by_ai = EXCLUDED.created_by_ai, ai_source = EXCLUDED.ai_source,
        has_shop_anchor = EXCLUDED.has_shop_anchor, on_screen_text = EXCLUDED.on_screen_text,
        caption = EXCLUDED.caption, hashtags = EXCLUDED.hashtags, mentions = EXCLUDED.mentions, caption_topics = EXCLUDED.caption_topics,
        subject = EXCLUDED.subject, framing = EXCLUDED.framing, setting = EXCLUDED.setting`,
      [creatorId, video.videoId, video.pinned, video.pageIndex, video.postedOn, video.plays, video.likes, video.comments, video.shares, video.collects, video.downloads, video.durationS, video.aiLabel, video.createdByAi, video.aiSource, video.hasShopAnchor, video.onScreenText, video.caption, video.hashtags, video.mentions, video.captionTopics, video.subject, video.framing, video.setting],
    );
  }
  const summary = summarize(videos, label, account);
  await pool.query(
    `INSERT INTO creator_page_profiles (
      creator_id, videos_seen, pinned_skipped, face_videos, product_only_videos, ai_labeled, shop_anchors, slideshows,
      min_plays, median_plays, max_plays, std_plays, engagement, comment_rate, share_rate, newest_post_on,
      age_band, ethnicity, gender_presentation, language, city, metro, region, role, commercial, catalog, category, subcategories, tags,
      caption_topics, caption_hashtags, keywords, looks_score, face_features, appearance, account_kind, model, pulled_at, labeled_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36,$37,NOW(),NOW())
    ON CONFLICT (creator_id) DO UPDATE SET
      videos_seen = EXCLUDED.videos_seen, pinned_skipped = EXCLUDED.pinned_skipped, face_videos = EXCLUDED.face_videos,
      product_only_videos = EXCLUDED.product_only_videos, ai_labeled = EXCLUDED.ai_labeled, shop_anchors = EXCLUDED.shop_anchors,
      slideshows = EXCLUDED.slideshows, min_plays = EXCLUDED.min_plays, median_plays = EXCLUDED.median_plays, max_plays = EXCLUDED.max_plays,
      std_plays = EXCLUDED.std_plays, engagement = EXCLUDED.engagement, comment_rate = EXCLUDED.comment_rate, share_rate = EXCLUDED.share_rate,
      newest_post_on = EXCLUDED.newest_post_on, age_band = EXCLUDED.age_band, ethnicity = EXCLUDED.ethnicity,
      gender_presentation = EXCLUDED.gender_presentation, language = EXCLUDED.language, city = EXCLUDED.city, metro = EXCLUDED.metro, region = EXCLUDED.region,
      role = EXCLUDED.role, commercial = EXCLUDED.commercial,
      catalog = EXCLUDED.catalog, category = EXCLUDED.category, subcategories = EXCLUDED.subcategories, tags = EXCLUDED.tags,
      caption_topics = EXCLUDED.caption_topics, caption_hashtags = EXCLUDED.caption_hashtags, keywords = EXCLUDED.keywords, looks_score = EXCLUDED.looks_score,
      face_features = EXCLUDED.face_features, appearance = EXCLUDED.appearance, account_kind = EXCLUDED.account_kind,
      model = EXCLUDED.model, pulled_at = NOW(), labeled_at = NOW()`,
    [creatorId, summary.videosSeen, summary.pinnedSkipped, summary.faceVideos, summary.productOnlyVideos, summary.aiLabeled, summary.shopAnchors, summary.slideshows, summary.minPlays, summary.medianPlays, summary.maxPlays, summary.stdPlays, summary.engagement, summary.commentRate, summary.shareRate, summary.newestPostOn, summary.ageBand, summary.ethnicity, summary.genderPresentation, summary.language, summary.city, summary.metro, summary.region, summary.role, summary.commercial, summary.catalog, summary.category, summary.subcategories, summary.tags, summary.captionTopics, summary.captionHashtags, summary.keywords, summary.looksScore, summary.faceFeatures, summary.appearance, summary.accountKind, summary.model],
  );
  if (summary.city || summary.metro || summary.region) {
    await pool.query(
      `UPDATE tiktok_accounts SET
         city = COALESCE(NULLIF(city, ''), NULLIF($2, ''), city),
         metro = COALESCE(NULLIF(metro, ''), NULLIF($3, ''), metro),
         region = COALESCE(NULLIF(region, ''), NULLIF($4, ''), region),
         updated_at = NOW()
       WHERE username = $1
         AND ((COALESCE(city, '') = '' AND $2 <> '') OR (COALESCE(metro, '') = '' AND $3 <> '') OR (COALESCE(region, '') = '' AND $4 <> ''))`,
      [username, summary.city, summary.metro, summary.region],
    );
  }
}

async function fetchUserPosts(username: string) {
  const key = process.env.TIKHUB_API_KEY;
  if (!key) throw new Error("TIKHUB_API_KEY is unset.");
  const attempts: { path: string; params: Record<string, string> }[] = [
    { path: "/api/v1/tiktok/app/v3/fetch_user_post_videos", params: { unique_id: username, count: "20", max_cursor: "0", sort_type: "0" } },
    { path: "/api/v1/tiktok/app/v3/fetch_user_post_videos_v2", params: { unique_id: username, count: "20", max_cursor: "0", sort_type: "0" } },
  ];
  let lastReason = "TikHub returned no videos.";
  for (const attempt of attempts) {
    await beat(username);
    const videos = await readPostPage(key, attempt.path, attempt.params).catch((err) => ({ rows: [] as Awaited<ReturnType<typeof readPostPage>>["rows"], reason: err instanceof Error ? err.message : String(err) }));
    if (videos.rows.length) return videos.rows;
    lastReason = videos.reason;
  }
  const secUid = await secUidOf(username, key);
  if (secUid) {
    const secured: { path: string; params: Record<string, string> }[] = [
      { path: "/api/v1/tiktok/app/v3/fetch_user_post_videos", params: { sec_user_id: secUid, unique_id: username, count: "20", max_cursor: "0", sort_type: "0" } },
      { path: "/api/v1/tiktok/app/v3/fetch_user_post_videos_v2", params: { sec_user_id: secUid, unique_id: username, count: "20", max_cursor: "0", sort_type: "0" } },
      { path: "/api/v1/tiktok/app/v3/fetch_user_post_videos_v3", params: { sec_user_id: secUid, unique_id: username, count: "20", max_cursor: "0", sort_type: "0" } },
      { path: "/api/v1/tiktok/web/fetch_user_post", params: { secUid, cursor: "0", count: "20" } },
    ];
    for (const attempt of secured) {
      await beat(username);
      const videos = await readPostPage(key, attempt.path, attempt.params).catch((err) => ({ rows: [] as Awaited<ReturnType<typeof readPostPage>>["rows"], reason: err instanceof Error ? err.message : String(err) }));
      if (videos.rows.length) return videos.rows;
      lastReason = videos.reason;
    }
  }
  throw new Error(lastReason);
}

async function readPostPage(key: string, path: string, params: Record<string, string>) {
  let reason = "TikHub returned no videos.";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const payload = await withRetry("TikHub", async () => {
      await tikhubSlot();
      const response = await fetch(`https://api.tikhub.io${path}?${new URLSearchParams(params)}`, {
        headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
        signal: AbortSignal.timeout(30000),
      });
      const body = await readJson(response) as { data?: Record<string, unknown>; message?: string };
      if (!response.ok) throw Object.assign(new Error(`${path} ${response.status}: ${body.message || JSON.stringify(body).slice(0, 180)}`), { status: response.status });
      const status = Number(body.data?.status_code ?? body.data?.statusCode ?? 0);
      if (status === 10202 || status === 10221) throw Object.assign(new Error("TikTok user does not exist."), { status: 404 });
      if (status) throw Object.assign(new Error(String(body.data?.status_msg || `TikHub status ${status}`)), { status: 502 });
      return body;
    });
    const raw = (Array.isArray(payload.data?.aweme_list) ? payload.data.aweme_list : Array.isArray(payload.data?.itemList) ? payload.data.itemList : []) as Record<string, unknown>[];
    const rows = raw.map((video, index) => readVideo(asAppVideo(video), index)).filter((video) => video.videoId);
    if (rows.length) return { rows, reason };
    const reasons = payload.data?.filter_reasons && typeof payload.data.filter_reasons === "object"
      ? [...new Set(Object.values(payload.data.filter_reasons as Record<string, unknown>).filter((value): value is string => typeof value === "string" && value.length > 0))]
      : [];
    reason = reasons.length ? `TikHub returned no videos (${reasons.join(", ")}).` : "TikHub returned no videos.";
    if (reasons.includes("nil_core_data")) break;
  }
  return { rows: [] as ReturnType<typeof readVideo>[], reason };
}

async function secUidOf(username: string, key: string) {
  const lookups: { path: string; params: Record<string, string> }[] = [
    { path: "/api/v1/tiktok/web/fetch_user_profile", params: { uniqueId: username } },
    { path: "/api/v1/tiktok/app/v3/handler_user_profile", params: { unique_id: username } },
    { path: "/api/v1/tiktok/app/v3/get_user_id_and_sec_user_id_by_username", params: { username } },
  ];
  for (const lookup of lookups) {
    try {
      const payload = await withRetry("TikHub", async () => {
        await tikhubSlot();
        const response = await fetch(`https://api.tikhub.io${lookup.path}?${new URLSearchParams(lookup.params)}`, {
          headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
          signal: AbortSignal.timeout(30000),
        });
        const body = await readJson(response) as { data?: Record<string, unknown>; message?: string };
        if (!response.ok) throw Object.assign(new Error(`${lookup.path} ${response.status}: ${body.message || JSON.stringify(body).slice(0, 180)}`), { status: response.status });
        return body;
      });
      const data = payload.data ?? {};
      const user = (data.user ?? data.userInfo ?? data) as Record<string, unknown>;
      const fresh = String(user.sec_uid || user.secUid || user.sec_user_id || data.sec_user_id || data.sec_uid || "");
      if (fresh) {
        await pool.query(`UPDATE tiktok_accounts SET sec_uid = $2 WHERE username = $1 AND sec_uid IS DISTINCT FROM $2`, [username, fresh]);
        return fresh;
      }
    } catch (err) {
      console.error(`[enrich] @${username} profile: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const stored = await pool.query<{ sec_uid: string | null }>(`SELECT sec_uid FROM tiktok_accounts WHERE username = $1`, [username]);
  return stored.rows[0]?.sec_uid || "";
}

function asAppVideo(video: Record<string, unknown>) {
  if (video.aweme_id) return video;
  const stats = (video.stats ?? video.statsV2 ?? {}) as Record<string, unknown>;
  const shot = (video.video ?? {}) as Record<string, unknown>;
  const cover = typeof shot.cover === "string" ? shot.cover : "";
  const origin = typeof shot.originCover === "string" ? shot.originCover : "";
  const duration = Number(shot.duration || 0);
  return {
    ...video,
    aweme_id: video.id,
    create_time: video.createTime,
    is_top: Boolean(video.isPinnedItem),
    statistics: {
      play_count: stats.playCount,
      digg_count: stats.diggCount,
      comment_count: stats.commentCount,
      share_count: stats.shareCount,
      collect_count: stats.collectCount,
      download_count: stats.downloadCount,
    },
    video: {
      duration: duration > 1000 ? duration : duration * 1000,
      cover: { url_list: cover ? [cover] : [] },
      origin_cover: { url_list: origin ? [origin] : [] },
    },
  };
}

function readVideo(video: Record<string, unknown>, pageIndex: number) {
  const stats = (video.statistics ?? {}) as Record<string, unknown>;
  const info = (video.aigc_info ?? {}) as Record<string, unknown>;
  const c2pa = (video.c2pa_info ?? {}) as Record<string, unknown>;
  const created = Number(video.create_time || 0);
  const whole = (value: unknown) => (Number.isFinite(Number(value)) ? Math.round(Number(value)) : 0);
  const caption = String(video.desc || "").replace(/\s+/g, " ").trim().slice(0, 400);
  return {
    videoId: String(video.aweme_id || ""),
    pinned: Boolean(video.is_top),
    pageIndex,
    postedOn: created ? new Date(created * 1000).toISOString().slice(0, 10) : null,
    plays: whole(stats.play_count),
    likes: whole(stats.digg_count),
    comments: whole(stats.comment_count),
    shares: whole(stats.share_count),
    collects: whole(stats.collect_count),
    downloads: whole(stats.download_count),
    durationS: whole(Number((video.video as { duration?: number } | undefined)?.duration || 0) / 1000),
    aiLabel: whole(info.aigc_label_type),
    createdByAi: Boolean(info.created_by_ai),
    aiSource: String(c2pa.aigc_src || c2pa.first_aigc_src || ""),
    hasShopAnchor: Array.isArray(video.anchors) && video.anchors.length > 0,
    onScreenText: false,
    caption,
    cover: coverOf(video),
    subject: "",
    framing: "",
    setting: "",
    ...parseCaption(caption),
  };
}

function coverOf(video: Record<string, unknown>) {
  const images = ((video.image_post_info as { images?: { display_image?: { url_list?: string[] } }[] } | undefined)?.images) ?? [];
  const shot = video.video as { cover?: { url_list?: string[] }; origin_cover?: { url_list?: string[] } } | undefined;
  return images[0]?.display_image?.url_list?.at(-1) || shot?.cover?.url_list?.at(-1) || shot?.origin_cover?.url_list?.at(-1) || "";
}

function median(nums: number[]) {
  if (!nums.length) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}
function std(nums: number[]) {
  if (!nums.length) return 0;
  const mean = nums.reduce((s, n) => s + n, 0) / nums.length;
  return Math.round(Math.sqrt(nums.reduce((s, n) => s + (n - mean) ** 2, 0) / nums.length));
}

type PageVideo = ReturnType<typeof readVideo>;
type LabelJudgment = {
  videos: { video_id?: string; subject?: string; framing?: string; setting?: string; on_screen_text?: boolean }[];
  age_band?: string;
  ethnicity?: string;
  gender_presentation?: string;
  language?: string;
  city?: string;
  region?: string;
  role?: string;
  commercial?: string;
  catalog?: string;
  category?: string;
  subcategories?: string[];
  tags?: string[];
  keywords?: string[];
  looks_score?: number | null;
  face_features?: string[];
  appearance?: string[];
  account_kind?: string;
  model: string;
};

async function labelCreator(open: PageVideo[], all: { pinned: boolean }[], account: AccountPlace) {
  if (!all.length) throw new Error("TikHub returned no videos.");
  if (!open.length && all.length) {
    return { videos: [], category: "other", account_kind: "person", role: "unclear", commercial: "organic", catalog: "none", tags: [], subcategories: [], city: "", region: "", model: "" };
  }
  const shown = open.slice(0, 10);
  const withCover: string[] = [];
  const prompt = `These are unpinned recent TikTok posts, in order. Cover images follow for the first videos that have one.
Creator name: ${account.name || ""}
Creator bio: ${account.bio || ""}
Judge only the words, the bio, and those covers. Leave age, ethnicity, and gender as unknown when no face is visible. Leave city and region empty when no place is stated.
Return only JSON:
{"videos":[{"video_id":"","subject":"face|hands|back|none","framing":"product|person|mixed|deal_page","setting":"home|store|studio|outdoor|unknown","on_screen_text":false}],
"age_band":"teen|20s|30s|40s_plus|unknown","ethnicity":"east_asian|south_asian|southeast_asian|black|white|latino|middle_eastern|mixed|unknown","gender_presentation":"woman|man|mixed|unknown","language":"","city":"","region":"","role":"founder|affiliate|wearer|unclear","commercial":"organic|soft|hard","catalog":"single|many|none","category":"beauty|apparel|home|food|toy|fitness|kids|pet|health|other","subcategories":[],"tags":[],"keywords":[],"looks_score":null,"face_features":[],"appearance":[],"account_kind":"person|faceless|synthetic|mixed"}
keywords are searchable words taken from the captions and covers, including product, life-stage, and topic words such as maternity, pregnancy, toddler, skincare. Keep the creator's own words.
city is a short lowercase place from the bio, captions, or covers, such as los angeles, new york, miami, dallas, seoul. region is a country code such as US, KR, JP, GB. Leave both empty when the page does not name a place. Do not invent a city.
category is the single main shelf of the whole page, not one video. Use beauty only when skincare, makeup, or hair is the main subject across the page. A family, lifestyle, comedy, or travel page stays other even if one post mentions hair or makeup. Use food when cooking or recipes are the main subject. Use apparel when outfits or clothing sales are the main subject.
subcategories are the product types, from: skincare, makeup, hair, fragrance, nails, outfit, shoes, jewelry, furniture, kitchen, decor, supplement, snack, electronics, baby, cleaning.
tags are every distinct concrete word you can actually support from the captions and covers. Return as many as the page supports: visible objects, products, foods, brands, places, holidays, clothing, actions, and the creator's own topic words. Use short lowercase words or hyphenated phrases. Keep the creator's own words. Deduplicate. Do not invent tags that are not in the captions or covers. Do not return category labels such as people, body, setting, action, style, commerce, topic, or life-stage. Do not return an empty tags list when a face, hands, product, outfit, or on-screen text is visible.
Each video subject must be face, hands, back, or none.
looks_score is how castable the face is against a typical TikTok Shop affiliate, not against celebrities. 3 is a normal presentable creator. Most people are 2 or 3. Use 4 only when the face itself is a reason to cast them. Use 5 rarely. Use 1 when the face is incidental, awkward, or unflattering. Use null when no face is visible.
face_features, only from a visible face: round, oval, angular, soft, defined-jaw, full-lips, monolid, double-eyelid, freckles, beard, glasses, makeup.
appearance, only from what is visible: long-hair, short-hair, curly, blonde, dark-hair, styled, bare-face, glam, casual, polished.
account_kind is person when a real person is the subject, faceless when the page is products, screenshots, or hands with no person, synthetic when the face or scene looks generated, mixed when a real person and faceless or synthetic posts both appear.
${JSON.stringify(shown.map((video) => ({ video_id: video.videoId, caption: video.caption, duration_s: video.durationS, plays: video.plays, likes: video.likes, ai_label: video.aiLabel, ai_source: video.aiSource })))}`;
  const content: ({ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } })[] = [{ type: "text", text: prompt }];
  for (const video of shown) {
    if (withCover.length >= 3) break;
    if (!video.cover) continue;
    const image = await fetch(video.cover, { signal: AbortSignal.timeout(8000) }).catch(() => null);
    if (!image?.ok) continue;
    const buf = Buffer.from(await image.arrayBuffer());
    const mime = mimeOf(buf);
    if (!mime || buf.length < 800 || buf.length > 1_500_000) continue;
    withCover.push(video.videoId);
    content.push({ type: "image_url", image_url: { url: `data:${mime};base64,${buf.toString("base64")}` } });
  }
  if (!process.env.OPENROUTER_API_KEY) throw new Error("Set OPENROUTER_API_KEY or GEMINI_API_KEY.");
  try {
    return await askLabel(content);
  } catch (err) {
    if (content.length === 1) throw err;
    return askLabel([content[0]]);
  }
}

async function askLabel(content: ({ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } })[]) {
  return withRetry("OpenRouter", async () => {
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "google/gemma-3-27b-it", temperature: 0, max_tokens: 4000, response_format: { type: "json_object" }, messages: [{ role: "user", content }] }),
      signal: AbortSignal.timeout(45000),
    });
    const body = await readJson(response) as { choices?: { message?: { content?: string } }[]; error?: { message?: string; metadata?: { raw?: string; provider_name?: string } } };
    if (!response.ok) throw Object.assign(new Error(openRouterMessage(body, response.status)), { status: response.status });
    return readLabel(body.choices?.[0]?.message?.content || "", "google/gemma-3-27b-it");
  });
}

function readLabel(raw: string, model: string): LabelJudgment {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  let parsed: LabelJudgment;
  try {
    parsed = JSON.parse(start >= 0 && end > start ? raw.slice(start, end + 1) : "{}") as LabelJudgment;
  } catch {
    throw new Error("OpenRouter returned invalid JSON.");
  }
  return { ...parsed, videos: Array.isArray(parsed.videos) ? parsed.videos : [], model };
}

function applyVideoJudgment(videos: PageVideo[], judged: LabelJudgment["videos"]) {
  const byId = new Map(judged.map((video) => [String(video.video_id || ""), video]));
  for (const video of videos) {
    const row = video.pinned ? {} : byId.get(video.videoId) || {};
    video.subject = oneOf(row.subject, SUBJECTS, "none");
    video.framing = oneOf(row.framing, FRAMINGS, "person");
    video.setting = oneOf(row.setting, SETTINGS, "unknown");
    if (!video.pinned) video.onScreenText = Boolean(row.on_screen_text);
  }
}

function summarize(videos: PageVideo[], judgment: LabelJudgment, account: AccountPlace) {
  const open = videos.filter((video) => !video.pinned);
  const faceVideos = open.filter((video) => video.subject === "face").length;
  const faceSeen = faceVideos > 0;
  const plays = open.map((video) => video.plays);
  const playTotal = plays.reduce((sum, value) => sum + value, 0);
  const rate = (count: number) => (playTotal > 0 ? Math.round((count / playTotal) * 10000) / 100 : 0);
  const dates = open.map((video) => video.postedOn).filter((value): value is string => Boolean(value)).sort((a, b) => b.localeCompare(a));
  const hashtagCount = new Map<string, number>();
  for (const video of open) for (const tag of video.hashtags) hashtagCount.set(tag, (hashtagCount.get(tag) || 0) + 1);
  const tiktokAi = open.filter((video) => video.aiLabel > 0).length;
  const category = categoryOf(judgment, open);
  const language = languageOf(judgment.language, open);
  const tags = tagsOf(judgment.tags, open);
  const subcategories = wordList(judgment.subcategories, SUBCATEGORIES, 4);
  const place = placeOf({
    city: judgment.city,
    region: judgment.region,
    texts: [account.name, account.bio, ...open.flatMap((video) => [video.caption, ...video.hashtags, ...video.captionTopics]), ...tags],
    fallback: { city: account.city, metro: account.metro, region: account.region },
  });
  return {
    videosSeen: open.length,
    pinnedSkipped: videos.length - open.length,
    faceVideos,
    productOnlyVideos: open.filter((video) => video.framing === "product" || video.framing === "deal_page" || video.subject === "none").length,
    aiLabeled: open.filter((video) => video.aiLabel > 0 || video.createdByAi).length,
    shopAnchors: open.filter((video) => video.hasShopAnchor).length,
    slideshows: open.filter((video) => video.durationS === 0).length,
    minPlays: plays.length ? Math.min(...plays) : 0,
    medianPlays: median(plays),
    maxPlays: plays.length ? Math.max(...plays) : 0,
    stdPlays: std(plays),
    engagement: rate(open.reduce((sum, video) => sum + video.likes, 0)),
    commentRate: rate(open.reduce((sum, video) => sum + video.comments, 0)),
    shareRate: rate(open.reduce((sum, video) => sum + video.shares, 0)),
    newestPostOn: dates[0] || null,
    ageBand: faceSeen ? oneOf(judgment.age_band, AGES, "unknown") : "",
    ethnicity: faceSeen ? String(judgment.ethnicity || "unknown").slice(0, 40) : "",
    genderPresentation: faceSeen ? oneOf(judgment.gender_presentation, GENDERS, "unknown") : "",
    language,
    city: place.city,
    metro: place.metro,
    region: place.region,
    role: oneOf(judgment.role, ROLES, "unclear"),
    commercial: oneOf(judgment.commercial, COMMERCIALS, "organic"),
    catalog: oneOf(judgment.catalog, CATALOGS, "none"),
    category,
    subcategories,
    tags,
    captionTopics: [...new Set(open.flatMap((video) => video.captionTopics))],
    captionHashtags: [...hashtagCount.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 12).map(([tag]) => tag),
    keywords: keywordBag([
      category, judgment.role, judgment.commercial, judgment.catalog, language,
      place.city, place.metro, place.region,
      ...subcategories,
      ...tags,
      ...freeWords(judgment.keywords, 40),
      ...open.flatMap((video) => [...video.captionTopics, ...video.hashtags]),
    ]),
    looksScore: faceSeen ? looksScore(judgment.looks_score) : null,
    faceFeatures: faceSeen ? wordList(judgment.face_features, FACE_FEATURES, 6) : [],
    appearance: faceSeen ? wordList(judgment.appearance, APPEARANCE, 6) : [],
    accountKind: tiktokAi * 2 >= open.length && open.length > 0 ? "synthetic" : !faceSeen ? "faceless" : oneOf(judgment.account_kind, ACCOUNT_KINDS, "person"),
    model: judgment.model,
  };
}

function oneOf(value: unknown, allowed: Set<string>, fallback: string) {
  const text = String(value || "").trim();
  return allowed.has(text) ? text : fallback;
}

function languageOf(value: unknown, open: PageVideo[]) {
  const given = String(value || "").trim().toLowerCase().slice(0, 40);
  if (given) return given;
  const captions = open.map((video) => video.caption).join(" ");
  if (/[\uac00-\ud7af]/.test(captions)) return "korean";
  if (/[A-Za-z]{3,}/.test(captions)) return "english";
  return "";
}

function categoryOf(judgment: LabelJudgment, open: PageVideo[]) {
  const beautyHits = open.filter((video) => video.captionTopics.some((topic) => topic === "skincare" || topic === "makeup" || topic === "hair")).length;
  const foodHits = open.filter((video) => /\b(recipe|cook|bake|kitchen|ingredient)\b/i.test(video.caption)).length;
  if (beautyHits >= 2) return "beauty";
  const judged = oneOf(judgment.category, CATEGORIES, "other");
  const lifeHits = open.filter((video) => video.captionTopics.some((topic) => topic === "kids" || topic === "parenting" || topic === "baby")).length;
  if (judged === "beauty" && beautyHits <= 1 && lifeHits >= 2) return "other";
  if (judged === "beauty" && beautyHits === 0) return "other";
  if (judged === "other" && foodHits >= 3) return "food";
  return judged;
}

function tagsOf(values: unknown, open: PageVideo[]) {
  const seen = new Set<string>();
  const raw = Array.isArray(values) ? values : typeof values === "string" ? values.split(/[,|/]/) : [];
  for (const value of raw) {
    const text = String(value || "").trim().toLowerCase().replace(/_/g, "-").replace(/\s+/g, "-").replace(/[^\p{L}\p{N}-]/gu, "");
    if (!text || text.length < 2 || text.length > 40 || STOP_WORDS.has(text) || TAG_NOISE.has(text) || NOISE_WORD.test(text)) continue;
    seen.add(text);
  }
  for (const video of open) {
    if (video.subject === "face") seen.add("face");
    if (video.subject === "hands") seen.add("hands");
    if (video.framing === "product") seen.add("product");
    if (video.framing === "deal_page") seen.add("deal-page");
    if (video.onScreenText) seen.add("text-overlay");
  }
  return [...seen];
}

function wordList(values: unknown, allowed: Set<string>, limit: number) {
  const seen = new Set<string>();
  for (const value of Array.isArray(values) ? values : []) {
    const text = String(value || "").trim().toLowerCase().replace(/_/g, "-").replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "");
    if (!text || text.length > 32 || !allowed.has(text)) continue;
    seen.add(text);
    if (seen.size >= limit) break;
  }
  return [...seen];
}

function looksScore(value: unknown) {
  const score = Number(value);
  if (!Number.isInteger(score) || score < 1 || score > 5) return null;
  return score;
}

function freeWords(values: unknown, limit: number) {
  const seen = new Set<string>();
  for (const value of Array.isArray(values) ? values : []) {
    const text = String(value || "").trim().toLowerCase().replace(/_/g, "-").replace(/\s+/g, "-").replace(/[^\p{L}\p{N}-]/gu, "");
    if (!text || text.length < 3 || text.length > 32 || STOP_WORDS.has(text) || NOISE_WORD.test(text)) continue;
    seen.add(text);
    if (seen.size >= limit) break;
  }
  return [...seen];
}

function keywordBag(values: unknown[]) {
  return freeWords(values, 80);
}

function mimeOf(buf: Buffer) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return "";
}

function openRouterMessage(body: { error?: { message?: string; metadata?: { raw?: string; provider_name?: string } } }, status: number) {
  const raw = typeof body.error?.metadata?.raw === "string" ? body.error.metadata.raw.replace(/\s+/g, " ").trim() : "";
  return [body.error?.message || `OpenRouter ${status}`, body.error?.metadata?.provider_name, raw].filter(Boolean).join(" · ").slice(0, 280);
}

async function readJson(response: Response) {
  const text = await response.text();
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw Object.assign(new Error(`${response.status}: ${text.replace(/\s+/g, " ").trim().slice(0, 180) || "empty response"}`), { status: response.status });
  }
}

async function withRetry<T>(label: string, work: () => Promise<T>) {
  let last: unknown;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      return await work();
    } catch (err) {
      last = err;
      if (attempt === 3 || !retryable(err)) break;
      await new Promise((resolve) => setTimeout(resolve, 800 * 2 ** attempt));
    }
  }
  const message = last instanceof Error ? last.message : String(last);
  throw new Error(`${label}: ${message}`);
}

function retryable(err: unknown) {
  const status = typeof err === "object" && err && "status" in err ? Number((err as { status?: number }).status) : 0;
  const message = err instanceof Error ? err.message : String(err);
  if (status === 404 || /user does not exist/i.test(message)) return false;
  return status === 408 || status === 409 || status === 429 || status >= 500 || /provider returned error|timeout|temporar|overloaded|rate limit|invalid JSON|empty response|fetch failed|aborted/i.test(message);
}

async function beat(username: string) {
  await pool.query(`UPDATE creator_page_enrich_jobs SET updated_at = NOW() WHERE status IN ('running', 'stopping')`);
  await pool.query(`UPDATE creator_page_enrich_claims SET claimed_at = NOW() WHERE username = $1`, [username]);
}
