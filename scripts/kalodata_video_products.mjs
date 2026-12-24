#!/usr/bin/env node
/**
 * TikHub shoppable products for the 100 creators in the video-rank test.
 *
 * Kalodata's video rank has no product id. TikHub's recent posts do, on the
 * shoppable anchor, and aweme_id is the same id. This walks each creator's
 * recent posts and stores one row per video and product.
 *
 *   node scripts/kalodata_video_products.mjs
 *
 * Writes only to localhost. A creator with
 * product_pulled_at set is not requested again.
 */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Prisma, PrismaClient } from "./ingest-db.mjs";
import { loadRootEnv } from "./ingest-db.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
loadRootEnv(root);

const TIKHUB = "https://api.tikhub.io";
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const MIGRATION = "20261108183000_kalodata_video_products";
const PAGE_CAP = 12;
const BALANCE_FLOOR = 1;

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
  nextSlot = slot + 200;
  const wait = slot - now;
  if (wait > 0) await sleep(wait);
}

async function tikhubGet(url) {
  const key = process.env.TIKHUB_API_KEY;
  if (!key) throw new Error("Set TIKHUB_API_KEY.");
  let last = {};
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await pace();
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${key}`, "User-Agent": USER_AGENT, Accept: "application/json" },
    });
    const payload = await response.json().catch(() => ({}));
    const message = String(payload.message || payload.detail || "");
    if (response.status === 402 || /insufficient|balance|credit/i.test(message)) {
      throw new Error(message || "TikHub balance is spent");
    }
    if (response.status === 429 || response.status >= 500) {
      await sleep(800 * (attempt + 1));
      last = payload;
      continue;
    }
    return payload;
  }
  throw new Error(String(last.message || last.detail || "TikHub request failed"));
}

async function balance() {
  const payload = await tikhubGet(`${TIKHUB}/api/v1/tikhub/user/get_user_info`);
  const user = payload.user_data || {};
  if (user.balance == null && user.free_credit == null) return null;
  return Number(user.balance || 0) + Number(user.free_credit || 0);
}

function jsonField(value) {
  if (typeof value === "string" && (value.startsWith("[") || value.startsWith("{"))) {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  }
  return value && typeof value === "object" ? value : null;
}

function productsOf(video) {
  const found = [];
  for (const anchor of video.anchors || []) {
    if (anchor.type !== 35 && anchor.component_key !== "anchor_complex_shop") continue;
    let items = jsonField(anchor.extra) || [];
    if (!Array.isArray(items)) items = [items];
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const inner = jsonField(item.extra) || {};
      const categories = Array.isArray(inner.categories) ? inner.categories : [];
      const names = [];
      const ids = [];
      for (const category of categories) {
        if (!category || typeof category !== "object") continue;
        if (category.category_name) names.push(String(category.category_name));
        if (category.category_id) ids.push(String(category.category_id));
      }
      const price = Number(inner.price);
      const productId = String(inner.product_id || item.id || "");
      if (!productId) continue;
      found.push({
        productId,
        title: String(inner.title || item.keyword || ""),
        sellerId: String(inner.seller_id || ""),
        categoryNames: names.join(" > "),
        categoryIds: ids.join(" > "),
        price: Number.isFinite(price) && price > 0 ? price : null,
        currency: String(inner.currency || ""),
      });
    }
  }
  return found;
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

async function loadPeople(prisma) {
  const people = await prisma.$queryRaw`
    SELECT creator_id, username, level
    FROM tiktok_kalodata_video_pulls
    WHERE product_pulled_at IS NULL
    ORDER BY level, username
  `;
  const videos = await prisma.$queryRaw`
    SELECT creator_id, video_id, publish_date
    FROM tiktok_kalodata_videos
  `;
  const wanted = new Map();
  const oldest = new Map();
  for (const video of videos) {
    const ids = wanted.get(video.creator_id) || new Set();
    ids.add(video.video_id);
    wanted.set(video.creator_id, ids);
    const parsed = Date.parse(String(video.publish_date || "").replace(/\//g, "-"));
    if (Number.isFinite(parsed)) {
      const prior = oldest.get(video.creator_id);
      if (prior == null || parsed < prior) oldest.set(video.creator_id, parsed);
    }
  }
  return { people, wanted, oldest };
}

async function saveProducts(prisma, creatorId, videoId, products) {
  if (!products.length) return;
  const values = Prisma.join(
    products.map(
      (product) => Prisma.sql`(
        ${creatorId}, ${videoId}, ${product.productId}, ${product.title}, ${product.sellerId},
        ${product.categoryNames}, ${product.categoryIds}, ${product.price}, ${product.currency}, NOW()
      )`,
    ),
  );
  await prisma.$executeRaw`
    INSERT INTO tiktok_kalodata_video_products (
      creator_id, video_id, product_id, title, seller_id, category_names, category_ids,
      price, currency, pulled_at
    )
    VALUES ${values}
    ON CONFLICT (creator_id, video_id, product_id) DO UPDATE SET
      title = EXCLUDED.title,
      seller_id = EXCLUDED.seller_id,
      category_names = EXCLUDED.category_names,
      category_ids = EXCLUDED.category_ids,
      price = EXCLUDED.price,
      currency = EXCLUDED.currency,
      pulled_at = NOW()
  `;
}

async function markPulled(prisma, creatorId, pages) {
  await prisma.$executeRaw`
    UPDATE tiktok_kalodata_video_pulls
    SET product_pages = ${pages}, product_pulled_at = NOW()
    WHERE creator_id = ${creatorId}
  `;
}

async function pullCreator(prisma, person, wanted, oldest) {
  const ids = wanted.get(person.creator_id) || new Set();
  const floor = oldest.get(person.creator_id);
  let cursor = 0;
  let pages = 0;
  let foundVideos = 0;
  let foundProducts = 0;
  while (pages < PAGE_CAP) {
    const payload = await tikhubGet(
      `${TIKHUB}/api/v1/tiktok/app/v3/fetch_user_post_videos?${new URLSearchParams({
        unique_id: person.username,
        count: "20",
        max_cursor: String(cursor),
        sort_type: "0",
      })}`,
    );
    const data = payload.data && typeof payload.data === "object" ? payload.data : {};
    const batch = Array.isArray(data.aweme_list) ? data.aweme_list : [];
    pages += 1;
    if (!batch.length) {
      const code = payload.code;
      if (code != null && Number(code) !== 200) {
        throw new Error(String(payload.message || payload.detail || `TikHub code ${code}`));
      }
      break;
    }
    let oldestOnPage = null;
    for (const video of batch) {
      const created = Number(video.create_time || 0) * 1000;
      if (created && (oldestOnPage == null || created < oldestOnPage)) oldestOnPage = created;
      const videoId = String(video.aweme_id || "");
      if (!videoId) continue;
      ids.delete(videoId);
      const products = productsOf(video);
      if (!products.length) continue;
      await saveProducts(prisma, person.creator_id, videoId, products);
      foundVideos += 1;
      foundProducts += products.length;
      ids.delete(videoId);
    }
    const passed = floor != null && oldestOnPage != null && oldestOnPage < floor - 2 * 24 * 60 * 60 * 1000;
    if (ids.size === 0 || passed || !data.has_more) break;
    cursor = Number(data.max_cursor || 0);
    if (!cursor) break;
  }
  await markPulled(prisma, person.creator_id, pages);
  return { pages, foundVideos, foundProducts, unmatched: ids.size };
}

async function main() {
  const url = databaseUrl();
  const target = targetOf(url);
  if (!target.local) throw new Error(`Refusing a non-local database: ${target.label}`);
  console.log(`database ${target.label}`);
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    await ensureSchema(prisma);
    const { people, wanted, oldest } = await loadPeople(prisma);
    console.log(`pending ${people.length}`);
    const start = await balance();
    console.log(`tikhub $${start}`);
    if (start != null && start < BALANCE_FLOOR) {
      throw new Error(`TikHub balance $${start} is below $${BALANCE_FLOOR}.`);
    }
    for (const person of people) {
      try {
        const result = await pullCreator(prisma, person, wanted, oldest);
        console.log(
          `L${person.level} @${person.username} pages ${result.pages} product-videos ${result.foundVideos} products ${result.foundProducts} kalodata-left ${result.unmatched}`,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (/balance|credit|insufficient/i.test(message)) throw error;
        console.log(`fail @${person.username} ${message}`);
      }
    }
    const summary = await prisma.$queryRaw`
      SELECT COUNT(*)::int AS products,
             COUNT(DISTINCT video_id)::int AS videos,
             COUNT(DISTINCT creator_id)::int AS creators
      FROM tiktok_kalodata_video_products
    `;
    const matched = await prisma.$queryRaw`
      SELECT COUNT(DISTINCT k.video_id)::int AS kalodata_videos,
             COUNT(DISTINCT k.creator_id)::int AS creators
      FROM tiktok_kalodata_videos k
      JOIN tiktok_kalodata_video_products p
        ON p.creator_id = k.creator_id AND p.video_id = k.video_id
    `;
    console.log(`saved ${JSON.stringify(summary[0])} matched ${JSON.stringify(matched[0])} tikhub $${await balance()}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
