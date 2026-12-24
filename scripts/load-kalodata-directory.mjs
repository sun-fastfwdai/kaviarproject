#!/usr/bin/env node
/**
 * Load the Kalodata creator directory.
 *
 *   node scripts/load-kalodata-directory.mjs --yes --ci
 *
 * `--ci` is the migrate job and the manual load workflow. It writes through
 * psql and that job's session-mode CRAWL_DATABASE_URL. dev and develop write the
 * crawl database and main writes production crawl. Every other ref is refused.
 *
 * Re-running updates the scalar columns and inserts categories that are
 * missing. The stored rank payload is left alone.
 */
import { spawnSync } from "node:child_process";
import { writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadRootEnv } from "./ingest-db.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
loadRootEnv(root);

const dir = resolve(root, "scripts/data/kalodata-directory");
const creators = resolve(dir, "creators.csv");
const categories = resolve(dir, "categories.csv");
const ci = process.argv.includes("--ci");
const confirmed = process.argv.includes("--yes");

if (!ci) {
  console.error("This file loads through the migrate job. Pass --ci from GitHub Actions.");
  process.exit(1);
}
if (!confirmed) {
  console.error("Pass --yes to write.");
  process.exit(1);
}

const ref = process.env.GITHUB_REF || "";
if (process.env.GITHUB_ACTIONS !== "true" || (ref !== "refs/heads/dev" && ref !== "refs/heads/develop" && ref !== "refs/heads/main")) {
  console.error("Refusing --ci outside a dev, develop, or main run.");
  process.exit(1);
}
const databaseUrl = process.env.CRAWL_DATABASE_URL || "";
if (!databaseUrl) {
  console.error("CRAWL_DATABASE_URL is empty.");
  process.exit(1);
}

let label = "remote database";
try {
  const url = new URL(databaseUrl);
  label = `${url.host}/${url.pathname.replace(/^\//, "")}`;
} catch {
  // A password character can make the URL unparsable. Do not print it.
}
console.log(`Target — ${label}`);

function csvRows(path) {
  const text = spawnSync("wc", ["-l", path], { encoding: "utf8" });
  const n = Number(String(text.stdout || "").trim().split(/\s+/)[0]);
  return Number.isFinite(n) ? Math.max(0, n - 1) : 0;
}

const wantCreators = csvRows(creators);
const wantCategories = csvRows(categories);
const existing = spawnSync("psql", [databaseUrl, "-v", "ON_ERROR_STOP=1", "-tA", "-c",
  "select (select count(*) from tiktok_kalodata_creators)::int || ' ' || (select count(*) from tiktok_kalodata_creator_categories)::int"], { encoding: "utf8" });
if (existing.status === 0) {
  const [haveCreators, haveCategories] = String(existing.stdout || "").trim().split(/\s+/).map(Number);
  if (haveCreators === wantCreators && haveCategories === wantCategories) {
    console.log(`Directory already loaded — ${haveCreators} creators, ${haveCategories} categories.`);
    process.exit(0);
  }
}

const sqlPath = resolve(tmpdir(), `kalodata-directory-${process.pid}.sql`);
const sql = `
SET statement_timeout = 0;
CREATE TEMP TABLE kalodata_directory_creators (
  creator_id text,
  username text,
  nickname text,
  followers text,
  revenue text,
  revenue_growth_rate text,
  content_views text,
  sales_volume text,
  video_revenue text,
  live_revenue text,
  level text,
  source_range text,
  first_range text,
  last_range text,
  email text,
  region text
);
\\copy kalodata_directory_creators FROM '${creators}' WITH (FORMAT csv, HEADER true, NULL '')

INSERT INTO tiktok_kalodata_creators (
  creator_id, username, nickname, followers, revenue, revenue_growth_rate,
  content_views, sales_volume, video_revenue, live_revenue, level,
  source_range, first_range, last_range, email, region, pulled_at, updated_at
)
SELECT creator_id, username, COALESCE(nickname, ''),
       NULLIF(followers, '')::int,
       NULLIF(revenue, '')::numeric,
       NULLIF(revenue_growth_rate, '')::numeric,
       NULLIF(content_views, '')::bigint,
       NULLIF(sales_volume, '')::bigint,
       NULLIF(video_revenue, '')::numeric,
       NULLIF(live_revenue, '')::numeric,
       COALESCE(NULLIF(level, '')::int, 0),
       COALESCE(source_range, ''),
       COALESCE(first_range, ''),
       COALESCE(last_range, ''),
       NULLIF(email, ''),
       COALESCE(NULLIF(region, ''), 'US'),
       NOW(), NOW()
FROM kalodata_directory_creators
ON CONFLICT (creator_id) DO UPDATE SET
  username = EXCLUDED.username,
  nickname = EXCLUDED.nickname,
  followers = EXCLUDED.followers,
  revenue = EXCLUDED.revenue,
  revenue_growth_rate = EXCLUDED.revenue_growth_rate,
  content_views = EXCLUDED.content_views,
  sales_volume = EXCLUDED.sales_volume,
  video_revenue = EXCLUDED.video_revenue,
  live_revenue = EXCLUDED.live_revenue,
  level = EXCLUDED.level,
  source_range = EXCLUDED.source_range,
  first_range = EXCLUDED.first_range,
  last_range = EXCLUDED.last_range,
  email = COALESCE(EXCLUDED.email, tiktok_kalodata_creators.email),
  region = EXCLUDED.region,
  updated_at = NOW();

CREATE TEMP TABLE kalodata_directory_categories (
  creator_id text,
  category_id text,
  category_name text
);
\\copy kalodata_directory_categories FROM '${categories}' WITH (FORMAT csv, HEADER true, NULL '')

INSERT INTO tiktok_kalodata_creator_categories (creator_id, category_id, category_name)
SELECT creator_id, category_id, category_name
FROM kalodata_directory_categories
WHERE creator_id <> '' AND category_id <> '' AND category_name <> ''
ON CONFLICT (creator_id, category_id) DO UPDATE SET
  category_name = EXCLUDED.category_name;

SELECT
  (SELECT COUNT(*) FROM tiktok_kalodata_creators) AS creators,
  (SELECT COUNT(*) FROM tiktok_kalodata_creator_categories) AS categories;
`;
writeFileSync(sqlPath, sql);
const result = spawnSync("psql", [databaseUrl, "-v", "ON_ERROR_STOP=1", "-f", sqlPath], {
  stdio: "inherit",
});
unlinkSync(sqlPath);
process.exit(result.status ?? 1);
