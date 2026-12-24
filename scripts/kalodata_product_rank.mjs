#!/usr/bin/env node
/**
 * Kalodata product rank for every creator already in tiktok_kalodata_video_pulls.
 *
 * Gives the commission rate and the unit price the creator actually sold at.
 * TikTok Shop has a list price but not the creator's cut, so this is the only
 * place a payout-shaped feature comes from.
 *
 * One page of 100 per creator, 0.1 credit each, sorted by revenue.
 *
 *   node scripts/kalodata_product_rank.mjs
 *
 * Writes only to localhost. Creators already
 * in tiktok_kalodata_product_pulls are skipped.
 */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Prisma, PrismaClient } from "./ingest-db.mjs";
import { loadRootEnv } from "./ingest-db.mjs";
import { parseWide } from "./tiktok_ids.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
loadRootEnv(root);

const KALODATA = "https://www.kalodata.com/openapi/v1";
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const MIGRATION = "20261109122000_kalodata_creator_products";
const PAGE_SIZE = 100;
const CREDIT_FLOOR = 1;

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
    // Product ids come back as bare integers, so quote them before parsing.
    const text = await response.text();
    let payload = {};
    try {
      payload = text ? parseWide(text) : {};
    } catch {
      payload = {};
    }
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

async function pending(prisma) {
  return prisma.$queryRaw`
    SELECT v.creator_id, v.username
    FROM tiktok_kalodata_video_pulls v
    WHERE NOT EXISTS (
      SELECT 1 FROM tiktok_kalodata_product_pulls p WHERE p.creator_id = v.creator_id
    )
    ORDER BY v.level, v.creator_id
  `;
}

/**
 * A category arrives as {category_id, category_name}, and a few rows send the
 * name on its own. Stringifying the object gives "[object Object]".
 */
function categoryName(value) {
  if (value == null) return "";
  if (typeof value === "string") return value;
  return String(value.category_name || "");
}

function productRow(creatorId, row) {
  return {
    creatorId,
    productId: String(row.product_id || ""),
    name: String(row.product_name || ""),
    revenue: num(row.revenue),
    volume: whole(row.sales_volumn),
    unitPrice: num(row.unit_price),
    commission: num(row.commission_rate),
    growth: num(row.revenue_growth_rate),
    videoRevenue: num(row.video_revenue),
    liveRevenue: num(row.live_revenue),
    showcaseRevenue: num(row.showcase_revenue),
    launch: String(row.launch_date || ""),
    sellerId: String(row.seller_id || ""),
    sellerName: String(row.seller_name || ""),
    skuCount: whole(row.sku_count),
    priCategory: categoryName(row.pri_category),
    secCategory: categoryName(row.sec_category),
    terCategory: categoryName(row.ter_category),
    rank: JSON.stringify(row),
  };
}

async function save(prisma, person, rows) {
  if (rows.length) {
    const values = Prisma.join(
      rows.map(
        (row) => Prisma.sql`(
          ${row.creatorId}, ${row.productId}, ${row.name}, ${row.revenue}, ${row.volume},
          ${row.unitPrice}, ${row.commission}, ${row.growth}, ${row.videoRevenue},
          ${row.liveRevenue}, ${row.showcaseRevenue}, ${row.launch}, ${row.sellerId},
          ${row.sellerName}, ${row.skuCount}, ${row.priCategory}, ${row.secCategory},
          ${row.terCategory}, ${row.rank}::jsonb, NOW()
        )`,
      ),
    );
    await prisma.$executeRaw`
      INSERT INTO tiktok_kalodata_creator_products (
        creator_id, product_id, product_name, revenue, sales_volume, unit_price,
        commission_rate, revenue_growth_rate, video_revenue, live_revenue,
        showcase_revenue, launch_date, seller_id, seller_name, sku_count,
        pri_category, sec_category, ter_category, rank, pulled_at
      )
      VALUES ${values}
      ON CONFLICT (creator_id, product_id) DO UPDATE SET
        product_name = EXCLUDED.product_name,
        revenue = EXCLUDED.revenue,
        sales_volume = EXCLUDED.sales_volume,
        unit_price = EXCLUDED.unit_price,
        commission_rate = EXCLUDED.commission_rate,
        revenue_growth_rate = EXCLUDED.revenue_growth_rate,
        video_revenue = EXCLUDED.video_revenue,
        live_revenue = EXCLUDED.live_revenue,
        showcase_revenue = EXCLUDED.showcase_revenue,
        launch_date = EXCLUDED.launch_date,
        seller_id = EXCLUDED.seller_id,
        seller_name = EXCLUDED.seller_name,
        sku_count = EXCLUDED.sku_count,
        pri_category = EXCLUDED.pri_category,
        sec_category = EXCLUDED.sec_category,
        ter_category = EXCLUDED.ter_category,
        rank = EXCLUDED.rank,
        pulled_at = NOW()
    `;
  }
  await prisma.$executeRaw`
    INSERT INTO tiktok_kalodata_product_pulls (creator_id, username, product_count, pulled_at)
    VALUES (${person.creator_id}, ${person.username || ""}, ${rows.length}, NOW())
    ON CONFLICT (creator_id) DO UPDATE SET
      username = EXCLUDED.username,
      product_count = EXCLUDED.product_count,
      pulled_at = NOW()
  `;
}

