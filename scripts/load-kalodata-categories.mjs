#!/usr/bin/env node
/**
 * Expand the 10k sample's Kalodata category lists into
 * tiktok_kalodata_creator_categories.
 *
 * One row per creator and top-level category. People whose category_list is
 * null, including highlightbreaks, are left out. No Kalodata calls.
 *
 *   node scripts/load-kalodata-categories.mjs
 *
 * Writes only to a localhost database. 
 */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Prisma, PrismaClient } from "./ingest-db.mjs";
import { loadRootEnv } from "./ingest-db.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
loadRootEnv(root);

const MIGRATION = "20261106123000_kalodata_creator_categories";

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

function pairsOf(rank) {
  const names = Array.isArray(rank?.category_list) ? rank.category_list : [];
  const ids = Array.isArray(rank?.category_id_list) ? rank.category_id_list : [];
  const count = Math.min(names.length, ids.length);
  const pairs = [];
  const seen = new Set();
  for (let i = 0; i < count; i += 1) {
    const categoryId = String(ids[i] || "").trim();
    const categoryName = String(names[i] || "").trim();
    if (!categoryId || !categoryName || seen.has(categoryId)) continue;
    seen.add(categoryId);
    pairs.push({ categoryId, categoryName });
  }
  return pairs;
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
    const rows = await prisma.$queryRaw`
      SELECT s.creator_id, c.rank
      FROM tiktok_tikhub_sample s
      JOIN tiktok_kalodata_creators c ON c.creator_id = s.creator_id
      WHERE jsonb_typeof(c.rank->'category_list') = 'array'
    `;
    const flat = [];
    for (const row of rows) {
      for (const pair of pairsOf(row.rank)) {
        flat.push({ creatorId: row.creator_id, ...pair });
      }
    }
    await prisma.$executeRaw`DELETE FROM tiktok_kalodata_creator_categories`;
    const size = 400;
    for (let start = 0; start < flat.length; start += size) {
      const slice = flat.slice(start, start + size);
      const values = Prisma.join(
        slice.map(
          (row) => Prisma.sql`(${row.creatorId}, ${row.categoryId}, ${row.categoryName})`,
        ),
      );
      await prisma.$executeRaw`
        INSERT INTO tiktok_kalodata_creator_categories (creator_id, category_id, category_name)
        VALUES ${values}
      `;
    }
    const summary = await prisma.$queryRaw`
      SELECT COUNT(*)::int AS rows,
             COUNT(DISTINCT creator_id)::int AS creators,
             COUNT(DISTINCT category_id)::int AS categories
      FROM tiktok_kalodata_creator_categories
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
