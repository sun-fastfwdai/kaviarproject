#!/usr/bin/env node
/**
 * TikHub fetch_one_video for videos in tiktok_kalodata_video_enrich.
 *
 * That queue is the 100-creator rank set with 30-day revenue of at least $100.
 * aweme_id is the Kalodata video_id. A video with no shoppable product still
 * gets one row so the lookup is finished.
 *
 *   node scripts/kalodata_video_ones.mjs
 *
 * Writes only to localhost. Videos already
 * in tiktok_kalodata_video_ones are skipped.
 */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Prisma, PrismaClient } from "./ingest-db.mjs";
import { loadRootEnv } from "./ingest-db.mjs";
import { parseWide, wideField } from "./tiktok_ids.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
loadRootEnv(root);

const TIKHUB = "https://api.tikhub.io";
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const MIGRATIONS = ["20261108213000_kalodata_video_ones", "20261109120000_video_ones_parse_version"];
// 1 parsed the product id as a JS number and rounded every 19-digit id.
// 2 keeps ids as strings all the way down. Rows below this are re-pulled.
const PARSE_VERSION = 2;
const WORKERS = 8;
const PER_SECOND = 5;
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
      await sleep(800 * (attempt + 1));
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

function whole(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed) : null;
}

function money(value) {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function productsOf(aweme) {
  const found = [];
  const seen = new Set();
  for (const anchor of aweme.anchors || []) {
    if (anchor.type !== 35 && anchor.component_key !== "anchor_complex_shop") continue;
    let items = wideField(anchor.extra) || [];
    if (!Array.isArray(items)) items = [items];
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const inner = wideField(item.extra) || {};
      const productId = String(inner.product_id || item.id || "");
      if (!productId || seen.has(productId)) continue;
      seen.add(productId);
      const categories = Array.isArray(inner.categories) ? inner.categories : [];
      found.push({
        productId,
        title: String(inner.title || item.keyword || ""),
        sellerId: String(inner.seller_id || ""),
        categoryNames: categories.map((category) => category?.category_name).filter(Boolean).join(" > "),
        categoryIds: categories.map((category) => category?.category_id).filter(Boolean).join(" > "),
        price: money(inner.price),
        marketPrice: money(inner.market_price),
        currency: String(inner.currency || ""),
        reviewNum: whole(inner.review_num),
        productStatus: whole(inner.product_status),
      });
    }
  }
  return found;
}

function rowsFor(video, payload) {
  const aweme = payload?.data?.aweme_detail;
  const posted = aweme?.create_time ? new Date(Number(aweme.create_time) * 1000) : null;
  const stats = aweme?.statistics || {};
  const base = {
    videoId: video.video_id,
    creatorId: video.creator_id,
    found: Boolean(aweme),
    caption: String(aweme?.desc || "").replace(/[\n\r\u2028\u2029]/g, " ").trim(),
    postedAt: posted && !Number.isNaN(posted.getTime()) ? posted : null,
    durationMs: whole(aweme?.video?.duration),
    playCount: whole(stats.play_count),
    diggCount: whole(stats.digg_count),
    commentCount: whole(stats.comment_count),
    shareCount: whole(stats.share_count),
    collectCount: whole(stats.collect_count),
  };
  const products = aweme ? productsOf(aweme) : [];
  if (!products.length) {
    return [{ ...base, productId: "", title: "", sellerId: "", categoryNames: "", categoryIds: "", price: null, marketPrice: null, currency: "", reviewNum: null, productStatus: null }];
  }
  return products.map((product) => ({
    ...base,
    productId: product.productId,
    title: product.title,
    sellerId: product.sellerId,
    categoryNames: product.categoryNames,
    categoryIds: product.categoryIds,
    price: product.price,
    marketPrice: product.marketPrice,
    currency: product.currency,
    reviewNum: product.reviewNum,
    productStatus: product.productStatus,
  }));
}

