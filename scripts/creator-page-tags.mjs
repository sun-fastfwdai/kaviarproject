#!/usr/bin/env node
/**
 * One recent TikHub video page for beauty creators who already have an email,
 * then a Gemini 3.1 Flash-Lite read of three covers.
 *
 *   node scripts/creator-page-tags.mjs
 *   node scripts/creator-page-tags.mjs --limit 10
 *   node scripts/creator-page-tags.mjs --crawl --limit 20
 *
 * With no limit, every beauty creator who already has an email and is not
 * labeled yet. Writes only to localhost. A labeled creator is not fetched again.
 * Tables come from drizzle/0049_creator_page_tags.sql.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Prisma, PrismaClient, databaseUrl, loadRootEnv, targetOf } from "./ingest-db.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
loadRootEnv(root);

const TIKHUB = "https://api.tikhub.io";
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const MODEL = "gemini-3.1-flash-lite";
const limitArg = process.argv.find((arg, index) => process.argv[index - 1] === "--limit");
const LIMIT = limitArg == null ? null : Number(limitArg);
if (LIMIT != null && (!Number.isInteger(LIMIT) || LIMIT <= 0)) {
  throw new Error("--limit must be a positive integer.");
}
const RELABEL = process.argv.includes("--relabel");
const RECOMPUTE = process.argv.includes("--recompute");
const CRAWL = process.argv.includes("--crawl");
const WORKERS = 16;
const CATEGORIES = new Set([
  "beauty", "apparel", "home", "food", "toy", "fitness", "kids", "pet", "health", "other",
]);
const SUBCATEGORIES = new Set([
  "skincare", "makeup", "hair", "fragrance", "nails", "outfit", "shoes", "jewelry",
  "furniture", "kitchen", "decor", "supplement", "snack", "electronics", "baby", "cleaning",
]);
const TAGS = new Set([
  "face", "hands", "product", "packaging", "text-overlay", "price", "coupon",
  "outfit", "unboxing", "mirror", "talking", "flat-lay", "before-after",
  "slideshow", "deal-page", "in-store", "faith", "chatgpt", "founder",
  "ugc-style", "hard-sell", "close-up", "full-body", "voiceover-text",
]);
const SUBJECTS = new Set(["face", "hands", "back", "none"]);
const FRAMINGS = new Set(["product", "person", "mixed", "deal_page"]);
const SETTINGS = new Set(["home", "store", "studio", "outdoor", "unknown"]);
const AGES = new Set(["teen", "20s", "30s", "40s_plus", "unknown"]);
const GENDERS = new Set(["woman", "man", "mixed", "unknown"]);
const ROLES = new Set(["founder", "affiliate", "wearer", "unclear"]);
const COMMERCIALS = new Set(["organic", "soft", "hard"]);
const CATALOGS = new Set(["single", "many", "none"]);
const FACE_FEATURES = new Set([
  "round", "oval", "angular", "soft", "defined-jaw", "full-lips",
  "monolid", "double-eyelid", "freckles", "beard", "glasses", "makeup",
]);
const APPEARANCE = new Set([
  "long-hair", "short-hair", "curly", "blonde", "dark-hair",
  "styled", "bare-face", "glam", "casual", "polished",
]);
const ACCOUNT_KINDS = new Set(["person", "faceless", "synthetic", "mixed"]);

function geminiKey() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY;
  const files = [
    resolve(root, "packages/model-arena/.env"),
    resolve(root, "../seedingly_cursor/packages/model-arena/.env"),
  ];
  for (const file of files) {
    if (!existsSync(file)) continue;
    const line = readFileSync(file, "utf8").split("\n").find((item) => item.startsWith("GEMINI_API_KEY="));
    if (!line) continue;
    let key = line.slice("GEMINI_API_KEY=".length).trim();
    if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
      key = key.slice(1, -1);
    }
    if (key) return key;
  }
  throw new Error("Set GEMINI_API_KEY.");
}

function sleep(ms) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

function jsonField(value) {
  if (typeof value === "string" && /^[[{]/.test(value)) {
    try { return JSON.parse(value); } catch { return null; }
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
      if (inner.title || item.keyword) found.push(String(inner.title || item.keyword));
    }
  }
  return found;
}

function looksScore(value) {
  const score = Number(value);
  if (!Number.isInteger(score) || score < 1 || score > 5) return null;
  return score;
}

function wordList(values, allowed, limit) {
  const seen = new Set();
  for (const value of values || []) {
    const text = String(value || "").trim().toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "");
    if (!text || text.length > 32 || !allowed.has(text)) continue;
    seen.add(text);
    if (seen.size >= limit) break;
  }
  return [...seen];
}
function oneOf(value, allowed, fallback) {
  const text = String(value || "").trim();
  return allowed.has(text) ? text : fallback;
}

function median(nums) {
  if (!nums.length) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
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
  throw new Error(String(last.message || last.detail || "TikHub request failed"));
}

async function balance() {
  const payload = await tikhubGet(`${TIKHUB}/api/v1/tikhub/user/get_user_info`);
  const user = payload.user_data || {};
  if (user.balance == null && user.free_credit == null) return null;
  return Number(user.balance || 0) + Number(user.free_credit || 0);
}

async function ensureSchema(prisma) {
  const rows = await prisma.$queryRaw`
    SELECT to_regclass('public.creator_page_videos') AS videos,
           to_regclass('public.creator_page_profiles') AS profiles
  `;
  if (!rows[0]?.videos || !rows[0]?.profiles) {
    throw new Error("creator_page_videos and creator_page_profiles are missing. Run pnpm db:migrate.");
  }
}

function reactionRates(videos) {
  const open = videos.filter((video) => !video.pinned);
  const plays = open.reduce((sum, video) => sum + video.plays, 0);
  const pct = (count) => (plays > 0 ? Math.round((count / plays) * 10000) / 100 : 0);
  return {
    engagement: pct(open.reduce((sum, video) => sum + video.likes, 0)),
    commentRate: pct(open.reduce((sum, video) => sum + (video.comments || 0), 0)),
    shareRate: pct(open.reduce((sum, video) => sum + (video.shares || 0), 0)),
  };
}
function playSpread(plays) {
  if (!plays.length) return { min: 0, max: 0, median: 0, std: 0 };
  const mean = plays.reduce((sum, value) => sum + value, 0) / plays.length;
  const variance = plays.reduce((sum, value) => sum + (value - mean) ** 2, 0) / plays.length;
  return {
    min: Math.min(...plays),
    max: Math.max(...plays),
    median: median(plays),
    std: Math.round(Math.sqrt(variance)),
  };
}

const CAPTION_TOPICS = [
  ["maternity", /\b(pregnan\w*|maternity|postpartum|breastfeed\w*|nursing mom|expecting)\b/i],
  ["baby", /\b(baby|babies|toddler|newborn|infant)\b/i],
  ["kids", /\b(kids|children|child)\b/i],
  ["skincare", /\b(skincare|skin care|serum|moisturizer|sunscreen|cleanser)\b/i],
  ["makeup", /\b(makeup|mascara|foundation|lipstick|concealer)\b/i],
  ["hair", /\b(haircare|hair care|shampoo|conditioner|hair oil)\b/i],
  ["fragrance", /\b(perfume|fragrance|cologne)\b/i],
  ["shoes", /\b(shoes|sneakers|boots|heels|sandals)\b/i],
  ["jewelry", /\b(jewelry|necklace|bracelet|earrings|ring)\b/i],
  ["apparel", /\b(ootd|outfit|dress|jeans|sweater|jacket|leggings)\b/i],
  ["kitchen", /\b(kitchen|cookware|air fryer|blender)\b/i],
  ["home", /\b(bedding|comforter|blanket|decor|lamp)\b/i],
  ["pet", /\b(dog|cat|puppy|kitten|pet)\b/i],
  ["fitness", /\b(workout|gym|treadmill|protein)\b/i],
  ["healthcare", /\b(scrubs|nurse|healthcare|hospital)\b/i],
  ["tiktokshop", /\b(tiktokshop|tiktok shop)\b/i],
  ["deal", /\b(sale|deal|discount|coupon|price)\b/i],
];

function parseCaption(caption) {
  const text = String(caption || "");
  const hashtags = [...new Set([...text.matchAll(/#([\p{L}\p{N}_]+)/gu)].map((match) => match[1].toLowerCase()))].slice(0, 20);
  const mentions = [...new Set([...text.matchAll(/@([\p{L}\p{N}._]+)/gu)].map((match) => match[1].toLowerCase()))].slice(0, 10);
  const captionTopics = CAPTION_TOPICS.filter(([, pattern]) => pattern.test(text)).map(([topic]) => topic);
  return { hashtags, mentions, captionTopics };
}

function captionRollup(videos) {
  const open = videos.filter((video) => !video.pinned);
  const topics = new Set();
  const hashtagCount = new Map();
  for (const video of open) {
    const parsed = video.hashtags ? video : { ...video, ...parseCaption(video.caption) };
    for (const topic of parsed.captionTopics || []) topics.add(topic);
    for (const tag of parsed.hashtags || []) hashtagCount.set(tag, (hashtagCount.get(tag) || 0) + 1);
  }
  const captionHashtags = [...hashtagCount.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 12).map(([tag]) => tag);
  return { captionTopics: [...topics], captionHashtags };
}

function videoRow(video) {
  const stats = video.statistics || {};
  const info = video.aigc_info || {};
  const c2pa = video.c2pa_info || {};
  const created = Number(video.create_time || 0);
  const whole = (value) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.round(parsed) : 0;
  };
  const images = video.image_post_info?.images || [];
  const cover = images[0]?.display_image?.url_list?.at(-1)
    || video.video?.cover?.url_list?.at(-1)
    || video.video?.origin_cover?.url_list?.at(-1)
    || "";
  return {
    videoId: String(video.aweme_id || ""),
    pinned: Boolean(video.is_top),
    postedOn: created ? new Date(created * 1000) : null,
    plays: whole(stats.play_count),
    likes: whole(stats.digg_count),
    comments: whole(stats.comment_count),
    shares: whole(stats.share_count),
    collects: whole(stats.collect_count),
    downloads: whole(stats.download_count),
    durationS: whole((video.video?.duration || 0) / 1000),
    aiLabel: whole(info.aigc_label_type),
    createdByAi: Boolean(info.created_by_ai),
    aiSource: String(c2pa.aigc_src || c2pa.first_aigc_src || ""),
    hasShopAnchor: productsOf(video).length > 0,
    products: productsOf(video).slice(0, 1),
    caption: String(video.desc || "").replace(/\s+/g, " ").trim().slice(0, 400),
    ...parseCaption(String(video.desc || "").replace(/\s+/g, " ").trim().slice(0, 400)),
    cover,
  };
}

async function coverPart(url) {
  if (!url) return null;
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) return null;
  const type = (response.headers.get("content-type") || "image/jpeg").split(";")[0];
  if (!type.startsWith("image/")) return null;
  const buf = Buffer.from(await response.arrayBuffer());
  if (buf.length < 800 || buf.length > 1_500_000) return null;
  return { inline_data: { mime_type: type === "image/jpg" ? "image/jpeg" : type, data: buf.toString("base64") } };
}

async function label(key, videos) {
  const shown = videos.filter((video) => !video.pinned).slice(0, 10);
  const withCover = [];
  const parts = [];
  for (const video of shown) {
    if (withCover.length >= 3) break;
    const image = await coverPart(video.cover);
    if (!image) continue;
    withCover.push(video.videoId);
    parts.push(image);
  }
  parts.unshift({
    text: `These are unpinned recent TikTok posts, in order. Cover images follow for video ids ${withCover.join(", ") || "none"}.
Judge only the words and those covers. Leave age, ethnicity, and gender as unknown when no face is visible.
Return only JSON:
{"videos":[{"video_id":"","subject":"face|hands|back|none","framing":"product|person|mixed|deal_page","setting":"home|store|studio|outdoor|unknown","on_screen_text":false}],
"age_band":"teen|20s|30s|40s_plus|unknown","ethnicity":"east_asian|south_asian|southeast_asian|black|white|latino|middle_eastern|mixed|unknown","gender_presentation":"woman|man|mixed|unknown","language":"","role":"founder|affiliate|wearer|unclear","commercial":"organic|soft|hard","catalog":"single|many|none","category":"beauty|apparel|home|food|toy|fitness|kids|pet|health|other","subcategories":[],"tags":[],"looks_score":null,"face_features":[],"appearance":[],"account_kind":"person|faceless|synthetic|mixed"}
category is the single main shelf. subcategories are the product types, from: skincare, makeup, hair, fragrance, nails, outfit, shoes, jewelry, furniture, kitchen, decor, supplement, snack, electronics, baby, cleaning.
tags are the detailed things visible in the covers: face, hands, product, packaging, text-overlay, price, coupon, outfit, unboxing, mirror, talking, flat-lay, before-after, slideshow, deal-page, in-store, faith, chatgpt, founder, ugc-style, hard-sell, close-up, full-body, voiceover-text. Use every tag that is actually visible.
looks_score is how castable the face is against a typical TikTok Shop affiliate, not against celebrities. 3 is a normal presentable creator. Most people are 2 or 3. Use 4 only when the face itself is a reason to cast them. Use 5 rarely, for a face that would stand out in a casting photo. Use 1 when the face is incidental, awkward, or unflattering. If you are unsure between 3 and 4, choose 3. Use null when no face is visible.
face_features, only from a visible face: round, oval, angular, soft, defined-jaw, full-lips, monolid, double-eyelid, freckles, beard, glasses, makeup.
appearance, only from what is visible: long-hair, short-hair, curly, blonde, dark-hair, styled, bare-face, glam, casual, polished.
account_kind is person when a real person is the subject, faceless when the page is products, screenshots, or hands with no person, synthetic when the face or scene looks generated, mixed when a real person and faceless or synthetic posts both appear.
${JSON.stringify(shown.map((video) => ({
  video_id: video.videoId,
  caption: video.caption,
  duration_s: video.durationS,
  plays: video.plays,
  likes: video.likes,
  products: video.products,
  ai_label: video.aiLabel,
  ai_source: video.aiSource,
})))}`,
  });
  let lastError = "gemini request failed";
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${encodeURIComponent(key)}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts }],
          generationConfig: {
            temperature: 0,
            maxOutputTokens: 1200,
            responseMimeType: "application/json",
            // Covers are for shelf and tags, not fine detail. Low resolution is
            // about a quarter of the image tokens. Thinking stays at the floor.
            mediaResolution: "MEDIA_RESOLUTION_LOW",
            thinkingConfig: { thinkingLevel: "MINIMAL" },
          },
        }),
      },
    );
    const body = await response.json().catch(() => ({}));
    if (response.ok) {
      const text = body.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("\n") || "";
      return JSON.parse(firstJson(text));
    }
    lastError = body.error?.message || `gemini ${response.status}`;
    const retry = response.status === 429 || response.status >= 500 || /high demand|try again/i.test(lastError);
    if (!retry || attempt === 3) break;
    await sleep(1000 * (attempt + 1));
  }
  throw new Error(lastError);
}

function firstJson(text) {
  const start = text.indexOf("{");
  if (start < 0) throw new Error("gemini returned no json");
  let depth = 0;
  let quote = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const char = text[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === "\"") quote = false;
      continue;
    }
    if (char === "\"") quote = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  throw new Error("gemini returned incomplete json");
}

function counts(videos, judgment) {
  const byId = new Map((judgment.videos || []).map((video) => [String(video.video_id || ""), video]));
  const open = videos.filter((video) => !video.pinned);
  let face = 0;
  let productOnly = 0;
  for (const video of open) {
    const judged = byId.get(video.videoId) || {};
    video.subject = oneOf(judged.subject, SUBJECTS, video.durationS === 0 && !video.caption ? "none" : "");
    video.framing = oneOf(judged.framing, FRAMINGS, "");
    video.setting = oneOf(judged.setting, SETTINGS, "");
    video.onScreenText = Boolean(judged.on_screen_text);
    if (video.subject === "face") face += 1;
    if (video.framing === "product" || video.framing === "deal_page" || video.subject === "none") productOnly += 1;
  }
  const faceSeen = face > 0;
  const tiktokAi = open.filter((video) => video.aiLabel > 0).length;
  const accountKind = tiktokAi * 2 >= open.length && open.length > 0
    ? "synthetic"
    : !faceSeen
      ? "faceless"
      : oneOf(judgment.account_kind, ACCOUNT_KINDS, "person");
  const plays = open.map((video) => video.plays);
  const spread = playSpread(plays);
  const rates = reactionRates(open);
  const dates = open.map((video) => video.postedOn).filter(Boolean).sort((a, b) => b - a);
  return {
    videosSeen: open.length,
    pinnedSkipped: videos.filter((video) => video.pinned).length,
    faceVideos: face,
    productOnlyVideos: productOnly,
    aiLabeled: open.filter((video) => video.aiLabel > 0).length,
    shopAnchors: open.filter((video) => video.hasShopAnchor).length,
    slideshows: open.filter((video) => video.durationS === 0).length,
    minPlays: spread.min,
    medianPlays: spread.median,
    maxPlays: spread.max,
    stdPlays: spread.std,
    engagement: rates.engagement,
    commentRate: rates.commentRate,
    shareRate: rates.shareRate,
    newestPostOn: dates[0] || null,
    ageBand: faceSeen ? oneOf(judgment.age_band, AGES, "unknown") : "",
    ethnicity: faceSeen ? String(judgment.ethnicity || "unknown").slice(0, 40) : "",
    genderPresentation: faceSeen ? oneOf(judgment.gender_presentation, GENDERS, "unknown") : "",
    language: String(judgment.language || "").slice(0, 40),
    role: oneOf(judgment.role, ROLES, "unclear"),
    commercial: oneOf(judgment.commercial, COMMERCIALS, "organic"),
    catalog: oneOf(judgment.catalog, CATALOGS, "none"),
    category: oneOf(judgment.category, CATEGORIES, "other"),
    subcategories: wordList(judgment.subcategories, SUBCATEGORIES, 4),
    tags: wordList(judgment.tags, TAGS, 12),
    looksScore: faceSeen ? looksScore(judgment.looks_score) : null,
    faceFeatures: faceSeen ? wordList(judgment.face_features, FACE_FEATURES, 6) : [],
    appearance: faceSeen ? wordList(judgment.appearance, APPEARANCE, 6) : [],
    accountKind,
  };
}

async function saveVideos(prisma, creatorId, videos) {
  if (!videos.length) return;
  const values = Prisma.join(videos.map((video) => Prisma.sql`(
    ${creatorId}, ${video.videoId}, ${video.pinned}, ${video.pageIndex ?? null}, ${video.postedOn},
    ${video.plays}, ${video.likes}, ${video.comments}, ${video.shares},
    ${video.collects || 0}, ${video.downloads || 0},
    ${video.durationS}, ${video.aiLabel}, ${Boolean(video.createdByAi)}, ${video.aiSource || ""},
    ${video.hasShopAnchor}, ${Boolean(video.onScreenText)},
    ${video.caption}, ${video.hashtags || []}, ${video.mentions || []}, ${video.captionTopics || []},
    ${video.subject || ""}, ${video.framing || ""}, ${video.setting || ""}
  )`));
  await prisma.$executeRaw`
    INSERT INTO creator_page_videos (
      creator_id, video_id, pinned, page_index, posted_on, plays, likes, comments, shares,
      collects, downloads, duration_s, ai_label, created_by_ai, ai_source,
      has_shop_anchor, on_screen_text, caption, hashtags, mentions, caption_topics,
      subject, framing, setting
    )
    VALUES ${values}
    ON CONFLICT (creator_id, video_id) DO UPDATE SET
      page_index = EXCLUDED.page_index,
      posted_on = EXCLUDED.posted_on,
      plays = EXCLUDED.plays,
      likes = EXCLUDED.likes,
      comments = EXCLUDED.comments,
      shares = EXCLUDED.shares,
      collects = EXCLUDED.collects,
      downloads = EXCLUDED.downloads,
      ai_label = EXCLUDED.ai_label,
      created_by_ai = EXCLUDED.created_by_ai,
      ai_source = EXCLUDED.ai_source,
      caption = EXCLUDED.caption,
      hashtags = EXCLUDED.hashtags,
      mentions = EXCLUDED.mentions,
      caption_topics = EXCLUDED.caption_topics,
      subject = EXCLUDED.subject,
      framing = EXCLUDED.framing,
      setting = EXCLUDED.setting,
      on_screen_text = EXCLUDED.on_screen_text
  `;
}

async function saveProfile(prisma, creatorId, summary, labeled) {
  await prisma.$executeRaw`
    INSERT INTO creator_page_profiles (
      creator_id, videos_seen, pinned_skipped, face_videos, product_only_videos,
      ai_labeled, shop_anchors, slideshows, min_plays, median_plays, max_plays, std_plays,
      engagement, comment_rate, share_rate,
      newest_post_on, age_band, ethnicity, gender_presentation, language, role,
      commercial, catalog, category, subcategories, tags, caption_topics, caption_hashtags,
      looks_score, face_features, appearance, account_kind,
      model, pulled_at, labeled_at
    )
    VALUES (
      ${creatorId}, ${summary.videosSeen}, ${summary.pinnedSkipped}, ${summary.faceVideos},
      ${summary.productOnlyVideos}, ${summary.aiLabeled}, ${summary.shopAnchors}, ${summary.slideshows},
      ${summary.minPlays}, ${summary.medianPlays}, ${summary.maxPlays}, ${summary.stdPlays},
      ${summary.engagement}, ${summary.commentRate}, ${summary.shareRate}, ${summary.newestPostOn},
      ${summary.ageBand}, ${summary.ethnicity}, ${summary.genderPresentation}, ${summary.language},
      ${summary.role}, ${summary.commercial}, ${summary.catalog}, ${summary.category}, ${summary.subcategories}, ${summary.tags},
      ${summary.captionTopics || []}, ${summary.captionHashtags || []},
      ${summary.looksScore}, ${summary.faceFeatures}, ${summary.appearance}, ${summary.accountKind},
      ${labeled ? MODEL : ""}, NOW(), ${labeled ? new Date() : null}
    )
    ON CONFLICT (creator_id) DO UPDATE SET
      videos_seen = EXCLUDED.videos_seen,
      pinned_skipped = EXCLUDED.pinned_skipped,
      face_videos = EXCLUDED.face_videos,
      product_only_videos = EXCLUDED.product_only_videos,
      ai_labeled = EXCLUDED.ai_labeled,
      shop_anchors = EXCLUDED.shop_anchors,
      slideshows = EXCLUDED.slideshows,
      min_plays = EXCLUDED.min_plays,
      median_plays = EXCLUDED.median_plays,
      max_plays = EXCLUDED.max_plays,
      std_plays = EXCLUDED.std_plays,
      engagement = EXCLUDED.engagement,
      comment_rate = EXCLUDED.comment_rate,
      share_rate = EXCLUDED.share_rate,
      newest_post_on = EXCLUDED.newest_post_on,
      age_band = EXCLUDED.age_band,
      ethnicity = EXCLUDED.ethnicity,
      gender_presentation = EXCLUDED.gender_presentation,
      language = EXCLUDED.language,
      role = EXCLUDED.role,
      commercial = EXCLUDED.commercial,
      catalog = EXCLUDED.catalog,
      category = EXCLUDED.category,
      subcategories = EXCLUDED.subcategories,
      tags = EXCLUDED.tags,
      caption_topics = EXCLUDED.caption_topics,
      caption_hashtags = EXCLUDED.caption_hashtags,
      looks_score = EXCLUDED.looks_score,
      face_features = EXCLUDED.face_features,
      appearance = EXCLUDED.appearance,
      account_kind = EXCLUDED.account_kind,
      model = EXCLUDED.model,
      labeled_at = EXCLUDED.labeled_at
  `;
}

async function pullOne(prisma, person) {
  const payload = await tikhubGet(
    `${TIKHUB}/api/v1/tiktok/app/v3/fetch_user_post_videos?${new URLSearchParams({
      unique_id: person.username,
      count: "20",
      max_cursor: "0",
      sort_type: "0",
    })}`,
  );
  const list = payload.data?.aweme_list || [];
  const videos = [];
  const seen = new Set();
  for (const video of list) {
    const row = videoRow(video);
    if (!row.videoId || seen.has(row.videoId)) continue;
    seen.add(row.videoId);
    row.pageIndex = videos.length;
    videos.push(row);
  }
  await saveVideos(prisma, person.creator_id, videos);
  const open = videos.filter((video) => !video.pinned);
  const spread = playSpread(open.map((video) => video.plays));
  await saveProfile(prisma, person.creator_id, {
    videosSeen: open.length,
    pinnedSkipped: videos.length - open.length,
    faceVideos: 0,
    productOnlyVideos: 0,
    aiLabeled: open.filter((video) => video.aiLabel > 0).length,
    shopAnchors: open.filter((video) => video.hasShopAnchor).length,
    slideshows: open.filter((video) => video.durationS === 0).length,
    minPlays: spread.min,
    medianPlays: spread.median,
    maxPlays: spread.max,
    stdPlays: spread.std,
    ...reactionRates(open),
    newestPostOn: open.map((video) => video.postedOn).filter(Boolean).sort((a, b) => b - a)[0] || null,
    ageBand: "",
    ethnicity: "",
    genderPresentation: "",
    language: "",
    role: "",
    commercial: "",
    catalog: "",
    category: "",
    subcategories: [],
    tags: [],
    ...captionRollup(videos),
    looksScore: null,
    faceFeatures: [],
    appearance: [],
    accountKind: "",
  }, false);
  return videos;
}

async function labelOne(prisma, key, person, videos) {
  if (!videos.some((video) => !video.pinned)) {
    await prisma.$executeRaw`
      UPDATE creator_page_profiles SET labeled_at = NOW(), model = ${MODEL} WHERE creator_id = ${person.creator_id}
    `;
    return;
  }
  const judgment = await label(key, videos);
  const summary = { ...counts(videos, judgment), ...captionRollup(videos) };
  await saveVideos(prisma, person.creator_id, videos);
  await saveProfile(prisma, person.creator_id, summary, true);
}

async function storedVideos(prisma, creatorId) {
  const rows = await prisma.$queryRaw`
    SELECT video_id, pinned, page_index, posted_on, plays, likes, comments, shares, collects, downloads,
           duration_s, ai_label, created_by_ai, ai_source, has_shop_anchor, caption
    FROM creator_page_videos
    WHERE creator_id = ${creatorId}
  `;
  return rows.map((row) => ({
    videoId: row.video_id,
    pinned: row.pinned,
    pageIndex: row.page_index,
    postedOn: row.posted_on,
    plays: Number(row.plays),
    likes: Number(row.likes),
    comments: Number(row.comments),
    shares: Number(row.shares),
    collects: Number(row.collects || 0),
    downloads: Number(row.downloads || 0),
    durationS: row.duration_s,
    aiLabel: row.ai_label,
    createdByAi: Boolean(row.created_by_ai),
    aiSource: row.ai_source || "",
    hasShopAnchor: row.has_shop_anchor,
    products: [],
    caption: row.caption,
    ...parseCaption(row.caption),
    cover: "",
  }));
}

async function pool(items, worker) {
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(WORKERS, items.length) }, run));
}

const url = databaseUrl();
const target = targetOf(url);
if (!target.local) throw new Error(`Refusing ${target.label}. This script writes only to localhost.`);
const prisma = new PrismaClient({ datasources: { db: { url } } });
await ensureSchema(prisma);
if (RECOMPUTE) {
  const updated = await prisma.$executeRaw`
    UPDATE creator_page_profiles AS p
    SET engagement = COALESCE(ROUND((100.0 * s.likes / NULLIF(s.plays, 0))::numeric, 2), 0),
        comment_rate = COALESCE(ROUND((100.0 * s.comments / NULLIF(s.plays, 0))::numeric, 2), 0),
        share_rate = COALESCE(ROUND((100.0 * s.shares / NULLIF(s.plays, 0))::numeric, 2), 0)
    FROM (
      SELECT creator_id,
             SUM(plays) AS plays,
             SUM(likes) AS likes,
             SUM(comments) AS comments,
             SUM(shares) AS shares
      FROM creator_page_videos
      WHERE pinned = FALSE
      GROUP BY creator_id
    ) AS s
    WHERE s.creator_id = p.creator_id
  `;
  console.log(`recomputed engagement on ${updated} profiles, no API calls`);
  await prisma.$disconnect();
  process.exit(0);
}
const credits = await balance();
console.log(`target ${target.label} ${LIMIT == null ? "all remaining" : `limit ${LIMIT}`} tikhub $${credits ?? "unknown"}`);
if (credits != null && credits < 1.5) throw new Error(`TikHub balance $${credits} is below $1.50.`);
const key = geminiKey();

const people = CRAWL
  ? await prisma.$queryRaw`
      SELECT COALESCE(k.creator_id, a.username) AS creator_id, a.username, p.labeled_at
      FROM tiktok_accounts a
      LEFT JOIN tiktok_kalodata_creators k ON lower(k.username) = lower(a.username)
      LEFT JOIN creator_page_profiles p ON p.creator_id = COALESCE(k.creator_id, a.username)
      WHERE a.email IS NOT NULL AND a.email <> ''
        AND (${RELABEL} OR p.creator_id IS NULL OR p.labeled_at IS NULL)
      ORDER BY a.followers DESC NULLS LAST, a.username
      ${LIMIT == null ? Prisma.empty : Prisma.sql`LIMIT ${LIMIT}`}
    `
  : await prisma.$queryRaw`
      SELECT c.creator_id, c.username, p.labeled_at
      FROM tiktok_kalodata_creators c
      JOIN tiktok_kalodata_creator_categories cat
        ON cat.creator_id = c.creator_id AND cat.category_id = '601450'
      LEFT JOIN creator_page_profiles p ON p.creator_id = c.creator_id
      WHERE c.email IS NOT NULL AND c.email <> ''
        AND (${RELABEL} OR p.creator_id IS NULL OR p.labeled_at IS NULL)
      ORDER BY c.revenue DESC NULLS LAST, c.creator_id
      ${LIMIT == null ? Prisma.empty : Prisma.sql`LIMIT ${LIMIT}`}
    `;
console.log(`pending ${people.length}`);

let done = 0;
let failed = 0;
await pool(people, async (person) => {
  try {
    const videos = await pullOne(prisma, person);
    await labelOne(prisma, key, person, videos);
    done += 1;
  } catch (err) {
    failed += 1;
    console.error(`@${person.username} ${err.message}`);
  }
  if ((done + failed) % 25 === 0) console.log(`progress ${done + failed}/${people.length} labeled ${done} failed ${failed}`);
});
console.log(`finished labeled ${done} failed ${failed} of ${people.length}`);
await prisma.$disconnect();
