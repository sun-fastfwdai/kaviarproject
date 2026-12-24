#!/usr/bin/env node
/**
 * Fill Kalodata top-level categories for creators still missing them.
 *
 * The 10k sample already has category_list. Everyone else was stored from a
 * rank call that left category_list null. This walks the same US last-30-day
 * revenue bands again with need_category=1, writes that rank onto the creators
 * we already have, and expands category_list into
 * tiktok_kalodata_creator_categories. A stopped run continues at the next page.
 *
 *   node scripts/kalodata_fill_rest_categories.mjs --dry-run
 *   node scripts/kalodata_fill_rest_categories.mjs
 *
 * About 1,020 pages, 0.1 credit each, roughly $10. Writes only to localhost.
 * Safe to run beside the TikHub email script.
 */
import { Prisma, PrismaClient } from "./ingest-db.mjs";
import { loadRootEnv } from "./ingest-db.mjs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
loadRootEnv(root);

const KALODATA = "https://www.kalodata.com/openapi/v1";
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const CREDIT = 0.1;
const CREDIT_FLOOR = 1;

// Page caps sit a little past the pages already stored for each band.
// The open band is the unfiltered list, whose first pages are levels 5–7.
const BANDS = [
  { name: "L5-L7", range: null, levels: [5, 6, 7], cap: 25 },
  { name: "L4", range: "60000-149999", levels: [4], cap: 70 },
  { name: "L3", range: "25000-59999", levels: [3], cap: 120 },
  { name: "L2", range: "5000-24999", levels: [2], cap: 400 },
  { name: "L1", range: "1000-4999", levels: [1], cap: 900 },
  { name: "L0", range: "0-999", levels: [0], cap: 40 },
];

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

function pairsOf(rank) {
  const names = Array.isArray(rank?.category_list) ? rank.category_list : [];
  const ids = Array.isArray(rank?.category_id_list) ? rank.category_id_list : [];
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
  return pairs;
}

async function kalodata(path, body) {
  const key = process.env.KALODATA_API_KEY;
  if (!key) throw new Error("Set KALODATA_API_KEY.");
  let last = {};
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await fetch(KALODATA + path, {
      method: "POST",
      headers: {
        "secret-key": key,
        "User-Agent": USER_AGENT,
        Accept: "application/json",
        "content-type": "application/json;charset=UTF-8",
      },
      body: JSON.stringify(body),
    });
    const payload = await response.json().catch(() => ({}));
    const message = String(payload.message || "");
    if (/credit|balance/i.test(message)) throw new Error(message || "Kalodata balance is spent");
    if (Array.isArray(payload.data)) return payload;
    last = payload;
    if (/not found/i.test(message) && attempt >= 1) return last;
    await sleep(1200 * (attempt + 1));
  }
  return last;
}

async function balance() {
  const key = process.env.KALODATA_API_KEY;
  const payload = await fetch(KALODATA + "/credit/balance", {
    headers: { "secret-key": key, "User-Agent": USER_AGENT, Accept: "application/json" },
  }).then((response) => response.json());
  const data = payload.data;
  return data && data.totalRemain != null ? Number(data.totalRemain) : null;
}

async function loadMissing(prisma) {
  const rows = await prisma.$queryRaw`
    SELECT c.creator_id, c.level, c.revenue::float AS revenue
    FROM tiktok_kalodata_creators c
    WHERE jsonb_typeof(c.rank->'category_list') IS DISTINCT FROM 'array'
  `;
  const missing = new Map();
  for (const row of rows) missing.set(row.creator_id, { level: row.level, revenue: Number(row.revenue) });
  return missing;
}

async function markPage(prisma, key, page, done) {
  await prisma.$executeRaw`
    INSERT INTO tiktok_kalodata_list_pages (date_range, last_page, done, updated_at)
    VALUES (${key}, ${page}, ${done}, NOW())
    ON CONFLICT (date_range) DO UPDATE SET
      last_page = GREATEST(tiktok_kalodata_list_pages.last_page, EXCLUDED.last_page),
      done = tiktok_kalodata_list_pages.done OR EXCLUDED.done,
      updated_at = NOW()
  `;
}