/**
 * Re-read the category columns out of the stored rank response. A parser fix
 * would otherwise cost a second pull of every creator, and the rank column
 * already holds the answer.
 */
async function repairFromRank(prisma) {
  const changed = await prisma.$executeRaw`
    UPDATE tiktok_kalodata_creator_products SET
      pri_category = COALESCE(rank->'pri_category'->>'category_name', pri_category),
      sec_category = COALESCE(rank->'sec_category'->>'category_name', sec_category),
      ter_category = COALESCE(rank->'ter_category'->>'category_name', ter_category)
    WHERE rank IS NOT NULL
      AND (pri_category, sec_category, ter_category) IS DISTINCT FROM (
        COALESCE(rank->'pri_category'->>'category_name', pri_category),
        COALESCE(rank->'sec_category'->>'category_name', sec_category),
        COALESCE(rank->'ter_category'->>'category_name', ter_category)
      )
  `;
  const [summary] = await prisma.$queryRaw`
    SELECT COUNT(*)::int AS rows,
           COUNT(*) FILTER (WHERE pri_category LIKE '[object%')::int AS broken,
           COUNT(*) FILTER (WHERE pri_category <> '')::int AS with_category
    FROM tiktok_kalodata_creator_products
  `;
  console.log(`repaired ${changed} ${JSON.stringify(summary)}`);
}

async function main() {
  const url = databaseUrl();
  const target = targetOf(url);
  if (!target.local) throw new Error(`Refusing a non-local database: ${target.label}`);
  console.log(`database ${target.label}`);
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    await ensureSchema(prisma);
    if (process.argv.includes("--from-rank")) {
      await repairFromRank(prisma);
      return;
    }
    const people = await pending(prisma);
    console.log(`pending ${people.length}`);
    if (!people.length) return;
    const start = await balance();
    console.log(`kalodata credits ${start}`);
    if (start != null && start < CREDIT_FLOOR) {
      throw new Error(`Kalodata balance ${start} is below ${CREDIT_FLOOR}.`);
    }
    let saved = 0;
    for (const [index, person] of people.entries()) {
      if (index > 0 && index % 50 === 0) {
        const remain = await balance();
        console.log(`progress ${index}/${people.length} credits ${remain}`);
        if (remain != null && remain < CREDIT_FLOOR) {
          throw new Error(`Kalodata balance ${remain} is below ${CREDIT_FLOOR}.`);
        }
      }
      const payload = await kalodata("/tiktok/product/rank", {
        region: "US",
        language: "en-US",
        currency: "USD",
        date_range: "last30Day",
        creator_id: person.creator_id,
        page: 1,
        page_size: PAGE_SIZE,
        sort_field: { field: "revenue", type: "DESC" },
      });
      const list = Array.isArray(payload.data) ? payload.data : payload.data?.list || [];
      const rows = list
        .map((row) => productRow(person.creator_id, row))
        .filter((row) => row.productId);
      await save(prisma, person, rows);
      saved += rows.length;
    }
    const summary = await prisma.$queryRaw`
      SELECT COUNT(*)::int AS rows,
             COUNT(DISTINCT product_id)::int AS products,
             COUNT(*) FILTER (WHERE commission_rate IS NOT NULL)::int AS with_commission,
             COUNT(*) FILTER (WHERE unit_price IS NOT NULL)::int AS with_unit_price
      FROM tiktok_kalodata_creator_products
    `;
    const after = await balance();
    console.log(
      `saved ${saved} rows ${JSON.stringify(summary[0])} credits ${start} -> ${after}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
