#!/usr/bin/env node
/**
 * TikHub profile check for creators whose bio email has not been resolved.
 *
 * A profile row is the record of a finished check. email '' means the bio had
 * no address, or the handle no longer resolves. Creators with no profile row
 * are still pending. The web profile call misses some live accounts; those
 * fall through to the app profile call. Request failures are left pending.
 *
 *   node scripts/tikhub_profile_emails.mjs --dry-run
 *   node scripts/tikhub_profile_emails.mjs --dry-run --category 601450
 *   node scripts/tikhub_profile_emails.mjs --category 601450
 *
 * List price is $0.001 per profile. A one-day run drops to $0.0005 after
 * 30,000 calls. The pace is 5 requests a second, under the free 10 per second.
 * Writes only to localhost. 
 * Safe to run beside the Kalodata category script.
 */
import { PrismaClient } from "./ingest-db.mjs";
import { loadRootEnv } from "./ingest-db.mjs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
loadRootEnv(root);

const TIKHUB = "https://api.tikhub.io";
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const WORKERS = 8;
const PER_SECOND = 5;
const BALANCE_FLOOR = 1;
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

function emailFrom(text) {
  const found = String(text || "").match(EMAIL_RE) || [];
  const cleaned = found.map((item) => item.replace(/[ .,;:]+$/g, ""));
  const personal = cleaned.find((item) => !ROLE_PREFIXES.some((prefix) => item.toLowerCase().startsWith(prefix)));
  return personal || cleaned[0] || "";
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
    return { payload, status: response.status };
  }
  throw new Error(String(last.message || "TikHub request failed"));
}

async function balance() {
  const { payload } = await tikhubGet(`${TIKHUB}/api/v1/tikhub/user/get_user_info`);
  const user = payload.user_data || {};
  if (user.balance == null && user.free_credit == null) return null;
  return Number(user.balance || 0) + Number(user.free_credit || 0);
}

function userOf(payload) {
  const user = payload?.data?.userInfo?.user;
  if (!user || typeof user !== "object") return null;
  if (!user.uniqueId && !user.unique_id && !user.uid && !user.id) return null;
  return user;
}

function appUser(payload) {
  const user = payload?.data?.user;
  if (!user || typeof user !== "object") return null;
  if (!user.unique_id && !user.uid && !user.sec_uid) return null;
  return user;
}

function profileFromApp(person, user) {
  const whole = (value) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.round(parsed) : null;
  };
  const bio = String(user.signature || "").replace(/[\n\r\u2028\u2029]/g, " ").trim();
  return {
    creatorId: person.creator_id,
    username: person.username,
    nickname: String(user.nickname || ""),
    email: emailFrom(bio),
    bio,
    bioLink: String(user.bio_url || user.bio_secure_url || "").trim(),
    followers: whole(user.follower_count),
    followingCount: whole(user.following_count),
    hearts: whole(user.total_favorited),
    videoCount: whole(user.aweme_count),
    verified: Boolean(user.custom_verify || user.verification_type),
    private: Boolean(user.secret),
    ttSeller: Boolean(user.commerce_user_level),
    secUid: String(user.sec_uid || ""),
    region: String(user.region || user.account_region || "").trim().toUpperCase(),
  };
}

function emptyProfile(person) {
  return {
    creatorId: person.creator_id,
    username: person.username,
    nickname: "",
    email: "",
    bio: "",
    bioLink: "",
    followers: null,
    followingCount: null,
    hearts: null,
    videoCount: null,
    verified: false,
    private: false,
    ttSeller: false,
    secUid: "",
    region: "",
  };
}

