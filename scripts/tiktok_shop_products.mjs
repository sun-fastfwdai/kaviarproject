#!/usr/bin/env node
/**
 * TikHub fetch_product_detail_v3 for every product on a scored video.
 *
 * Reads product ids from tiktok_kalodata_video_ones, which only holds ids a
 * current parser wrote — a rounded id from the old parser returns nothing, so
 * run kalodata_video_ones.mjs first.
 *
 * This is where price lives. Kalodata never returns it and the TikHub video
 * anchor reports 0, so every price-shaped feature has to come from here.
 *
 *   node scripts/tiktok_shop_products.mjs
 *
 * Writes only to localhost. Products already
 * stored are skipped.
 */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Prisma, PrismaClient } from "./ingest-db.mjs";
import { loadRootEnv } from "./ingest-db.mjs";
import { findObject, parseWide } from "./tiktok_ids.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
loadRootEnv(root);

const TIKHUB = "https://api.tikhub.io";
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const MIGRATION = "20261109121000_tiktok_shop_products";
const REGION = "US";
const WORKERS = 6;
const PER_SECOND = 4;
const BALANCE_FLOOR = 1;
const PARSE_VERSION = 2;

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

let nextSlot = 0;
async function pace() {
  const now = Date.now();
  const slot = Math.max(now, nextSlot);
  nextSlot = slot + Math.ceil(1000 / PER_SECOND);
  const wait = slot - now;
  if (wait > 0) await sleep(wait);
}

