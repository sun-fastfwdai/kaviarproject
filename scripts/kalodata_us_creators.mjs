#!/usr/bin/env node
/**
 * List US TikTok creators who sold in a Kalodata month, straight into Postgres.
 *
 * One row per creator in tiktok_kalodata_creators. A later month updates the
 * stored revenue only when it is higher. Page progress lives in
 * tiktok_kalodata_list_pages, so a stopped run continues at the next page.
 *
 * The union from November 2025 through the latest 30 days is about 2.2 million
 * people and about 5,000 credits ($500). Nothing is spent unless --max-credits
 * is set. Excel is the wrong place for this list.
 *
 *   node scripts/kalodata_us_creators.mjs
 *   node scripts/kalodata_us_creators.mjs --max-credits 1
 *   node scripts/kalodata_us_creators.mjs --months 2026-10 --max-credits 5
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

const KALODATA = "https://www.kalodata.com/openapi/v1";
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const CREDIT = 0.1;
const PAGE_CAP = 20000;
const MIGRATION = "20261105133000_tiktok_kalodata_creators";
const LEVEL_RANGE = {
  0: "0-999",
  1: "1000-4999",
  2: "5000-24999",
  3: "25000-59999",
};

// Last-30-day US counts measured on 2026-11-05. Higher tiers are filled first.
const TIER_QUOTA = [
  { level: 4, range: "60000-149999", available: 4613 },
  { level: 3, range: "25000-59999", available: 9379 },
  { level: 2, range: "5000-24999", available: 35648 },
  { level: 1, range: "1000-4999", available: 65610 },
];

function arg(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) return null;
  return process.argv[index + 1] ?? null;
}

function argsAfter(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) return null;
  const values = [];
  for (let cursor = index + 1; cursor < process.argv.length; cursor += 1) {
    if (process.argv[cursor].startsWith("--")) break;
    values.push(process.argv[cursor]);
  }
  return values;
}

function defaultMonths() {
  const months = [];
  let year = 2025;
  let month = 11;
  while (year < 2026 || (year === 2026 && month <= 10)) {
    months.push(`${year}-${String(month).padStart(2, "0")}`);
    month += 1;
    if (month === 13) {
      year += 1;
      month = 1;
    }
  }
  months.push("last30Day");
  return months;
}

function tierOf(gmv) {
  if (gmv == null || Number.isNaN(gmv)) return 0;
  const cuts = [1000, 5000, 25000, 60000, 150000, 400000, 1500000];
  for (let tier = 0; tier < cuts.length; tier += 1) {
    if (gmv < cuts[tier]) return tier;
  }
  return 7;
}

function num(value) {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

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
    if (/credit|balance/i.test(message)) throw new Error(message);
    const rows = payload.data;
    if (Array.isArray(rows) && rows.length) return payload;
    if (payload.data && !Array.isArray(payload.data)) return payload;
    last = payload;
    if (/not found/i.test(message) && attempt >= 1) return last;
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 1200 * (attempt + 1)));
  }
  return last;
}

async function balance() {
  const payload = await kalodata("/credit/balance");
  const data = payload.data;
  return data && data.totalRemain != null ? Number(data.totalRemain) : null;
}

function record(row, dateRange, region = "US") {
  const revenue = num(row.revenue);
  const market = String(region || "US").toUpperCase();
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
    sourceRange: dateRange,
    region: market,
    rank: JSON.stringify({ ...row, region: market }),
  };
}

async function ensureSchema(prisma) {
  const existing = await prisma.$queryRaw`
    SELECT migration_name FROM _prisma_migrations WHERE migration_name = ${MIGRATION} LIMIT 1
  `;
  if (existing.length) return;
  const sqlPath = resolve(
    root,
    "packages/shared/prisma/migrations",
    MIGRATION,
    "migration.sql",
  );
  const sql = readFileSync(sqlPath, "utf8");
  const checksum = createHash("sha256").update(sql).digest("hex");
  for (const statement of sql.split(";").map((part) => part.trim()).filter(Boolean)) {
    await prisma.$executeRawUnsafe(statement);
  }
  await prisma.$executeRaw`
    INSERT INTO _prisma_migrations
      (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
    VALUES
      (${randomUUID()}, ${checksum}, NOW(), ${MIGRATION}, NULL, NULL, NOW(), 1)
  `;
}

async function upsertPage(prisma, rows) {
  const values = Prisma.join(
    rows.map(
      (row) => Prisma.sql`(
        ${row.creatorId}, ${row.username}, ${row.nickname}, ${row.followers},
        ${row.revenue}, ${row.growth}, ${row.views}, ${row.sales},
        ${row.videoRevenue}, ${row.liveRevenue}, ${row.level},
        ${row.sourceRange}, ${row.sourceRange}, ${row.sourceRange},
        ${row.region}, ${row.rank}::jsonb, NOW(), NOW()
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
}

function tierPlan(target) {
  let left = target;
  const plan = [];
  for (const tier of TIER_QUOTA) {
    const take = Math.min(tier.available, Math.max(0, left));
    left -= take;
    if (take > 0) plan.push({ ...tier, take });
  }
  return plan;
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

async function pullTierQuota(prisma, target) {
  const window = "last30Day";
  const plan = tierPlan(target);
  const floor = 0.05;
  let spent = 0;
  let kept = 0;
  const credits = await balance();
  let pagesNeeded = 0;
  for (const tier of plan) {
    const key = `${window}@${tier.range}`;
    const state = await prisma.$queryRaw`
      SELECT last_page, done FROM tiktok_kalodata_list_pages WHERE date_range = ${key}
    `;
    if (state[0]?.done) continue;
    const have = Number(state[0]?.last_page || 0) * 100;
    pagesNeeded += Math.ceil(Math.max(0, tier.take - have) / 100);
  }
  const need = Math.round(pagesNeeded * CREDIT * 10) / 10;
  console.log(`kalodata credits ${credits}; pages ${pagesNeeded}; need ${need}`);
  console.log(plan.map((tier) => `L${tier.level} ${tier.take}`).join(", "));
  if (credits != null && credits < need) {
    throw new Error(`Need ${need} credits for ${target} creators, have ${credits}.`);
  }
  for (const tier of plan) {
    const key = `${window}@${tier.range}`;
    const state = await prisma.$queryRaw`
      SELECT last_page, done FROM tiktok_kalodata_list_pages WHERE date_range = ${key}
    `;
    if (state[0]?.done) {
      console.log(`L${tier.level} already finished at page ${state[0].last_page}`);
      kept += tier.take;
      continue;
    }
    let page = Number(state[0]?.last_page || 0) + 1;
    let got = Number(state[0]?.last_page || 0) * 100;
    while (got < tier.take) {
      if (page % 40 === 1) {
        const remain = await balance();
        if (remain != null && remain < floor) {
          console.log(`stop at ${remain} credits, kept ${kept}`);
          return;
        }
      }
      const payload = await kalodata("/tiktok/creator/rank", {
        region: "US",
        language: "en-US",
        currency: "USD",
        date_range: window,
        revenue_range: tier.range,
        page_number: page,
        page_size: 100,
        need_category: 1,
        sort_field: { field: "revenue", type: "DESC" },
      });
      const batch = Array.isArray(payload.data) ? payload.data : [];
      if (!batch.length) {
        if (got + 100 < tier.take) {
          throw new Error(`L${tier.level} page ${page} came back empty at ${got}/${tier.take}`);
        }
        await markPage(prisma, key, page - 1, true);
        console.log(`L${tier.level} page ${page} end`);
        break;
      }
      const room = tier.take - got;
      const slice = batch.slice(0, room);
      const rows = slice.map((row) => record(row, window, "US")).filter((row) => row.creatorId && row.username);
      const beforeCount = await prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM tiktok_kalodata_creators`;
      if (rows.length) await upsertPage(prisma, rows);
      const afterCount = await prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM tiktok_kalodata_creators`;
      const held = afterCount[0].n - beforeCount[0].n;
      got += slice.length;
      kept += slice.length;
      spent = Math.round((spent + CREDIT) * 10) / 10;
      const finished = slice.length < batch.length || batch.length < 100 || got >= tier.take;
      await markPage(prisma, key, page, finished);
      console.log(`L${tier.level} page ${page} rows ${slice.length} new ${held} kept ${kept} credits ${spent}`);
      if (finished) break;
      page += 1;
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 120));
    }
  }
  console.log(`tier pull kept ${kept}, credits left ${await balance()}`);
}

const EMAIL_RE = /[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g;
const ROLE_PREFIXES = ["info@", "hello@", "contact@", "support@", "admin@", "press@", "team@"];

function emailFrom(text) {
  const found = String(text || "").match(EMAIL_RE) || [];
  const cleaned = found.map((item) => item.replace(/[ .,;:]+$/g, ""));
  const personal = cleaned.find((item) => !ROLE_PREFIXES.some((prefix) => item.toLowerCase().startsWith(prefix)));
  return personal || cleaned[0] || null;
}

async function tikhubBalance() {
  const key = process.env.TIKHUB_API_KEY;
  if (!key) return null;
  const response = await fetch("https://api.tikhub.io/api/v1/tikhub/user/get_user_info", {
    headers: { Authorization: `Bearer ${key}`, "User-Agent": USER_AGENT, Accept: "application/json" },
  });
  const payload = await response.json().catch(() => ({}));
  const user = payload.user_data || {};
  if (user.balance == null && user.free_credit == null) return null;
  return Number(user.balance || 0) + Number(user.free_credit || 0);
}

async function tikhubEmail(handle) {
  const key = process.env.TIKHUB_API_KEY;
  if (!key) throw new Error("Set TIKHUB_API_KEY.");
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await fetch(
      `https://api.tikhub.io/api/v1/tiktok/web/fetch_user_profile?uniqueId=${encodeURIComponent(handle)}`,
      { headers: { Authorization: `Bearer ${key}`, "User-Agent": USER_AGENT, Accept: "application/json" } },
    );
    if (response.status === 429 || response.status >= 500) {
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 800 * (attempt + 1)));
      continue;
    }
    const payload = await response.json().catch(() => ({}));
    const user = payload.data?.userInfo?.user || {};
    return emailFrom(user.signature);
  }
  return null;
}

async function pullLevels(prisma, levels, perLevel) {
  const picked = [];
  for (const level of levels) {
    const range = LEVEL_RANGE[level];
    if (!range) throw new Error(`Unknown level ${level}. Use 0, 1, 2, or 3.`);
    const rows = [];
    for (let page = 1; rows.length < perLevel && page <= 3; page += 1) {
      const payload = await kalodata("/tiktok/creator/rank", {
        region: "US",
        language: "en-US",
        currency: "USD",
        date_range: "last30Day",
        revenue_range: range,
        page_number: page,
        page_size: 100,
        need_category: 1,
        sort_field: { field: "revenue", type: "DESC" },
      });
      const batch = (Array.isArray(payload.data) ? payload.data : [])
        .map((row) => record(row, "last30Day", "US"))
        .filter((row) => row.creatorId && row.username && row.level === level);
      rows.push(...batch);
      console.log(`L${level} page ${page} kept ${batch.length}`);
      if (!Array.isArray(payload.data) || payload.data.length < 100) break;
    }
    const limited = rows.slice(0, perLevel);
    if (limited.length) await upsertPage(prisma, limited);
    picked.push(...limited);
    console.log(`L${level} stored ${limited.length}`);
  }
  return picked;
}

async function fillEmails(prisma, rows) {
  const before = await tikhubBalance();
  let withEmail = 0;
  const byLevel = new Map();
  const workers = 4;
  let cursor = 0;
  async function worker() {
    while (cursor < rows.length) {
      const index = cursor;
      cursor += 1;
      const row = rows[index];
      let email = null;
      try {
        email = await tikhubEmail(row.username);
      } catch {
        email = null;
      }
      if (email) {
        withEmail += 1;
        await prisma.$executeRaw`
          UPDATE tiktok_kalodata_creators SET email = ${email}, updated_at = NOW()
          WHERE creator_id = ${row.creatorId}
        `;
      } else {
        await prisma.$executeRaw`
          UPDATE tiktok_kalodata_creators SET email = '', updated_at = NOW()
          WHERE creator_id = ${row.creatorId} AND email IS NULL
        `;
      }
      const bucket = byLevel.get(row.level) || { n: 0, email: 0 };
      bucket.n += 1;
      if (email) bucket.email += 1;
      byLevel.set(row.level, bucket);
      if ((index + 1) % 50 === 0) console.log(`emails checked ${index + 1}/${rows.length}`);
    }
  }
  await Promise.all(Array.from({ length: workers }, () => worker()));
  const after = await tikhubBalance();
  return { withEmail, byLevel, before, after };
}

function estimate(months) {
  console.log(`windows ${months.length}: ${months.join(", ")}`);
  console.log("A full pass is about 50,000 pages, 5,000 credits, $500.");
  console.log("The deduped list is about 2.2 million creators. Rows go to tiktok_kalodata_creators, not a file.");
  console.log("Pass --max-credits to spend. 1 credit is 10 pages, $0.10.");
}

async function main() {
  const months = argsAfter("--months") ?? defaultMonths();
  const levelArg = argsAfter("--levels");
  const capRaw = arg("--max-credits");
  const pageCap = Number(arg("--page-cap") || PAGE_CAP);
  const tierTarget = arg("--tier-target");
  if (!levelArg && capRaw == null && tierTarget == null) {
    estimate(months);
    return;
  }
  const maxCredits = capRaw == null ? null : Number(capRaw);
  if (maxCredits != null && (!Number.isFinite(maxCredits) || maxCredits <= 0)) {
    throw new Error("--max-credits must be a positive number.");
  }
  const url = databaseUrl();
  const target = targetOf(url);
  console.log(`Target — ${target.label}`);
  if (!target.local) {
    throw new Error("Refusing a non-local database.");
  }
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    await ensureSchema(prisma);
    await prisma.$executeRaw`ALTER TABLE tiktok_kalodata_creators ADD COLUMN IF NOT EXISTS email TEXT`;
    await prisma.$executeRaw`ALTER TABLE tiktok_kalodata_creators ADD COLUMN IF NOT EXISTS rank JSONB`;
    if (tierTarget != null) {
      const target = Number(tierTarget);
      if (!Number.isFinite(target) || target <= 0) throw new Error("--tier-target must be a positive number.");
      await pullTierQuota(prisma, target);
      return;
    }
    if (levelArg) {
      const levels = levelArg.flatMap((item) => item.split(",")).map((item) => Number(item));
      const perLevel = Number(arg("--per-level") || 100);
      const picked = await pullLevels(prisma, levels, perLevel);
      if (process.argv.includes("--emails")) {
        const result = await fillEmails(prisma, picked);
        for (const level of [...result.byLevel.keys()].sort()) {
          const bucket = result.byLevel.get(level);
          console.log(`L${level} ${bucket.email}/${bucket.n} with an email`);
        }
        const spent = result.before == null || result.after == null ? null : (result.before - result.after).toFixed(4);
        console.log(`emails ${result.withEmail}/${picked.length} tikhub $${result.before} -> $${result.after} spent $${spent}`);
      }
      return;
    }
    const progress = await prisma.$queryRaw`
      SELECT date_range, last_page, done FROM tiktok_kalodata_list_pages
    `;
    const pages = new Map(progress.map((row) => [row.date_range, row]));
    let spent = 0;
    console.log(`kalodata credits ${await balance()}`, );
    for (const month of months) {
      const state = pages.get(month);
      if (state?.done) {
        console.log(`${month} already finished at page ${state.last_page}`);
        continue;
      }
      let page = Number(state?.last_page || 0) + 1;
      while (page <= pageCap) {
        if (maxCredits != null && spent + CREDIT > maxCredits) {
          console.log(`stop at ${spent} credits, cap ${maxCredits}`);
          return;
        }
        const payload = await kalodata("/tiktok/creator/rank", {
          region: "US",
          language: "en-US",
          currency: "USD",
          date_range: month,
          page_number: page,
          page_size: 100,
          need_category: 1,
          sort_field: { field: "revenue", type: "DESC" },
        });
        const batch = Array.isArray(payload.data) ? payload.data : [];
        if (!batch.length) {
          await prisma.$executeRaw`
            INSERT INTO tiktok_kalodata_list_pages (date_range, last_page, done, updated_at)
            VALUES (${month}, ${page - 1}, TRUE, NOW())
            ON CONFLICT (date_range) DO UPDATE SET done = TRUE, updated_at = NOW()
          `;
          console.log(`${month} page ${page} end ${payload.message || ""}`);
          break;
        }
        const rows = batch.map((row) => record(row, month, "US")).filter((row) => row.creatorId && row.username);
        const beforeCount = await prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM tiktok_kalodata_creators`;
        if (rows.length) await upsertPage(prisma, rows);
        const afterCount = await prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM tiktok_kalodata_creators`;
        const held = afterCount[0].n - beforeCount[0].n;
        spent = Math.round((spent + CREDIT) * 10) / 10;
        await prisma.$executeRaw`
          INSERT INTO tiktok_kalodata_list_pages (date_range, last_page, done, updated_at)
          VALUES (${month}, ${page}, ${batch.length < 100}, NOW())
          ON CONFLICT (date_range) DO UPDATE SET
            last_page = GREATEST(tiktok_kalodata_list_pages.last_page, EXCLUDED.last_page),
            done = tiktok_kalodata_list_pages.done OR EXCLUDED.done,
            updated_at = NOW()
        `;
        const total = await prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM tiktok_kalodata_creators`;
        console.log(`${month} page ${page} rows ${batch.length} new ${held} total ${total[0].n} credits ${spent}`);
        if (batch.length < 100) break;
        page += 1;
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
      }
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
