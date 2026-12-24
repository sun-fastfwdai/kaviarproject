#!/usr/bin/env node
/**
 * Pull the US Beauty & Personal Care creator rank into Postgres.
 *
 * Kalodata last-30-day, region US, category 601450. One page is 100 people
 * and 0.1 credit. The list measured on 2026-11-15 was 2,020 pages.
 * Progress is tiktok_kalodata_list_pages key last30Day@US@601450, so a
 * stopped run continues at the next page.
 *
 *   node scripts/kalodata_us_beauty.mjs --yes
 *
 * Writes only to a localhost database. 
 */
import { writeSync } from "node:fs";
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
const PAGE_SIZE = 100;
const CATEGORY_ID = "601450";
const CATEGORY_NAME = "Beauty & Personal Care";
const WINDOW = "last30Day";
const PROGRESS_KEY = `${WINDOW}@US@${CATEGORY_ID}`;
const CREDIT_FLOOR = 1;
const PAGE_CAP = 2100;

function databaseUrl() {
  if (!process.env.CRAWL_DATABASE_URL) throw new Error("CRAWL_DATABASE_URL is unset.");
  return process.env.CRAWL_DATABASE_URL;
}

function targetOf(url) {
  const parsed = new URL(url);
  const database = parsed.pathname.replace(/^\//, "") || "(server default)";
  return {
    host: parsed.host,
    database,
    local: parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1",
    label: `${parsed.host}/${database}`,
  };
}

function num(value) {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function tierOf(gmv) {
  if (gmv == null || Number.isNaN(gmv)) return 0;
  const cuts = [1000, 5000, 25000, 60000, 150000, 400000, 1500000];
  for (let tier = 0; tier < cuts.length; tier += 1) {
    if (gmv < cuts[tier]) return tier;
  }
  return 7;
}

function log(line) {
  writeSync(1, `${line}\n`);
}

function sleep(ms) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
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
    if (Array.isArray(payload.data)) return payload;
    last = payload;
    if (/not found/i.test(message)) return last;
    await sleep(1200 * (attempt + 1));
  }
  return last;
}

async function balance() {
  const key = process.env.KALODATA_API_KEY;
  if (!key) throw new Error("Set KALODATA_API_KEY.");
  const response = await fetch(KALODATA + "/credit/balance", {
    headers: { "secret-key": key, "User-Agent": USER_AGENT, Accept: "application/json" },
  });
  const payload = await response.json().catch(() => ({}));
  const data = payload.data;
  return data && data.totalRemain != null ? Number(data.totalRemain) : null;
}

function pairsOf(row) {
  const names = Array.isArray(row.category_list) ? row.category_list : [];
  const ids = Array.isArray(row.category_id_list) ? row.category_id_list : [];
  const count = Math.min(names.length, ids.length);
  const pairs = [];
  const seen = new Set();
  for (let index = 0; index < count; index += 1) {
    const categoryId = String(ids[index] || "").trim();
    const categoryName = String(names[index] || "").trim();
    if (!categoryId || !categoryName || seen.has(categoryId)) continue;
    seen.add(categoryId);
    pairs.push({ categoryId, categoryName });
  }
  if (!seen.has(CATEGORY_ID)) pairs.push({ categoryId: CATEGORY_ID, categoryName: CATEGORY_NAME });
  return pairs;
}

function record(row) {
  const revenue = num(row.revenue);
  return {
    creatorId: String(row.creator_id || ""),
    username: String(row.creator_handle || "").replace(/^@+/, ""),
    nickname: row.creator_nickname || "",
    followers: num(row.creator_followers) == null ? null : Math.round(num(row.creator_followers)),
    revenue,
    growth: num(row.revenue_growth_rate),
    views: num(row.content_views) == null ? null : Math.round(num(row.content_views)),
    sales: num(row.sales_volumn) == null ? null : Math.round(num(row.sales_volumn)),
    videoRevenue: num(row.video_revenue),
    liveRevenue: num(row.live_revenue),
    level: tierOf(revenue),
    pairs: pairsOf(row),
    rank: JSON.stringify({ ...row, region: "US" }),
  };
}

async function markPage(prisma, page, done) {
  await prisma.$executeRaw`
    INSERT INTO tiktok_kalodata_list_pages (date_range, last_page, done, updated_at)
    VALUES (${PROGRESS_KEY}, ${page}, ${done}, NOW())
    ON CONFLICT (date_range) DO UPDATE SET
      last_page = GREATEST(tiktok_kalodata_list_pages.last_page, EXCLUDED.last_page),
      done = tiktok_kalodata_list_pages.done OR EXCLUDED.done,
      updated_at = NOW()
  `;
}

