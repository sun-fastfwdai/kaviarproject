#!/usr/bin/env node
/**
 * Recent videos, then profile emails, for 2,500 creators in each GMV level 1–4.
 *
 *   node scripts/tikhub_sample_10k.mjs
 *
 * One TikHub call per creator for up to 10 videos, then one profile call for
 * the same people. A stopped run continues with whoever is not marked done.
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

const TIKHUB = "https://api.tikhub.io";
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const MIGRATION = "20261105223000_tikhub_sample";
const PER_LEVEL = 2500;
const WORKERS = 6;
const BALANCE_FLOOR = 3;
const EMAIL_RE = /[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g;
const ROLE_PREFIXES = ["info@", "hello@", "contact@", "support@", "admin@", "press@", "team@"];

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

function anchors(video) {
  const found = [];
  for (const anchor of video.anchors || []) {
    if (anchor.type !== 35 && anchor.component_key !== "anchor_complex_shop") continue;
    let items = jsonField(anchor.extra) || [];
    if (!Array.isArray(items)) items = [items];
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const inner = jsonField(item.extra) || {};
      const categories = (Array.isArray(inner.categories) ? inner.categories : [])
        .filter((category) => category && category.category_name)
        .map((category) => String(category.category_name));
      const price = Number(inner.price);
      const title = inner.title || item.keyword || "";
      const productId = String(inner.product_id || item.id || "");
      if (!productId && !title) continue;
      found.push({
        productId,
        title: String(title),
        sellerId: String(inner.seller_id || ""),
        categories,
        price: Number.isFinite(price) && price > 0 ? price : null,
        currency: String(inner.currency || ""),
      });
    }
  }
  return found;
}

function videoRow(person, video) {
  const stats = video.statistics || {};
  const created = Number(video.create_time || 0);
  const products = anchors(video);
  const duration = video.video && video.video.duration;
  const whole = (value) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.round(parsed) : null;
  };
  return {
    creatorId: person.creator_id,
    username: person.username,
    videoId: String(video.aweme_id || ""),
    postedAt: created ? new Date(created * 1000) : null,
    durationSec: typeof duration === "number" ? Math.round((duration / 1000) * 1000) / 1000 : null,
    caption: String(video.desc || "").replace(/[\n\r\u2028\u2029]/g, " ").trim(),
    playCount: whole(stats.play_count),
    diggCount: whole(stats.digg_count),
    commentCount: whole(stats.comment_count),
    shareCount: whole(stats.share_count),
    collectCount: whole(stats.collect_count),
    isShoppable: products.length > 0,
    productIds: products.map((item) => item.productId).filter(Boolean).join(", "),
    productTitles: products.map((item) => item.title).filter(Boolean).join(", "),
    categories: [...new Set(products.flatMap((item) => item.categories))].join(", "),
    sellerIds: [...new Set(products.map((item) => item.sellerId).filter(Boolean))].join(", "),
    price: products.find((item) => item.price != null)?.price ?? null,
    currency: products.find((item) => item.currency)?.currency || "",
  };
}

function emailFrom(text) {
  const found = String(text || "").match(EMAIL_RE) || [];
  const cleaned = found.map((item) => item.replace(/[ .,;:]+$/g, ""));
  const personal = cleaned.find((item) => !ROLE_PREFIXES.some((prefix) => item.toLowerCase().startsWith(prefix)));
  return personal || cleaned[0] || "";
}

async function tikhubGet(url) {
  const key = process.env.TIKHUB_API_KEY;
  if (!key) throw new Error("Set TIKHUB_API_KEY.");
  let last = {};
  for (let attempt = 0; attempt < 4; attempt += 1) {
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
  throw new Error(String(last.message || "TikHub request failed"));
}

async function balance() {
  const payload = await tikhubGet(`${TIKHUB}/api/v1/tikhub/user/get_user_info`);
  const user = payload.user_data || {};
  if (user.balance == null && user.free_credit == null) return null;
  return Number(user.balance || 0) + Number(user.free_credit || 0);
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

async function ensureSample(prisma) {
  const count = await prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM tiktok_tikhub_sample`;
  if (count[0].n > 0) {
    console.log(`sample already has ${count[0].n}`);
    return;
  }
  await prisma.$executeRaw`
    INSERT INTO tiktok_tikhub_sample (creator_id, username, level)
    SELECT creator_id, username, level
    FROM (
      SELECT creator_id, username, level,
             ROW_NUMBER() OVER (PARTITION BY level ORDER BY revenue DESC NULLS LAST, creator_id) AS n
      FROM tiktok_kalodata_creators
      WHERE level IN (1, 2, 3, 4)
    ) ranked
    WHERE n <= ${PER_LEVEL}
  `;
  const levels = await prisma.$queryRaw`
    SELECT level, COUNT(*)::int AS n FROM tiktok_tikhub_sample GROUP BY level ORDER BY level
  `;
  console.log(`sample ${levels.map((row) => `L${row.level} ${row.n}`).join(", ")}`);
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
        await run(rows[index]);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (/balance|credit|insufficient/i.test(message)) {
          stopped = message;
          return;
        }
        console.log(`fail @${rows[index].username} ${message}`);
      }
      finished += 1;
      if (finished % 200 === 0) console.log(`progress ${finished}/${rows.length}`);
    }
  }
  await Promise.all(Array.from({ length: WORKERS }, () => worker()));
  if (stopped) throw new Error(stopped);
}

async function saveVideos(prisma, person, rows) {
  if (rows.length) {
    const values = Prisma.join(
      rows.map(
        (row) => Prisma.sql`(
          ${row.creatorId}, ${row.videoId}, ${row.username}, ${row.postedAt}, ${row.durationSec},
          ${row.caption}, ${row.playCount}, ${row.diggCount}, ${row.commentCount}, ${row.shareCount},
          ${row.collectCount}, ${row.isShoppable}, ${row.productIds}, ${row.productTitles},
          ${row.categories}, ${row.sellerIds}, ${row.price}, ${row.currency}, NOW()
        )`,
      ),
    );
    await prisma.$executeRaw`
      INSERT INTO tiktok_tikhub_videos (
        creator_id, video_id, username, posted_at, duration_sec, caption,
        play_count, digg_count, comment_count, share_count, collect_count,
        is_shoppable, product_ids, product_titles, categories, seller_ids,
        price, currency, pulled_at
      )
      VALUES ${values}
      ON CONFLICT (creator_id, video_id) DO NOTHING
    `;
  }
  await prisma.$executeRaw`
    UPDATE tiktok_tikhub_sample SET videos_done = TRUE WHERE creator_id = ${person.creator_id}
  `;
}

async function pullOlderVideos(prisma) {
  await prisma.$executeRaw`
    ALTER TABLE tiktok_tikhub_sample ADD COLUMN IF NOT EXISTS older_done BOOLEAN NOT NULL DEFAULT FALSE
  `;
  const pending = await prisma.$queryRaw`
    SELECT s.creator_id, s.username,
           (EXTRACT(EPOCH FROM MIN(v.posted_at)) * 1000)::bigint AS cursor
    FROM tiktok_tikhub_sample s
    LEFT JOIN tiktok_tikhub_videos v ON v.creator_id = s.creator_id
    WHERE s.older_done = FALSE
      AND NOT EXISTS (
        SELECT 1 FROM tiktok_tikhub_videos shop
        WHERE shop.creator_id = s.creator_id AND shop.is_shoppable
      )
    GROUP BY s.creator_id, s.username
  `;
  console.log(`older videos pending ${pending.length} credits $${await balance()}`);
  await pool(pending, async (person) => {
    const cursor = person.cursor == null ? "0" : String(BigInt(person.cursor) - 1n);
    const payload = await tikhubGet(
      `${TIKHUB}/api/v1/tiktok/app/v3/fetch_user_post_videos?${new URLSearchParams({
        unique_id: person.username,
        count: "10",
        max_cursor: cursor,
        sort_type: "0",
      })}`,
    );
    const list = payload.data?.aweme_list || [];
    const seen = new Set();
    const rows = [];
    for (const video of list) {
      const videoId = String(video.aweme_id || "");
      if (!videoId || seen.has(videoId)) continue;
      seen.add(videoId);
      rows.push(videoRow(person, video));
      if (rows.length >= 10) break;
    }
    if (rows.length) {
      const values = Prisma.join(
        rows.map(
          (row) => Prisma.sql`(
            ${row.creatorId}, ${row.videoId}, ${row.username}, ${row.postedAt}, ${row.durationSec},
            ${row.caption}, ${row.playCount}, ${row.diggCount}, ${row.commentCount}, ${row.shareCount},
            ${row.collectCount}, ${row.isShoppable}, ${row.productIds}, ${row.productTitles},
            ${row.categories}, ${row.sellerIds}, ${row.price}, ${row.currency}, NOW()
          )`,
        ),
      );
      await prisma.$executeRaw`
        INSERT INTO tiktok_tikhub_videos (
          creator_id, video_id, username, posted_at, duration_sec, caption,
          play_count, digg_count, comment_count, share_count, collect_count,
          is_shoppable, product_ids, product_titles, categories, seller_ids,
          price, currency, pulled_at
        )
        VALUES ${values}
        ON CONFLICT (creator_id, video_id) DO NOTHING
      `;
    }
    await prisma.$executeRaw`
      UPDATE tiktok_tikhub_sample SET older_done = TRUE WHERE creator_id = ${person.creator_id}
    `;
  });
}

async function pullVideos(prisma) {
  const pending = await prisma.$queryRaw`
    SELECT creator_id, username FROM tiktok_tikhub_sample WHERE videos_done = FALSE
  `;
  console.log(`videos pending ${pending.length} credits $${await balance()}`);
  await pool(pending, async (person) => {
    const payload = await tikhubGet(
      `${TIKHUB}/api/v1/tiktok/app/v3/fetch_user_post_videos?${new URLSearchParams({
        unique_id: person.username,
        count: "10",
        max_cursor: "0",
        sort_type: "0",
      })}`,
    );
    const list = payload.data?.aweme_list || [];
    const seen = new Set();
    const rows = [];
    for (const video of list) {
      const videoId = String(video.aweme_id || "");
      if (!videoId || seen.has(videoId)) continue;
      seen.add(videoId);
      rows.push(videoRow(person, video));
      if (rows.length >= 10) break;
    }
    await saveVideos(prisma, person, rows);
  });
}

function profileRow(person, payload) {
  const info = payload.data?.userInfo || {};
  const user = info.user || {};
  const stats = info.stats || {};
  const whole = (value) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.round(parsed) : null;
  };
  const bio = String(user.signature || "").replace(/[\n\r\u2028\u2029]/g, " ").trim();
  const link = user.bioLink && typeof user.bioLink === "object" ? user.bioLink.link : user.bioLink;
  return {
    creatorId: person.creator_id,
    username: person.username,
    nickname: String(user.nickname || ""),
    email: emailFrom(bio),
    bio,
    bioLink: String(link || "").trim(),
    followers: whole(stats.followerCount),
    followingCount: whole(stats.followingCount),
    hearts: whole(stats.heartCount || stats.heart),
    videoCount: whole(stats.videoCount),
    verified: Boolean(user.verified),
    private: Boolean(user.privateAccount || user.secret),
    ttSeller: Boolean(user.ttSeller),
    secUid: String(user.secUid || ""),
    region: String(user.region || "").trim().toUpperCase(),
  };
}

async function pullProfiles(prisma) {
  const pending = await prisma.$queryRaw`
    SELECT creator_id, username FROM tiktok_tikhub_sample WHERE profile_done = FALSE
  `;
  console.log(`profiles pending ${pending.length} credits $${await balance()}`);
  await pool(pending, async (person) => {
    const payload = await tikhubGet(
      `${TIKHUB}/api/v1/tiktok/web/fetch_user_profile?uniqueId=${encodeURIComponent(person.username)}`,
    );
    const row = profileRow(person, payload);
    await prisma.$executeRaw`
      INSERT INTO tiktok_tikhub_profiles (
        creator_id, username, nickname, email, bio, bio_link, followers, following_count,
        hearts, video_count, verified, private, tt_seller, sec_uid, region, pulled_at
      )
      VALUES (
        ${row.creatorId}, ${row.username}, ${row.nickname}, ${row.email}, ${row.bio}, ${row.bioLink},
        ${row.followers}, ${row.followingCount}, ${row.hearts}, ${row.videoCount}, ${row.verified},
        ${row.private}, ${row.ttSeller}, ${row.secUid}, ${row.region}, NOW()
      )
      ON CONFLICT (creator_id) DO UPDATE SET
        nickname = EXCLUDED.nickname,
        email = EXCLUDED.email,
        bio = EXCLUDED.bio,
        bio_link = EXCLUDED.bio_link,
        followers = EXCLUDED.followers,
        following_count = EXCLUDED.following_count,
        hearts = EXCLUDED.hearts,
        video_count = EXCLUDED.video_count,
        verified = EXCLUDED.verified,
        private = EXCLUDED.private,
        tt_seller = EXCLUDED.tt_seller,
        sec_uid = EXCLUDED.sec_uid,
        region = EXCLUDED.region,
        pulled_at = NOW()
    `;
    await prisma.$executeRaw`
      UPDATE tiktok_tikhub_sample SET profile_done = TRUE WHERE creator_id = ${person.creator_id}
    `;
  });
}

async function report(prisma) {
  const sample = await prisma.$queryRaw`
    SELECT level, COUNT(*)::int AS n,
           COUNT(*) FILTER (WHERE videos_done)::int AS videos,
           COUNT(*) FILTER (WHERE profile_done)::int AS profiles
    FROM tiktok_tikhub_sample GROUP BY level ORDER BY level
  `;
  const videos = await prisma.$queryRaw`
    SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE is_shoppable)::int AS shoppable
    FROM tiktok_tikhub_videos
  `;
  const emails = await prisma.$queryRaw`
    SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE email <> '')::int AS with_email
    FROM tiktok_tikhub_profiles
  `;
  console.log(JSON.stringify({ credits: await balance(), sample, videos: videos[0], emails: emails[0] }));
}

async function main() {
  const url = databaseUrl();
  const target = targetOf(url);
  console.log(`Target — ${target.label}`);
  if (!target.local) throw new Error("Refusing a non-local database.");
  const credits = await balance();
  console.log(`tikhub $${credits}`);
  if (credits != null && credits < BALANCE_FLOOR) {
    throw new Error(`TikHub balance $${credits} is below $${BALANCE_FLOOR}.`);
  }
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    await ensureSchema(prisma);
    await ensureSample(prisma);
    if (process.argv.includes("--older")) {
      await pullOlderVideos(prisma);
      const found = await prisma.$queryRaw`
        SELECT COUNT(DISTINCT creator_id)::int AS creators,
               COUNT(*) FILTER (WHERE is_shoppable)::int AS shoppable
        FROM tiktok_tikhub_videos
      `;
      console.log(JSON.stringify({ credits: await balance(), found: found[0] }));
      return;
    }
    await pullVideos(prisma);
    await pullProfiles(prisma);
    await report(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