async function saveHits(prisma, hits) {
  if (!hits.length) return;
  const rankValues = Prisma.join(
    hits.map((hit) => Prisma.sql`(${hit.creatorId}, ${JSON.stringify({ ...hit.raw, region: "US" })}::jsonb)`),
  );
  await prisma.$executeRaw`
    UPDATE tiktok_kalodata_creators AS c
    SET rank = v.rank, region = 'US', updated_at = NOW()
    FROM (VALUES ${rankValues}) AS v(creator_id, rank)
    WHERE c.creator_id = v.creator_id
  `;
  const categorized = hits.filter((hit) => hit.pairs.length);
  if (!categorized.length) return;
  const ids = Prisma.join(categorized.map((hit) => Prisma.sql`${hit.creatorId}`));
  await prisma.$executeRaw`
    DELETE FROM tiktok_kalodata_creator_categories WHERE creator_id IN (${ids})
  `;
  const pairs = categorized.flatMap((hit) =>
    hit.pairs.map((pair) => ({ creatorId: hit.creatorId, ...pair })),
  );
  for (let start = 0; start < pairs.length; start += 400) {
    const slice = pairs.slice(start, start + 400);
    const values = Prisma.join(
      slice.map((row) => Prisma.sql`(${row.creatorId}, ${row.categoryId}, ${row.categoryName})`),
    );
    await prisma.$executeRaw`
      INSERT INTO tiktok_kalodata_creator_categories (creator_id, category_id, category_name)
      VALUES ${values}
      ON CONFLICT (creator_id, category_id) DO UPDATE SET category_name = EXCLUDED.category_name
    `;
  }
}

async function expandStored(prisma) {
  const rows = await prisma.$queryRaw`
    SELECT c.creator_id, c.rank
    FROM tiktok_kalodata_creators c
    WHERE jsonb_typeof(c.rank->'category_list') = 'array'
      AND NOT EXISTS (
        SELECT 1 FROM tiktok_kalodata_creator_categories cat
        WHERE cat.creator_id = c.creator_id
      )
  `;
  const pairs = [];
  for (const row of rows) {
    for (const pair of pairsOf(row.rank)) pairs.push({ creatorId: row.creator_id, ...pair });
  }
  for (let start = 0; start < pairs.length; start += 400) {
    const slice = pairs.slice(start, start + 400);
    const values = Prisma.join(
      slice.map((row) => Prisma.sql`(${row.creatorId}, ${row.categoryId}, ${row.categoryName})`),
    );
    await prisma.$executeRaw`
      INSERT INTO tiktok_kalodata_creator_categories (creator_id, category_id, category_name)
      VALUES ${values}
      ON CONFLICT (creator_id, category_id) DO NOTHING
    `;
  }
  return rows.length;
}