async function ensureSchema(prisma) {
  for (const migration of MIGRATIONS) {
    const existing = await prisma.$queryRaw`
      SELECT migration_name FROM _prisma_migrations WHERE migration_name = ${migration} LIMIT 1
    `;
    if (existing.length) continue;
    const sql = readFileSync(
      resolve(root, "packages/shared/prisma/migrations", migration, "migration.sql"),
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
        (${randomUUID()}, ${checksum}, NOW(), ${migration}, NULL, NULL, NOW(), 1)
    `;
  }
}

/** Videos with no row, plus videos whose rows came from an older parser. */
async function pending(prisma) {
  return prisma.$queryRaw`
    SELECT e.video_id, e.creator_id
    FROM tiktok_kalodata_video_enrich e
    WHERE e.revenue >= 100
      AND NOT EXISTS (
        SELECT 1 FROM tiktok_kalodata_video_ones o
        WHERE o.video_id = e.video_id AND o.parse_version >= ${PARSE_VERSION}
      )
    ORDER BY e.revenue DESC, e.video_id
  `;
}

async function saveRows(prisma, rows) {
  // A re-pull can produce a different product_id than the rounded one stored
  // under version 1, so clear the video first instead of leaving both.
  await prisma.$executeRaw`
    DELETE FROM tiktok_kalodata_video_ones WHERE video_id = ${rows[0].videoId}
  `;
  const values = Prisma.join(
    rows.map(
      (row) => Prisma.sql`(
        ${row.videoId}, ${row.creatorId}, ${row.productId}, ${row.found}, ${row.caption},
        ${row.postedAt}, ${row.durationMs}, ${row.playCount}, ${row.diggCount}, ${row.commentCount},
        ${row.shareCount}, ${row.collectCount}, ${row.title}, ${row.sellerId}, ${row.categoryNames},
        ${row.categoryIds}, ${row.price}, ${row.marketPrice}, ${row.currency}, ${row.reviewNum},
        ${row.productStatus}, ${PARSE_VERSION}, NOW()
      )`,
    ),
  );
  await prisma.$executeRaw`
    INSERT INTO tiktok_kalodata_video_ones (
      video_id, creator_id, product_id, found, caption, posted_at, duration_ms,
      play_count, digg_count, comment_count, share_count, collect_count,
      product_title, seller_id, category_names, category_ids, price, market_price,
      currency, review_num, product_status, parse_version, pulled_at
    )
    VALUES ${values}
    ON CONFLICT (video_id, product_id) DO UPDATE SET
      found = EXCLUDED.found,
      caption = EXCLUDED.caption,
      posted_at = EXCLUDED.posted_at,
      duration_ms = EXCLUDED.duration_ms,
      play_count = EXCLUDED.play_count,
      digg_count = EXCLUDED.digg_count,
      comment_count = EXCLUDED.comment_count,
      share_count = EXCLUDED.share_count,
      collect_count = EXCLUDED.collect_count,
      product_title = EXCLUDED.product_title,
      seller_id = EXCLUDED.seller_id,
      category_names = EXCLUDED.category_names,
      category_ids = EXCLUDED.category_ids,
      price = EXCLUDED.price,
      market_price = EXCLUDED.market_price,
      currency = EXCLUDED.currency,
      review_num = EXCLUDED.review_num,
      product_status = EXCLUDED.product_status,
      parse_version = EXCLUDED.parse_version,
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
        console.log(`fail ${rows[index].video_id} ${message}`);
      }
      finished += 1;
      if (finished % 200 === 0) console.log(`progress ${finished}/${rows.length}`);
    }
  }
  await Promise.all(Array.from({ length: WORKERS }, () => worker()));
  if (stopped) throw new Error(stopped);
}

async function main() {
  const url = databaseUrl();
  const target = targetOf(url);
  if (!target.local) throw new Error(`Refusing a non-local database: ${target.label}`);
  console.log(`database ${target.label}`);
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    await ensureSchema(prisma);
    const videos = await pending(prisma);
    console.log(`pending ${videos.length}`);
    if (!videos.length) return;
    const start = await balance();
    console.log(`tikhub $${start}`);
    if (start != null && start < BALANCE_FLOOR) {
      throw new Error(`TikHub balance $${start} is below $${BALANCE_FLOOR}.`);
    }
    let withProduct = 0;
    await pool(videos, async (video, index) => {
      if (index > 0 && index % 500 === 0) {
        const remain = await balance();
        if (remain != null && remain < BALANCE_FLOOR) {
          throw new Error(`TikHub balance $${remain} is below $${BALANCE_FLOOR}.`);
        }
      }
      const payload = await tikhubGet(
        `${TIKHUB}/api/v1/tiktok/app/v3/fetch_one_video?aweme_id=${encodeURIComponent(video.video_id)}`,
      );
      const rows = rowsFor(video, payload);
      if (rows.some((row) => row.productId)) withProduct += 1;
      await saveRows(prisma, rows);
    });
    const summary = await prisma.$queryRaw`
      SELECT COUNT(DISTINCT video_id)::int AS videos,
             COUNT(*) FILTER (WHERE found)::int AS found_rows,
             COUNT(*) FILTER (WHERE NOT found)::int AS missing_rows,
             COUNT(*) FILTER (WHERE product_id <> '')::int AS product_rows,
             COUNT(DISTINCT video_id) FILTER (WHERE product_id <> '')::int AS videos_with_product,
             COUNT(*) FILTER (WHERE parse_version < ${PARSE_VERSION})::int AS stale_rows
      FROM tiktok_kalodata_video_ones
    `;
    const left = await pending(prisma);
    let after = null;
    try {
      after = await balance();
    } catch (error) {
      console.log(`balance check failed: ${error instanceof Error ? error.message : error}`);
    }
    console.log(`saved ${JSON.stringify(summary[0])} this-run-with-product ${withProduct} pending ${left.length} tikhub $${start} -> $${after}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