async function upsertPage(prisma, rows) {
  const values = Prisma.join(
    rows.map(
      (row) => Prisma.sql`(
        ${row.creatorId}, ${row.username}, ${row.nickname}, ${row.followers},
        ${row.revenue}, ${row.growth}, ${row.views}, ${row.sales},
        ${row.videoRevenue}, ${row.liveRevenue}, ${row.level},
        ${WINDOW}, ${WINDOW}, ${WINDOW},
        ${"US"}, ${row.rank}::jsonb, NOW(), NOW()
      )`,
    ),
  );
  await prisma.$executeRaw`
    INSERT INTO tiktok_kalodata_creators (
      creator_id, username, nickname, followers, revenue, revenue_growth_rate,
      content_views, sales_volume, video_revenue, live_revenue, level,
      source_range, first_range, last_range, region, rank, pulled_at, updated_at
    )
    VALUES ${values}
    ON CONFLICT (creator_id) DO UPDATE SET
      username = EXCLUDED.username,
      nickname = CASE
        WHEN EXCLUDED.revenue > COALESCE(tiktok_kalodata_creators.revenue, -1) THEN EXCLUDED.nickname
        ELSE tiktok_kalodata_creators.nickname END,
      followers = CASE
        WHEN EXCLUDED.revenue > COALESCE(tiktok_kalodata_creators.revenue, -1) THEN EXCLUDED.followers
        ELSE tiktok_kalodata_creators.followers END,
      revenue = CASE
        WHEN EXCLUDED.revenue > COALESCE(tiktok_kalodata_creators.revenue, -1) THEN EXCLUDED.revenue
        ELSE tiktok_kalodata_creators.revenue END,
      revenue_growth_rate = CASE
        WHEN EXCLUDED.revenue > COALESCE(tiktok_kalodata_creators.revenue, -1) THEN EXCLUDED.revenue_growth_rate
        ELSE tiktok_kalodata_creators.revenue_growth_rate END,
      content_views = CASE
        WHEN EXCLUDED.revenue > COALESCE(tiktok_kalodata_creators.revenue, -1) THEN EXCLUDED.content_views
        ELSE tiktok_kalodata_creators.content_views END,
      sales_volume = CASE
        WHEN EXCLUDED.revenue > COALESCE(tiktok_kalodata_creators.revenue, -1) THEN EXCLUDED.sales_volume
        ELSE tiktok_kalodata_creators.sales_volume END,
      video_revenue = CASE
        WHEN EXCLUDED.revenue > COALESCE(tiktok_kalodata_creators.revenue, -1) THEN EXCLUDED.video_revenue
        ELSE tiktok_kalodata_creators.video_revenue END,
      live_revenue = CASE
        WHEN EXCLUDED.revenue > COALESCE(tiktok_kalodata_creators.revenue, -1) THEN EXCLUDED.live_revenue
        ELSE tiktok_kalodata_creators.live_revenue END,
      level = CASE
        WHEN EXCLUDED.revenue > COALESCE(tiktok_kalodata_creators.revenue, -1) THEN EXCLUDED.level
        ELSE tiktok_kalodata_creators.level END,
      source_range = CASE
        WHEN EXCLUDED.revenue > COALESCE(tiktok_kalodata_creators.revenue, -1) THEN EXCLUDED.source_range
        ELSE tiktok_kalodata_creators.source_range END,
      last_range = EXCLUDED.last_range,
      region = EXCLUDED.region,
      rank = EXCLUDED.rank,
      updated_at = NOW()
  `;
  const pairs = rows.flatMap((row) => row.pairs.map((pair) => ({ creatorId: row.creatorId, ...pair })));
  for (let start = 0; start < pairs.length; start += 400) {
    const slice = pairs.slice(start, start + 400);
    const pairValues = Prisma.join(
      slice.map((row) => Prisma.sql`(${row.creatorId}, ${row.categoryId}, ${row.categoryName})`),
    );
    await prisma.$executeRaw`
      INSERT INTO tiktok_kalodata_creator_categories (creator_id, category_id, category_name)
      VALUES ${pairValues}
      ON CONFLICT (creator_id, category_id) DO UPDATE SET category_name = EXCLUDED.category_name
    `;
  }
}

async function main() {
  if (!process.argv.includes("--yes")) {
    log("US Beauty rank, last 30 days, about 2,020 pages, 202 credits, $20.20.");
    log("Pass --yes to write it to the local database. A stopped run resumes.");
    return;
  }
  const url = databaseUrl();
  const target = targetOf(url);
  if (!target.local) throw new Error(`Refusing a non-local database (${target.label}).`);
  log(`Target — ${target.label}`);
  const credits = await balance();
  log(`kalodata credits ${credits}`);
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    const state = await prisma.$queryRaw`
      SELECT last_page, done FROM tiktok_kalodata_list_pages WHERE date_range = ${PROGRESS_KEY}
    `;
    if (state[0]?.done) {
      log(`already finished at page ${state[0].last_page}`);
      return;
    }
    let page = Number(state[0]?.last_page || 0) + 1;
    let spent = 0;
    let remain = credits;
    while (page <= PAGE_CAP) {
      if (page % 25 === 1) {
        remain = await balance();
        if (remain != null && remain < CREDIT_FLOOR) {
          log(`stop at ${remain} credits, page ${page - 1} stored`);
          return;
        }
      }
      const payload = await kalodata("/tiktok/creator/rank", {
        region: "US",
        language: "en-US",
        currency: "USD",
        date_range: WINDOW,
        category_ids: [CATEGORY_ID],
        page_number: page,
        page_size: PAGE_SIZE,
        need_category: 1,
        sort_field: { field: "revenue", type: "DESC" },
      });
      const batch = Array.isArray(payload.data) ? payload.data : [];
      if (!batch.length) {
        await markPage(prisma, page - 1, true);
        log(`page ${page} end ${payload.message || ""}`);
        return;
      }
      const rows = batch.map(record).filter((row) => row.creatorId && row.username);
      if (rows.length) await upsertPage(prisma, rows);
      spent = Math.round((spent + CREDIT) * 10) / 10;
      const finished = batch.length < PAGE_SIZE;
      await markPage(prisma, page, finished);
      if (page % 10 === 0 || finished) {
        log(`page ${page} rows ${rows.length} credits ${spent} remain ${remain}`);
      }
      if (finished) return;
      page += 1;
      await sleep(120);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