async function tikhubGet(url) {
  const key = process.env.TIKHUB_API_KEY;
  if (!key) throw new Error("Set TIKHUB_API_KEY.");
  let last = "";
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await pace();
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${key}`, "User-Agent": USER_AGENT, Accept: "application/json" },
    });
    const text = await response.text();
    let payload = {};
    try {
      payload = text ? parseWide(text) : {};
    } catch {
      payload = {};
    }
    const message = String(payload.message || payload.detail || "");
    if (response.status === 402 || /insufficient|balance|credit/i.test(message)) {
      throw new Error(message || "TikHub balance is spent");
    }
    if (response.status === 429 || response.status >= 500) {
      last = message;
      await sleep(1000 * (attempt + 1));
      continue;
    }
    return payload;
  }
  throw new Error(last || "TikHub request failed");
}

async function balance() {
  const payload = await tikhubGet(`${TIKHUB}/api/v1/tikhub/user/get_user_info`);
  const user = payload.user_data || {};
  if (user.balance == null && user.free_credit == null) return null;
  return Number(user.balance || 0) + Number(user.free_credit || 0);
}

/**
 * "$23.36", "23.36" and the multi-sku form "$139.99 - 141.99" all arrive, and a
 * price the shop hides reads "$1**". Take the first number and drop the masked
 * ones, which would otherwise land as $1.
 */
function money(value) {
  if (value == null || value === "") return null;
  const text = String(value).replace(/,/g, "");
  if (text.includes("*")) return null;
  const match = text.match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const parsed = Number(match[0]);
  return Number.isFinite(parsed) ? parsed : null;
}

function whole(value) {
  const parsed = money(value);
  return parsed == null ? null : Math.round(parsed);
}

/** "-64%" means the buyer pays 36% of list. Store the cut as 0.64. */
function rate(value) {
  const parsed = money(value);
  if (parsed == null) return null;
  return Math.abs(parsed) > 1 ? Math.abs(parsed) / 100 : Math.abs(parsed);
}

function rowFor(productId, payload) {
  // The page ships as a component list. product_info, shop_info and the
  // category path each sit in a different component, so find them by shape.
  const container = payload?.data?.product_data ?? payload?.data ?? {};
  const info = findObject(container, ["title", "price", "skus"]) || {};
  const shop = findObject(container, ["shop_name", "shop_rating"]) || {};
  const review = info.review || findObject(container, ["product_rating", "review_count"]) || {};
  const categories =
    findObject(container, ["categories"])?.categories?.filter?.((item) => item?.category_name) || [];
  const skus = Array.isArray(info.skus) ? info.skus : [];
  const skuPrices = skus
    .map((sku) => money(sku?.price?.sale_price_decimal ?? sku?.price?.sale_price_format))
    .filter((value) => value != null);
  const price = info.price || {};
  const found = Boolean(info.title || info.product_id);
  return {
    productId,
    region: REGION,
    found,
    title: String(info.title || ""),
    sellerId: String(info.seller_id || shop.seller_id || ""),
    shopName: String(shop.shop_name || ""),
    price: money(price.min_sku_price ?? price.real_price),
    originalPrice: money(price.min_sku_original_price ?? price.original_price),
    discountRate: rate(price.discount),
    currency: String(price.currency || ""),
    soldCount: whole(info.sold_count),
    reviewCount: whole(review.review_count),
    productRating: money(review.product_rating),
    shopRating: money(shop.shop_rating),
    shopSoldCount: whole(shop.global_sold_count ?? shop.sold_count),
    shopProductCount: whole(shop.on_sell_product_count),
    shopFollowers: whole(shop.followers_count),
    stock: skus.reduce((total, sku) => total + (whole(sku?.stock) || 0), 0) || null,
    skuCount: skus.length || null,
    minSkuPrice: skuPrices.length ? Math.min(...skuPrices) : null,
    maxSkuPrice: skuPrices.length ? Math.max(...skuPrices) : null,
    categoryNames: categories.map((item) => item.category_name).join(" > "),
    categoryIds: categories.map((item) => item.category_id).join(" > "),
    detail: JSON.stringify({ price, review, shop, sold_count: info.sold_count ?? null }),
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

async function pending(prisma) {
  return prisma.$queryRaw`
    SELECT DISTINCT o.product_id
    FROM tiktok_kalodata_video_ones o
    WHERE o.product_id <> ''
      AND o.parse_version >= ${PARSE_VERSION}
      AND NOT EXISTS (
        SELECT 1 FROM tiktok_shop_products p WHERE p.product_id = o.product_id
      )
    ORDER BY o.product_id
  `;
}

async function save(prisma, row) {
  await prisma.$executeRaw`
    INSERT INTO tiktok_shop_products (
      product_id, region, found, title, seller_id, shop_name, price, original_price,
      discount_rate, currency, sold_count, review_count, product_rating, shop_rating,
      shop_sold_count, shop_product_count, shop_followers, stock, sku_count,
      min_sku_price, max_sku_price, category_names, category_ids, detail, pulled_at
    )
    VALUES (
      ${row.productId}, ${row.region}, ${row.found}, ${row.title}, ${row.sellerId},
      ${row.shopName}, ${row.price}, ${row.originalPrice}, ${row.discountRate}, ${row.currency},
      ${row.soldCount}, ${row.reviewCount}, ${row.productRating}, ${row.shopRating},
      ${row.shopSoldCount}, ${row.shopProductCount}, ${row.shopFollowers}, ${row.stock},
      ${row.skuCount}, ${row.minSkuPrice}, ${row.maxSkuPrice}, ${row.categoryNames},
      ${row.categoryIds}, ${row.detail}::jsonb, NOW()
    )
    ON CONFLICT (product_id) DO UPDATE SET
      region = EXCLUDED.region,
      found = EXCLUDED.found,
      title = EXCLUDED.title,
      seller_id = EXCLUDED.seller_id,
      shop_name = EXCLUDED.shop_name,
      price = EXCLUDED.price,
      original_price = EXCLUDED.original_price,
      discount_rate = EXCLUDED.discount_rate,
      currency = EXCLUDED.currency,
      sold_count = EXCLUDED.sold_count,
      review_count = EXCLUDED.review_count,
      product_rating = EXCLUDED.product_rating,
      shop_rating = EXCLUDED.shop_rating,
      shop_sold_count = EXCLUDED.shop_sold_count,
      shop_product_count = EXCLUDED.shop_product_count,
      shop_followers = EXCLUDED.shop_followers,
      stock = EXCLUDED.stock,
      sku_count = EXCLUDED.sku_count,
      min_sku_price = EXCLUDED.min_sku_price,
      max_sku_price = EXCLUDED.max_sku_price,
      category_names = EXCLUDED.category_names,
      category_ids = EXCLUDED.category_ids,
      detail = EXCLUDED.detail,
      pulled_at = NOW()
  `;
}

async function pool(rows, run) {
  let cursor = 0;
  let finished = 0;
  let stopped = "";
  async function worker() {
    while (!stopped) {
      const index = cursor;
      cursor += 1;
      if (index >= rows.length) return;
      try {
        await run(rows[index], index);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (/balance|credit|insufficient/i.test(message)) {
          stopped = message;
          return;
        }
        console.log(`fail ${rows[index].product_id} ${message}`);
      }
      finished += 1;
      if (finished % 200 === 0) console.log(`progress ${finished}/${rows.length}`);
    }
  }
  await Promise.all(Array.from({ length: WORKERS }, () => worker()));
  if (stopped) throw new Error(stopped);
}

/**
 * Re-read the price columns out of the stored response. A parser fix would
 * otherwise cost another pull, and the detail column already holds the answer.
 */
async function repairFromDetail(prisma) {
  const rows = await prisma.$queryRaw`
    SELECT product_id, detail->'price' AS price FROM tiktok_shop_products
    WHERE found AND detail IS NOT NULL
  `;
  let changed = 0;
  for (const row of rows) {
    const price = row.price || {};
    const next = {
      price: money(price.min_sku_price ?? price.real_price),
      originalPrice: money(price.min_sku_original_price ?? price.original_price),
      discountRate: rate(price.discount),
    };
    const updated = await prisma.$executeRaw`
      UPDATE tiktok_shop_products
      SET price = ${next.price}, original_price = ${next.originalPrice},
          discount_rate = ${next.discountRate}
      WHERE product_id = ${row.product_id}
        AND (price IS DISTINCT FROM ${next.price}
          OR original_price IS DISTINCT FROM ${next.originalPrice}
          OR discount_rate IS DISTINCT FROM ${next.discountRate})
    `;
    changed += updated;
  }
  return { rows: rows.length, changed };
}

async function main() {
  const url = databaseUrl();
  const target = targetOf(url);
  if (!target.local) throw new Error(`Refusing a non-local database: ${target.label}`);
  console.log(`database ${target.label}`);
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    await ensureSchema(prisma);
    if (process.argv.includes("--from-detail")) {
      console.log(`repair ${JSON.stringify(await repairFromDetail(prisma))}`);
      return;
    }
    const products = await pending(prisma);
    console.log(`pending ${products.length}`);
    if (!products.length) return;
    const start = await balance();
    console.log(`tikhub $${start}`);
    if (start != null && start < BALANCE_FLOOR) {
      throw new Error(`TikHub balance $${start} is below $${BALANCE_FLOOR}.`);
    }
    let withPrice = 0;
    await pool(products, async (product, index) => {
      if (index > 0 && index % 500 === 0) {
        const remain = await balance();
        if (remain != null && remain < BALANCE_FLOOR) {
          throw new Error(`TikHub balance $${remain} is below $${BALANCE_FLOOR}.`);
        }
      }
      const payload = await tikhubGet(
        `${TIKHUB}/api/v1/tiktok/shop/web/fetch_product_detail_v3?product_id=${encodeURIComponent(product.product_id)}&region=${REGION}`,
      );
      const row = rowFor(product.product_id, payload);
      if (row.price != null) withPrice += 1;
      await save(prisma, row);
    });
    const summary = await prisma.$queryRaw`
      SELECT COUNT(*)::int AS products,
             COUNT(*) FILTER (WHERE found)::int AS found,
             COUNT(*) FILTER (WHERE price IS NOT NULL)::int AS with_price,
             COUNT(*) FILTER (WHERE product_rating IS NOT NULL)::int AS with_rating,
             ROUND(AVG(price), 2) AS avg_price
      FROM tiktok_shop_products
    `;
    let after = null;
    try {
      after = await balance();
    } catch (error) {
      console.log(`balance check failed: ${error instanceof Error ? error.message : error}`);
    }
    console.log(
      `saved ${JSON.stringify(summary[0])} this-run-with-price ${withPrice} tikhub $${start} -> $${after}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
