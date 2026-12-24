#!/usr/bin/env node
/**
 * Load a Kalodata creators CSV into the database this process is on.
 *
 *   node scripts/load-kalodata-creators.mjs --csv creators.csv
 *   node scripts/load-kalodata-creators.mjs --csv creators.csv --yes
 *
 * `--ci` is the migrate job. It writes through `psql` and that job's
 * session-mode `DATABASE_URL`. dev and develop write the dev database and
 * main writes production. Every other ref is refused.
 *
 * Existing accounts keep their video stats, tags, and any email already
 * stored. Empty profile fields are filled. Commerce rows upsert on
 * (creator_id, category_id, date_range).
 */
import { spawnSync } from "node:child_process";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadRootEnv } from "./ingest-db.mjs";
import { parseCsv, planLoad, renderLoadSql } from "./kalodata_load_lib.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
loadRootEnv(root);

function arg(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) return null;
  return process.argv[index + 1] ?? null;
}

const csvPath = arg("--csv");
const dateRange = arg("--range") || "last30Day";
const currency = arg("--currency") || "USD";
const confirmed = process.argv.includes("--yes");
const ci = process.argv.includes("--ci");

if (!csvPath) {
  console.error("Pass --csv <path>.");
  process.exit(2);
}

const planned = planLoad(parseCsv(readFileSync(csvPath, "utf8")), { dateRange, currency });
const withEmail = planned.accounts.filter((row) => row.email).length;

console.log(
  `${planned.accounts.length} accounts (${withEmail} with an email), ${planned.stats.length} commerce rows, ${planned.skipped} skipped`,
);
console.log(`Window ${planned.dateRange} ${planned.currency}. Existing video stats and tags are left as they are.\n`);

if (!confirmed) {
  console.log("Re-run with --yes to write.\n");
  process.exit(0);
}

if (ci) {
  const ref = process.env.GITHUB_REF || "";
  if (process.env.GITHUB_ACTIONS !== "true" || (ref !== "refs/heads/dev" && ref !== "refs/heads/develop" && ref !== "refs/heads/main")) {
    console.error("Refusing --ci outside a dev, develop, or main push.");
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
  const sqlPath = join(tmpdir(), `kalodata-load-${process.pid}.sql`);
  writeFileSync(sqlPath, renderLoadSql(planned));
  const result = spawnSync("psql", [databaseUrl, "-v", "ON_ERROR_STOP=1", "-f", sqlPath], {
    stdio: "inherit",
  });
  unlinkSync(sqlPath);
  process.exit(result.status ?? 1);
}

const { PrismaClient, databaseUrl, targetOf } = await import("./ingest-db.mjs");
const url = databaseUrl();
const target = targetOf(url);
console.log(`Target — ${target.label}`);
if (!target.local) {
  console.error("Refusing a non-local database. The migrate job loads this file on dev, develop, and main.");
  process.exit(1);
}
const prisma = new PrismaClient({ datasources: { db: { url } } });

const CHUNK = 200;

async function writeAccounts(rows) {
  for (let offset = 0; offset < rows.length; offset += CHUNK) {
    const chunk = rows.slice(offset, offset + CHUNK);
    await prisma.$transaction(
      chunk.map(
        (row) => prisma.$executeRaw`
          INSERT INTO tiktok_accounts
            (username, name, bio, email, followers, sec_uid, bio_link, region, found_via_seed)
          VALUES
            (${row.username}, ${row.name}, ${row.bio}, ${row.email}, ${row.followers},
             ${row.secUid}, ${row.bioLink}, ${row.region}, 'kalodata')
          ON CONFLICT (username) DO UPDATE SET
            name = CASE WHEN tiktok_accounts.name = '' THEN EXCLUDED.name ELSE tiktok_accounts.name END,
            bio = CASE WHEN tiktok_accounts.bio = '' THEN EXCLUDED.bio ELSE tiktok_accounts.bio END,
            email = COALESCE(NULLIF(tiktok_accounts.email, ''), EXCLUDED.email),
            followers = GREATEST(tiktok_accounts.followers, EXCLUDED.followers),
            sec_uid = COALESCE(NULLIF(tiktok_accounts.sec_uid, ''), EXCLUDED.sec_uid),
            bio_link = COALESCE(NULLIF(tiktok_accounts.bio_link, ''), EXCLUDED.bio_link),
            region = COALESCE(NULLIF(tiktok_accounts.region, ''), EXCLUDED.region),
            updated_at = now()
        `,
      ),
      { timeout: 120_000 },
    );
  }
}

async function writeStats(rows) {
  for (let offset = 0; offset < rows.length; offset += CHUNK) {
    const chunk = rows.slice(offset, offset + CHUNK);
    await prisma.$transaction(
      chunk.map(
        (row) => prisma.$executeRaw`
          INSERT INTO tiktok_kalodata_stats (
            creator_id, category_id, date_range, username, category_query, level,
            followers_band, currency, revenue, revenue_growth_rate, content_views,
            sales_volume, video_revenue, live_revenue
          ) VALUES (
            ${row.creatorId}, ${row.categoryId}, ${row.dateRange}, ${row.username},
            ${row.categoryQuery}, ${row.level}, ${row.followersBand}, ${row.currency},
            ${row.revenue}::decimal, ${row.revenueGrowthRate}::decimal,
            ${row.contentViews}::bigint, ${row.salesVolume}::bigint,
            ${row.videoRevenue}::decimal, ${row.liveRevenue}::decimal
          )
          ON CONFLICT (creator_id, category_id, date_range) DO UPDATE SET
            username = EXCLUDED.username,
            category_query = EXCLUDED.category_query,
            level = EXCLUDED.level,
            followers_band = EXCLUDED.followers_band,
            currency = EXCLUDED.currency,
            revenue = EXCLUDED.revenue,
            revenue_growth_rate = EXCLUDED.revenue_growth_rate,
            content_views = EXCLUDED.content_views,
            sales_volume = EXCLUDED.sales_volume,
            video_revenue = EXCLUDED.video_revenue,
            live_revenue = EXCLUDED.live_revenue,
            pulled_at = now()
        `,
      ),
      { timeout: 120_000 },
    );
  }
}

try {
  await writeAccounts(planned.accounts);
  await writeStats(planned.stats);
  const stored = await prisma.$queryRaw`
    SELECT count(*)::int AS stats,
           count(DISTINCT username)::int AS accounts
    FROM tiktok_kalodata_stats
    WHERE date_range = ${planned.dateRange}
  `;
  console.log(`Stored ${stored[0].accounts} accounts and ${stored[0].stats} ${planned.dateRange} commerce rows.\n`);
} finally {
  await prisma.$disconnect();
}
