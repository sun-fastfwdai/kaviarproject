#!/usr/bin/env node
/**
 * Write the Kalodata creator directory to the CSVs the migrate job loads.
 *
 * The rank payload stays behind. The category screen and the score job read
 * the scalar columns, and the payload would make the file too large to commit.
 *
 *   node scripts/export-kalodata-directory.mjs
 *
 * Reads only, and only from localhost.
 */
import { createWriteStream } from "node:fs";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient, loadRootEnv } from "./ingest-db.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
loadRootEnv(root);

const url = process.env.CRAWL_DATABASE_URL;
if (!url) throw new Error("CRAWL_DATABASE_URL is unset.");
const host = new URL(url).hostname;
if (host !== "localhost" && host !== "127.0.0.1") {
  throw new Error(`Refusing a non-local database: ${host}`);
}

const dir = resolve(root, "scripts/data/kalodata-directory");
mkdirSync(dir, { recursive: true });

function cell(value) {
  if (value == null) return "";
  const text = typeof value === "bigint" ? value.toString() : String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

async function writeCsv(file, header, rows) {
  await new Promise((resolveWrite, reject) => {
    const out = createWriteStream(file);
    out.on("error", reject);
    out.on("finish", resolveWrite);
    out.write(`${header.join(",")}\n`);
    for (const row of rows) out.write(`${header.map((column) => cell(row[column])).join(",")}\n`);
    out.end();
  });
  console.log(`${file} ${rows.length}`);
}

const prisma = new PrismaClient({ datasources: { db: { url } } });
try {
  const creators = await prisma.$queryRaw`
    SELECT creator_id, username, nickname, followers, revenue::text AS revenue,
           revenue_growth_rate::text AS revenue_growth_rate,
           content_views, sales_volume, video_revenue::text AS video_revenue,
           live_revenue::text AS live_revenue, level, source_range, first_range,
           last_range, email, region
    FROM tiktok_kalodata_creators
    ORDER BY creator_id
  `;
  await writeCsv(resolve(dir, "creators.csv"), [
    "creator_id", "username", "nickname", "followers", "revenue", "revenue_growth_rate",
    "content_views", "sales_volume", "video_revenue", "live_revenue", "level",
    "source_range", "first_range", "last_range", "email", "region",
  ], creators);
  const categories = await prisma.$queryRaw`
    SELECT creator_id, category_id, category_name
    FROM tiktok_kalodata_creator_categories
    ORDER BY creator_id, category_id
  `;
  await writeCsv(resolve(dir, "categories.csv"), ["creator_id", "category_id", "category_name"], categories);
} finally {
  await prisma.$disconnect();
}