function stillInBand(missing, levels) {
  let count = 0;
  let floor = Infinity;
  for (const person of missing.values()) {
    if (!levels.includes(person.level)) continue;
    count += 1;
    if (Number.isFinite(person.revenue)) floor = Math.min(floor, person.revenue);
  }
  return { count, floor: Number.isFinite(floor) ? floor : 0 };
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const url = databaseUrl();
  const target = targetOf(url);
  if (!target.local) throw new Error(`Refusing a non-local database: ${target.label}`);
  console.log(`database ${target.label}`);
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  let spent = 0;
  let checked = false;
  try {
    const missing = await loadMissing(prisma);
    const byLevel = new Map();
    for (const person of missing.values()) byLevel.set(person.level, (byLevel.get(person.level) || 0) + 1);
    console.log(
      `missing ${missing.size} ${[...byLevel.entries()].sort((a, b) => a[0] - b[0]).map(([level, count]) => `L${level} ${count}`).join(", ")}`,
    );
    if (dryRun) {
      const cap = BANDS.reduce((sum, band) => sum + band.cap, 0);
      console.log(`dry run expected about 1020 pages, 102 credits, $10.20. Safety cap is ${cap} pages.`);
      return;
    }
    const start = await balance();
    console.log(`kalodata credits ${start}`);
    if (start != null && start < CREDIT_FLOOR) throw new Error(`Need credits, have ${start}.`);
    for (const band of BANDS) {
      const key = `category-rest@${band.name}`;
      const state = await prisma.$queryRaw`
        SELECT last_page, done FROM tiktok_kalodata_list_pages WHERE date_range = ${key}
      `;
      if (state[0]?.done) {
        console.log(`${band.name} already finished at page ${state[0].last_page}`);
        continue;
      }
      let page = Number(state[0]?.last_page || 0) + 1;
      let emptyStreak = 0;
      while (page <= band.cap) {
        const pending = stillInBand(missing, band.levels);
        if (pending.count === 0) {
          await markPage(prisma, key, page - 1, true);
          console.log(`${band.name} already filled`);
          break;
        }
        if (page % 20 === 1) {
          const remain = await balance();
          if (remain != null && remain < CREDIT_FLOOR) {
            console.log(`stop at ${remain} credits`);
            return;
          }
        }
        const body = {
          region: "US",
          language: "en-US",
          currency: "USD",
          date_range: "last30Day",
          page_number: page,
          page_size: 100,
          need_category: 1,
          sort_field: { field: "revenue", type: "DESC" },
        };
        if (band.range) body.revenue_range = band.range;
        const payload = await kalodata("/tiktok/creator/rank", body);
        const batch = Array.isArray(payload.data) ? payload.data : null;
        if (!batch) throw new Error(`${band.name} page ${page} was not a rank page: ${payload.message || "no data"}`);
        spent = Math.round((spent + CREDIT) * 10) / 10;
        if (!batch.length) {
          await markPage(prisma, key, page - 1, true);
          console.log(`${band.name} page ${page} empty`);
          break;
        }
        const hits = [];
        let pageMin = Infinity;
        let categorized = 0;
        for (const row of batch) {
          const revenue = Number(row.revenue);
          if (Number.isFinite(revenue)) pageMin = Math.min(pageMin, revenue);
          if (Array.isArray(row.category_list)) categorized += 1;
          const creatorId = String(row.creator_id || "");
          if (!missing.has(creatorId)) continue;
          const pairs = pairsOf(row);
          hits.push({ creatorId, raw: row, pairs });
        }
        if (!checked && !categorized) {
          throw new Error(`${band.name} page ${page} returned no category_list. Not writing.`);
        }
        await saveHits(prisma, hits);
        for (const hit of hits) {
          if (hit.pairs.length) missing.delete(hit.creatorId);
        }
        if (!checked && hits.some((hit) => hit.pairs.length)) checked = true;
        emptyStreak = hits.length ? 0 : emptyStreak + 1;
        const left = stillInBand(missing, band.levels);
        console.log(
          `${band.name} page ${page} hits ${hits.length} left ${left.count} pageMin ${Math.round(pageMin)} credits ${spent}`,
        );
        const passedFloor = pageMin < left.floor * 0.85;
        const done = left.count === 0 || batch.length < 100 || (passedFloor && emptyStreak >= 3);
        await markPage(prisma, key, page, done);
        if (done) break;
        page += 1;
        await sleep(120);
      }
    }
    const expanded = await expandStored(prisma);
    const summary = await prisma.$queryRaw`
      SELECT COUNT(DISTINCT creator_id)::int AS creators
      FROM tiktok_kalodata_creator_categories
    `;
    console.log(
      `categories ${summary[0].creators} still missing ${missing.size} expanded ${expanded} credits left ${await balance()} spent ${spent}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
