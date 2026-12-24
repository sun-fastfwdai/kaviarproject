#!/usr/bin/env node
/**
 * Fill category_list on the 10k TikHub sample from a fresh creator rank.
 *
 * The sample is the top 2,500 by revenue in each GMV level 1–4. Those rows
 * were stored without need_category, so rank.category_list is null. This walks
 * the same revenue bands again with need_category=1 and writes the new rank
 * onto the sample rows only.
 *
 *   node scripts/kalodata_fill_sample_categories.mjs
 *
 * Page progress is kept under category-fill@ keys, separate from the original
 * list pull. A stopped run continues at the next page. Writes only to localhost.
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

// Same revenue windows as the level bands in kalodata_us_creators.mjs.
// The open band above level 4 catches someone who has since crossed $150k.
const BANDS = [
  { name: "L5", range: "150000-399999", level: null, ceiling: 400000 },
  { name: "L4", range: "60000-149999", level: 4, ceiling: 150000 },
  { name: "L3", range: "25000-59999", level: 3, ceiling: 60000 },
  { name: "L2", range: "5000-24999", level: 2, ceiling: 25000 },
  { name: "L1", range: "1000-4999", level: 1, ceiling: 5000 },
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
    if (/credit|balance/i.test(message)) throw new Error(message);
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
    SELECT s.creator_id, s.level, c.revenue::float AS revenue
    FROM tiktok_tikhub_sample s
    JOIN tiktok_kalodata_creators c ON c.creator_id = s.creator_id
    WHERE jsonb_typeof(c.rank->'category_list') IS DISTINCT FROM 'array'
  `;
  const byLevel = new Map();
  for (const row of rows) {
    const bucket = byLevel.get(row.level) || [];
    bucket.push(row);
    byLevel.set(row.level, bucket);
  }
  return { rows, byLevel };
}

async function writeRanks(prisma, hits) {
  if (!hits.length) return;
  const values = Prisma.join(
    hits.map((hit) => Prisma.sql`(${hit.creatorId}, ${JSON.stringify(hit.raw)}::jsonb)`),
  );
  await prisma.$executeRaw`
    UPDATE tiktok_kalodata_creators AS c
    SET rank = v.rank, region = 'US', updated_at = NOW()
    FROM (VALUES ${values}) AS v(creator_id, rank)
    WHERE c.creator_id = v.creator_id
  `;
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

async function main() {
  const url = databaseUrl();
  const target = targetOf(url);
  if (!target.local) throw new Error(`Refusing a non-local database: ${target.label}`);
  console.log(`database ${target.label}`);
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  let spent = 0;
  let checked = false;
  try {
    const start = await balance();
    console.log(`kalodata credits ${start}`);
    if (start != null && start < CREDIT_FLOOR) throw new Error(`Need credits, have ${start}.`);
    for (const band of BANDS) {
      const key = `category-fill@${band.range}`;
      const state = await prisma.$queryRaw`
        SELECT last_page, done FROM tiktok_kalodata_list_pages WHERE date_range = ${key}
      `;
      if (state[0]?.done) {
        console.log(`${band.name} already finished at page ${state[0].last_page}`);
        continue;
      }
      let page = Number(state[0]?.last_page || 0) + 1;
      let emptyStreak = 0;
      while (page <= 80) {
        const pending = await loadMissing(prisma);
        const levelRows = band.level == null ? [] : pending.byLevel.get(band.level) || [];
        const overflow = band.level == null ? pending.rows.filter((row) => row.revenue >= 140000) : [];
        const targets = band.level == null ? overflow : levelRows;
        if (!targets.length) {
          await markPage(prisma, key, page - 1, true);
          console.log(`${band.name} sample already filled`);
          break;
        }
        const floorRevenue = Math.min(...targets.map((row) => row.revenue)) * 0.85;
        const remain = page % 10 === 1 ? await balance() : null;
        if (remain != null && remain < CREDIT_FLOOR) {
          console.log(`stop at ${remain} credits`);
          return;
        }
        const payload = await kalodata("/tiktok/creator/rank", {
          region: "US",
          language: "en-US",
          currency: "USD",
          date_range: "last30Day",
          revenue_range: band.range,
          page_number: page,
          page_size: 100,
          need_category: 1,
          sort_field: { field: "revenue", type: "DESC" },
        });
        const batch = Array.isArray(payload.data) ? payload.data : [];
        spent = Math.round((spent + CREDIT) * 10) / 10;
        if (!batch.length) {
          await markPage(prisma, key, page - 1, true);
          console.log(`${band.name} page ${page} empty ${payload.message || ""}`);
          break;
        }
        const wanted = new Set(pending.rows.map((row) => row.creator_id));
        const hits = [];
        let pageMin = Infinity;
        let categorized = 0;
        for (const row of batch) {
          const revenue = Number(row.revenue);
          if (Number.isFinite(revenue)) pageMin = Math.min(pageMin, revenue);
          if (Array.isArray(row.category_list)) categorized += 1;
          const creatorId = String(row.creator_id || "");
          if (wanted.has(creatorId)) hits.push({ creatorId, raw: { ...row, region: "US" } });
        }
        if (!checked && !categorized) {
          throw new Error(`${band.name} page ${page} returned no category_list. Not writing.`);
        }
        await writeRanks(prisma, hits);
        if (hits.length && !checked) {
          const saved = await prisma.$queryRaw`
            SELECT rank->'category_list' AS category_list
            FROM tiktok_kalodata_creators
            WHERE creator_id = ${hits[0].creatorId}
          `;
          const list = saved[0] ? saved[0].category_list : null;
          if (!Array.isArray(list)) throw new Error(`category_list did not save for ${hits[0].creatorId}`);
          checked = true;
        }
        if (hits.length) emptyStreak = 0;
        else emptyStreak += 1;
        const levelHits = new Set(targets.map((row) => row.creator_id));
        const left = targets.length - hits.filter((hit) => levelHits.has(hit.creatorId)).length;
        console.log(
          `${band.name} page ${page} hits ${hits.length} left ${left} pageMin ${Math.round(pageMin)} floor ${Math.round(floorRevenue)} credits ${spent}`,
        );
        const passed = pageMin < floorRevenue;
        const done = left === 0 || batch.length < 100 || (passed && emptyStreak >= 3) || (band.level == null && emptyStreak >= 2);
        await markPage(prisma, key, page, done);
        if (done) break;
        page += 1;
        await sleep(120);
      }
    }
    const after = await loadMissing(prisma);
    const summary = await prisma.$queryRaw`
      SELECT s.level,
             COUNT(*)::int AS n,
             COUNT(*) FILTER (WHERE jsonb_typeof(c.rank->'category_list') = 'array')::int AS filled
      FROM tiktok_tikhub_sample s
      JOIN tiktok_kalodata_creators c ON c.creator_id = s.creator_id
      GROUP BY s.level
      ORDER BY s.level
    `;
    console.log(`filled ${JSON.stringify(summary)} still missing ${after.rows.length} credits left ${await balance()} spent ${spent}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