function profileFrom(person, payload) {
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

function categoryArg() {
  const index = process.argv.indexOf("--category");
  if (index === -1) return "";
  const value = process.argv[index + 1] || "";
  if (!/^\d+$/.test(value)) throw new Error("--category needs a numeric category id.");
  return value;
}

async function pending(prisma, categoryId) {
  return prisma.$queryRaw`
    SELECT c.creator_id, c.username
    FROM tiktok_kalodata_creators c
    LEFT JOIN tiktok_tikhub_profiles p ON p.creator_id = c.creator_id
    WHERE p.creator_id IS NULL
      AND c.username <> ''
      AND (
        ${categoryId} = ''
        OR EXISTS (
          SELECT 1 FROM tiktok_kalodata_creator_categories cat
          WHERE cat.creator_id = c.creator_id AND cat.category_id = ${categoryId}
        )
      )
    ORDER BY c.level DESC, c.revenue DESC NULLS LAST, c.creator_id
  `;
}

async function saveProfile(prisma, row) {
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
    UPDATE tiktok_kalodata_creators
    SET email = CASE
          WHEN ${row.email} <> '' THEN ${row.email}
          WHEN email IS NULL OR email = '' THEN ''
          ELSE email
        END,
        updated_at = NOW()
    WHERE creator_id = ${row.creatorId}
  `;
  await prisma.$executeRaw`
    UPDATE tiktok_tikhub_sample SET profile_done = TRUE WHERE creator_id = ${row.creatorId}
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
        console.log(`fail @${rows[index].username} ${message}`);
      }
      finished += 1;
      if (finished % 500 === 0) console.log(`progress ${finished}/${rows.length}`);
    }
  }
  await Promise.all(Array.from({ length: WORKERS }, () => worker()));
  if (stopped) throw new Error(stopped);
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const url = databaseUrl();
  const target = targetOf(url);
  if (!target.local) throw new Error(`Refusing a non-local database: ${target.label}`);
  console.log(`database ${target.label}`);
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    const categoryId = categoryArg();
    const rows = await pending(prisma, categoryId);
    const hours = rows.length / PER_SECOND / 3600;
    console.log(`pending ${rows.length}${categoryId ? ` category ${categoryId}` : ""}`);
    if (dryRun) {
      console.log(
        `dry run max $${(rows.length * 0.001).toFixed(2)} at list price, about ${hours.toFixed(1)}h at ${PER_SECOND}/s`,
      );
      return;
    }
    const before = await balance();
    console.log(`tikhub $${before}`);
    if (before != null && before < BALANCE_FLOOR) {
      throw new Error(`TikHub balance $${before} is below $${BALANCE_FLOOR}.`);
    }
    let withEmail = 0;
    await pool(rows, async (person, index) => {
      if (index > 0 && index % 500 === 0) {
        const remain = await balance();
        if (remain != null && remain < BALANCE_FLOOR) {
          throw new Error(`TikHub balance $${remain} is below $${BALANCE_FLOOR}.`);
        }
      }
      const app = await tikhubGet(
        `${TIKHUB}/api/v1/tiktok/app/v3/handler_user_profile?unique_id=${encodeURIComponent(person.username)}`,
      );
      const found = appUser(app.payload);
      let row = found ? profileFromApp(person, found) : null;
      if (!row && app.status !== 400) {
        const web = await tikhubGet(
          `${TIKHUB}/api/v1/tiktok/web/fetch_user_profile?uniqueId=${encodeURIComponent(person.username)}`,
        );
        if (userOf(web.payload)) row = profileFrom(person, web.payload);
        else if (web.status !== 400 && web.payload?.data?.statusCode !== 10221 && app.payload?.data?.status_code == null) {
          throw new Error("profile had no user");
        }
      }
      if (!row) row = emptyProfile(person);
      if (row.email) withEmail += 1;
      await saveProfile(prisma, row);
    });
    let after = null;
    try {
      after = await balance();
    } catch (error) {
      console.log(`balance check failed: ${error instanceof Error ? error.message : error}`);
    }
    const left = await pending(prisma, categoryId);
    console.log(`emails found ${withEmail} pending ${left.length} tikhub $${before} -> $${after}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
