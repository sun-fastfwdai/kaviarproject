export type CrawlPickFilter = "all" | "yes" | "no";

export type CrawlPickOptions = {
  emailOnly: boolean;
  enriched: CrawlPickFilter;
  before: string | null;
  skipFailedSince?: string | null;
};

const chosen = (usernameCol: string, kalodataCol: string) =>
  `CASE WHEN pu.pulled_at IS NOT NULL THEN pu.${usernameCol} WHEN pk.pulled_at IS NOT NULL THEN pk.${kalodataCol} ELSE pu.${usernameCol} END`;

/** One crawl refill: next accounts that still need enrich, highest followers first. */
export function crawlPickQuery(o: CrawlPickOptions, limit: number, claimsSql: string) {
  const params: unknown[] = [];
  const where: string[] = [claimsSql];
  if (o.emailOnly) where.push("a.email IS NOT NULL AND btrim(a.email) <> ''");
  if (o.skipFailedSince) {
    params.push(o.skipFailedSince);
    where.push(`NOT (p.pulled_at IS NOT NULL AND p.pulled_at >= $${params.length})`);
  }
  if (o.before) {
    params.push(o.before);
    where.push(`(p.pulled_at IS NULL OR p.pulled_at < $${params.length})`);
  }
  if (o.enriched === "yes") where.push("p.pulled_at IS NOT NULL AND (p.videos_seen + p.pinned_skipped) > 0");
  if (o.enriched === "no") {
    where.push("(p.pulled_at IS NULL OR (p.videos_seen + p.pinned_skipped) = 0 OR cardinality(COALESCE(p.tags, '{}')) = 0 OR cardinality(COALESCE(p.keywords, '{}')) = 0)");
  }
  params.push(Math.max(1, Math.floor(limit) || 1));
  const text = `
    SELECT p.creator_id AS "creatorId", a.username, a.name, a.followers,
           (a.email IS NOT NULL AND btrim(a.email) <> '') AS "hasEmail",
           p.pulled_at AS "pulledAt", p.labeled_at AS "labeledAt", COALESCE(p.category, '') AS category,
           COALESCE(p.tags, '{}') AS tags, COALESCE(p.keywords, '{}') AS keywords, COALESCE(p.videos_seen, 0) AS "videosSeen",
           COALESCE(p.city, '') AS city, COALESCE(p.metro, '') AS metro, COALESCE(p.region, '') AS region
    FROM tiktok_accounts a
    LEFT JOIN LATERAL (
      SELECT k.creator_id
      FROM tiktok_kalodata_creators k
      WHERE lower(k.username) = a.username
      ORDER BY k.creator_id
      LIMIT 1
    ) k ON true
    LEFT JOIN creator_page_profiles pu ON pu.creator_id = a.username
    LEFT JOIN creator_page_profiles pk ON pk.creator_id = k.creator_id
    LEFT JOIN LATERAL (
      SELECT
        CASE
          WHEN pu.pulled_at IS NOT NULL THEN a.username
          WHEN pk.pulled_at IS NOT NULL THEN k.creator_id
          WHEN k.creator_id IS NOT NULL THEN k.creator_id
          ELSE a.username
        END AS creator_id,
        ${chosen("pulled_at", "pulled_at")} AS pulled_at,
        ${chosen("labeled_at", "labeled_at")} AS labeled_at,
        ${chosen("category", "category")} AS category,
        ${chosen("tags", "tags")} AS tags,
        ${chosen("keywords", "keywords")} AS keywords,
        COALESCE(${chosen("videos_seen", "videos_seen")}, 0) AS videos_seen,
        COALESCE(${chosen("pinned_skipped", "pinned_skipped")}, 0) AS pinned_skipped,
        ${chosen("city", "city")} AS city,
        ${chosen("metro", "metro")} AS metro,
        ${chosen("region", "region")} AS region
    ) p ON true
    WHERE ${where.join(" AND ")}
    ORDER BY a.followers DESC, a.username
    LIMIT $${params.length}`;
  return { text, params };
}
