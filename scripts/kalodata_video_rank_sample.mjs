#!/usr/bin/env node
/**
 * One Kalodata video-rank page per creator, spread across GMV levels 1–4.
 *
 * The creators are spread across that level's 30-day revenue, not the top of
 * it. Each call is last30Day, revenue DESC, page 1, up to 100 videos, 0.1
 * credit. --per-level 75 is 300 creators and 30 credits.
 *
 *   node scripts/kalodata_video_rank_sample.mjs
 *   node scripts/kalodata_video_rank_sample.mjs --per-level 75
 *
 * Writes only to localhost. A creator
 * already in tiktok_kalodata_video_pulls is not requested again.
 */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Prisma, PrismaClient } from "./ingest-db.mjs";
import { loadRootEnv } from "./ingest-db.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
loadRootEnv(root);

const KALODATA = "https://www.kalodata.com/openapi/v1";
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const CREDIT = 0.1;
const CREDIT_FLOOR = 1;
const MIGRATION = "20261108170000_kalodata_video_rank";
const PER_LEVEL = 25;

function databaseUrl() {
  if (!process.env.CRAWL_DATABASE_URL) throw new Error("CRAWL_DATABASE_URL is unset.");
  return process.env.CRAWL_DATABASE_URL;
}

function targetOf(url) {
  const parsed = new URL(url);
  const database = parsed.pathname.replace(/^\//, "") || "(server default)";
  return {
    local: parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1",
    label: `${parsed.host}/${database}`,
  };
}

function sleep(ms) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

function num(value) {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function whole(value) {
  const parsed = num(value);
  return parsed == null ? null : Math.round(parsed);
}

async function kalodata(path, body) {
  const key = process.env.KALODATA_API_KEY;
  if (!key) throw new Error("Set KALODATA_API_KEY.");
  let last = {};
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await fetch(KALODATA + path, {
      method: body ? "POST" : "GET",
      headers: {
        "secret-key": key,
        "User-Agent": USER_AGENT,
        Accept: "application/json",
        ...(body ? { "content-type": "application/json;charset=UTF-8" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const payload = await response.json().catch(() => ({}));
    const message = String(payload.message || "");
    if (/credit|balance/i.test(message)) throw new Error(message || "Kalodata balance is spent");
    if (/not found/i.test(message)) return payload;
    if (Array.isArray(payload.data) || (payload.data && typeof payload.data === "object")) return payload;
    last = payload;
    await sleep(1200 * (attempt + 1));
  }
  return last;
}

async function balance() {
  const payload = await kalodata("/credit/balance");
  const data = payload.data;
  return data && data.totalRemain != null ? Number(data.totalRemain) : null;
}

async function ensureSchema(prisma) {
  const existing = await prisma.$queryRaw`
    SELECT migration_name FROM _prisma_migrations WHERE migration_name = ${MIGRATION} LIMIT 1
  `;
  if (existing.length) return;
  const sql = readFileSync(
    resolve(root, "packages/shared/prisma/migrations", MIGRATION, "migration.sql"),
    "utf8",
  );
  const executable = sql
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");
  for (const statement of executable.split(";").map((part) => part.trim()).filter(Boolean)) {
    await prisma.$executeRawUnsafe(statement);
  }
  const checksum = createHash("sha256").update(sql).digest("hex");
  await prisma.$executeRaw`
    INSERT INTO _prisma_migrations
      (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
    VALUES
      (${randomUUID()}, ${checksum}, NOW(), ${MIGRATION}, NULL, NULL, NOW(), 1)
  `;
}

function refetch() {
  return process.argv.includes("--refetch");
}

function perLevel() {
  const index = process.argv.indexOf("--per-level");
  const raw = index >= 0 ? process.argv[index + 1] : String(PER_LEVEL);
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 500) {
    throw new Error("--per-level needs an integer from 1 to 500.");
  }
  return parsed;
}

async function storedPull(prisma) {
  return prisma.$queryRaw`
    SELECT creator_id, username, level, 0::float AS revenue
    FROM tiktok_kalodata_video_pulls
    ORDER BY level, username
  `;
}

async function pick(prisma, count) {
  // NTILE wants a literal, and count is the validated --per-level integer.
  return prisma.$queryRawUnsafe(`
    WITH buckets AS (
      SELECT c.creator_id, c.username, c.level, c.revenue::float AS revenue,
             NTILE(${count}) OVER (PARTITION BY c.level ORDER BY c.revenue, c.creator_id) AS bucket
      FROM tiktok_kalodata_creators c
      WHERE c.level IN (1, 2, 3, 4)
        AND NOT EXISTS (
          SELECT 1 FROM tiktok_kalodata_video_pulls p WHERE p.creator_id = c.creator_id
        )
    ),
    chosen AS (
      SELECT creator_id, username, level, revenue,
             ROW_NUMBER() OVER (PARTITION BY level, bucket ORDER BY revenue, creator_id) AS n
      FROM buckets
    )
    SELECT creator_id, username, level, revenue
    FROM chosen
    WHERE n = 1
    ORDER BY level, revenue
  `);
}

function videoRow(creatorId, row) {
  const videoId = String(row.video_id || "");
  return {
    creatorId,
    videoId,
    handle: String(row.belonged_creator_handle || "").replace(/^@+/, ""),
    title: String(row.video_title || ""),
    revenue: num(row.revenue),
    views: whole(row.views),
    growth: num(row.revenue_growth_rate),
    digg: whole(row.digg_count),
    comment: whole(row.comment_count),
    share: whole(row.share_count),
    ad: whole(row.ad),
    adRevenue: num(row.ad_revenue_ratio),
    adView: num(row.ad_view_ratio),
    roas: num(row.ads_roas),
    ai: whole(row.ai_video),
    debut: String(row.creator_debut || ""),
    published: String(row.publish_date || ""),
    rank: JSON.stringify(row),
  };
}

async function save(prisma, person, rows) {
  if (rows.length) {
    const values = Prisma.join(
      rows.map(
        (row) => Prisma.sql`(
          ${row.creatorId}, ${row.videoId}, ${row.handle}, ${row.title},
          ${row.revenue}, ${row.views}, ${row.growth}, ${row.digg}, ${row.comment}, ${row.share},
          ${row.ad}, ${row.adRevenue}, ${row.adView}, ${row.roas}, ${row.ai},
          ${row.debut}, ${row.published}, ${row.rank}::jsonb, NOW()
        )`,
      ),
    );
    await prisma.$executeRaw`
      INSERT INTO tiktok_kalodata_videos (
        creator_id, video_id, handle, title, revenue, views, revenue_growth_rate,
        digg_count, comment_count, share_count, ad, ad_revenue_ratio, ad_view_ratio,
        ads_roas, ai_video, creator_debut, publish_date, rank, pulled_at
      )
      VALUES ${values}
      ON CONFLICT (creator_id, video_id) DO UPDATE SET
        handle = EXCLUDED.handle,
        title = EXCLUDED.title,
        revenue = EXCLUDED.revenue,
        views = EXCLUDED.views,
        revenue_growth_rate = EXCLUDED.revenue_growth_rate,
        digg_count = EXCLUDED.digg_count,
        comment_count = EXCLUDED.comment_count,
        share_count = EXCLUDED.share_count,
        ad = EXCLUDED.ad,
        ad_revenue_ratio = EXCLUDED.ad_revenue_ratio,
        ad_view_ratio = EXCLUDED.ad_view_ratio,
        ads_roas = EXCLUDED.ads_roas,
        ai_video = EXCLUDED.ai_video,
        creator_debut = EXCLUDED.creator_debut,
        publish_date = EXCLUDED.publish_date,
        rank = EXCLUDED.rank,
        pulled_at = NOW()
    `;
  }
  await prisma.$executeRaw`
    INSERT INTO tiktok_kalodata_video_pulls (creator_id, username, level, video_count, pulled_at)
    VALUES (${person.creator_id}, ${person.username}, ${person.level}, ${rows.length}, NOW())
    ON CONFLICT (creator_id) DO UPDATE SET
      video_count = EXCLUDED.video_count,
      pulled_at = NOW()
  `;
}

async function main() {
  const url = databaseUrl();
  const target = targetOf(url);
  if (!target.local) throw new Error(`Refusing a non-local database: ${target.label}`);
  console.log(`database ${target.label}`);
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  let spent = 0;
  try {
    await ensureSchema(prisma);
    const people = refetch() ? await storedPull(prisma) : await pick(prisma, perLevel());
    if (refetch() && people.length === 0) throw new Error("No stored video pulls to refetch.");
    const byLevel = new Map();
    for (const person of people) byLevel.set(person.level, (byLevel.get(person.level) || 0) + 1);
    console.log(
      `picked ${people.length} ${[1, 2, 3, 4].map((level) => `L${level} ${byLevel.get(level) || 0}`).join(", ")}`,
    );
    const start = await balance();
    console.log(`kalodata credits ${start}`);
    if (start != null && start < people.length * CREDIT + CREDIT_FLOOR) {
      throw new Error(`Need ${people.length * CREDIT} credits, have ${start}.`);
    }
    for (const person of people) {
      const payload = await kalodata("/tiktok/video/rank", {
        region: "US",
        language: "en-US",
        currency: "USD",
        date_range: "last30Day",
        creator_id: person.creator_id,
        page_number: 1,
        page_size: 100,
        sort_field: { field: refetch() ? "publish_date" : "revenue", type: "DESC" },
      });
      const batch = Array.isArray(payload.data) ? payload.data : null;
      if (!batch && !/not found/i.test(String(payload.message || ""))) {
        throw new Error(`@${person.username} was not a video page: ${payload.message || "no data"}`);
      }
      spent = Math.round((spent + CREDIT) * 10) / 10;
      const rows = (batch || []).map((row) => videoRow(person.creator_id, row)).filter((row) => row.videoId);
      if (refetch()) {
        await prisma.$executeRaw`
          DELETE FROM tiktok_kalodata_videos WHERE creator_id = ${person.creator_id}
        `;
      }
      await save(prisma, person, rows);
      console.log(`L${person.level} @${person.username} videos ${rows.length} credits ${spent}`);
      await sleep(120);
    }
    const summary = await prisma.$queryRaw`
      SELECT p.level,
             COUNT(*)::int AS creators,
             COALESCE(SUM(p.video_count), 0)::int AS videos
      FROM tiktok_kalodata_video_pulls p
      GROUP BY p.level
      ORDER BY p.level
    `;
    console.log(`saved ${JSON.stringify(summary)} credits left ${await balance()} spent ${spent}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
