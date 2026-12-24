#!/usr/bin/env node
/**
 * Copy the 100-creator videos with 30-day revenue of at least $100 into
 * tiktok_kalodata_video_enrich. No API calls. The per-creator GMV distribution
 * stays on tiktok_kalodata_videos.
 *
 *   node scripts/kalodata_video_enrich_queue.mjs
 *
 * Writes only to localhost. 
 */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Prisma, PrismaClient } from "./ingest-db.mjs";
import { loadRootEnv } from "./ingest-db.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
loadRootEnv(root);

const MIGRATION = "20261108220000_kalodata_video_enrich";
const GMV_MIN = 100;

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

async function main() {
  const url = databaseUrl();
  const target = targetOf(url);
  if (!target.local) throw new Error(`Refusing a non-local database: ${target.label}`);
  console.log(`database ${target.label}`);
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    await ensureSchema(prisma);
    const creators = await prisma.$queryRaw`
      SELECT creator_id, username, level
      FROM tiktok_kalodata_video_pulls
      ORDER BY level, username
    `;
    const videos = await prisma.$queryRaw`
      SELECT creator_id, video_id, handle, revenue::float AS revenue, views, title, publish_date
      FROM tiktok_kalodata_videos
      ORDER BY creator_id, revenue DESC NULLS LAST, video_id
    `;
    const byCreator = new Map();
    for (const video of videos) {
      const list = byCreator.get(video.creator_id) || [];
      list.push(video);
      byCreator.set(video.creator_id, list);
    }

    await prisma.$executeRaw`DELETE FROM tiktok_kalodata_video_enrich`;

    const enrichValues = [];
    for (const creator of creators) {
      const list = byCreator.get(creator.creator_id) || [];
      const enrich = list
        .map((video, index) => ({ ...video, rank: index + 1 }))
        .filter((video) => video.revenue >= GMV_MIN);
      enrichValues.push(...enrich.map((video) => ({
        videoId: video.video_id,
        creatorId: creator.creator_id,
        handle: video.handle || creator.username,
        level: creator.level,
        revenue: video.revenue,
        rank: video.rank,
        views: video.views,
        title: video.title || "",
        publishDate: video.publish_date || "",
      })));
    }

    for (let start = 0; start < enrichValues.length; start += 200) {
      const slice = enrichValues.slice(start, start + 200);
      const values = Prisma.join(
        slice.map(
          (row) => Prisma.sql`(
            ${row.videoId}, ${row.creatorId}, ${row.handle}, ${row.level}, ${row.revenue},
            ${row.rank}, ${row.views}, ${row.title}, ${row.publishDate}, NOW()
          )`,
        ),
      );
      await prisma.$executeRaw`
        INSERT INTO tiktok_kalodata_video_enrich
          (video_id, creator_id, handle, level, revenue, rank, views, title, publish_date, built_at)
        VALUES ${values}
      `;
    }

    const summary = await prisma.$queryRaw`
      SELECT
        (SELECT COUNT(DISTINCT creator_id)::int FROM tiktok_kalodata_video_pulls) AS creators,
        (SELECT COUNT(*)::int FROM tiktok_kalodata_videos) AS videos,
        (SELECT COUNT(*)::int FROM tiktok_kalodata_video_enrich) AS enrich,
        (SELECT COUNT(*)::int FROM tiktok_kalodata_video_pulls p
           WHERE NOT EXISTS (
             SELECT 1 FROM tiktok_kalodata_video_enrich e WHERE e.creator_id = p.creator_id
           )) AS none_to_enrich
    `;
    console.log(JSON.stringify(summary[0]));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
