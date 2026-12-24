#!/usr/bin/env node
/**
 * Local enrichment pipeline board. http://127.0.0.1:8792
 * Reads Kaviar DATABASE_URL and draws crawl, Kalodata, TikHub, and page-tag
 * progress. It does not call paid APIs or write to the database.
 */
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { loadRootEnv, targetOf } from "./ingest-db.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
loadRootEnv(root);

const HOST = "127.0.0.1";
const PORT = Number(process.env.ENRICHMENT_BOARD_PORT || 8792);
const PARSE_VERSION = 1;

function databaseUrl() {
  if (!process.env.CRAWL_DATABASE_URL) throw new Error("CRAWL_DATABASE_URL is unset.");
  return process.env.CRAWL_DATABASE_URL;
}

const url = databaseUrl();
const target = targetOf(url);
if (!target.local) {
  console.error(`Refusing a non-local database: ${target.label}`);
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: url, max: 6, statement_timeout: 12000 });
let cache = { at: 0, body: null };
let inflight = null;

function n(row, key) {
  return Number(row?.[key] ?? 0);
}

function stage({ id, title, source, done, pending, total, note, command }) {
  const denom = total || done + pending;
  const pct = denom > 0 ? Math.round((done / denom) * 1000) / 10 : 0;
  const state = pending > 0 ? (done > 0 ? "partial" : "waiting") : done > 0 ? "done" : "empty";
  return { id, title, source, done, pending, total: denom, pct, state, note, command };
}

async function one(sql, params = []) {
  return (await pool.query(sql, params)).rows[0];
}

async function snapshot() {
  try {
    const [crawl, creators, categories, profiles, forecasts, video, pages] = await Promise.all([
      one(`
        SELECT
          count(*)::int AS accounts,
          count(*) FILTER (WHERE email IS NOT NULL AND btrim(email) <> '')::int AS with_email,
          count(*) FILTER (WHERE bio_enriched_at IS NOT NULL)::int AS bio_done,
          count(*) FILTER (WHERE coalesce(metro,'') = '' AND bio_enriched_at IS NULL AND length(coalesce(bio,'')) > 0)::int AS bio_pending,
          count(*) FILTER (WHERE coalesce(metro,'') <> '')::int AS with_metro
        FROM tiktok_accounts
      `),
      one(`
        SELECT
          count(*)::int AS creators,
          count(*) FILTER (WHERE email IS NOT NULL AND btrim(email) <> '')::int AS with_email,
          count(*) FILTER (WHERE username <> '')::int AS with_username
        FROM tiktok_kalodata_creators
      `),
      one(`SELECT count(DISTINCT creator_id)::int AS with_category FROM tiktok_kalodata_creator_categories`),
      one(`
        SELECT
          count(*)::int AS profiles,
          count(*) FILTER (WHERE email IS NOT NULL AND btrim(email) <> '')::int AS profile_email
        FROM tiktok_tikhub_profiles
      `),
      one(`
        SELECT
          (SELECT count(*)::int FROM tiktok_kalodata_creator_forecasts) AS forecasts,
          (SELECT count(DISTINCT creator_id)::int FROM tiktok_kalodata_creator_categories WHERE category_id = '601450') AS beauty
      `),
      one(`
        SELECT
          (SELECT count(*)::int FROM tiktok_kalodata_video_pulls) AS pulls,
          (SELECT count(*)::int FROM tiktok_kalodata_videos) AS videos,
          (SELECT count(*)::int FROM tiktok_kalodata_video_enrich) AS enrich_queue,
          (SELECT count(DISTINCT video_id)::int FROM tiktok_kalodata_video_ones WHERE parse_version >= $1) AS video_ones,
          (SELECT count(*)::int FROM tiktok_shop_products) AS shop_products,
          (SELECT count(*)::int FROM tiktok_kalodata_product_pulls) AS product_pulls,
          (SELECT count(*)::int FROM tiktok_kalodata_creator_products) AS creator_products
      `, [PARSE_VERSION]),
      one(`
        SELECT
          count(*)::int AS beauty_email,
          count(p.creator_id)::int AS pulled,
          count(*) FILTER (WHERE p.labeled_at IS NOT NULL)::int AS labeled
        FROM tiktok_kalodata_creators c
        JOIN tiktok_kalodata_creator_categories cat
          ON cat.creator_id = c.creator_id AND cat.category_id = '601450'
        LEFT JOIN creator_page_profiles p ON p.creator_id = c.creator_id
        WHERE c.email IS NOT NULL AND c.email <> ''
      `),
    ]);
    const kalo = {
      ...creators,
      ...categories,
      ...profiles,
      ...forecasts,
      category_pending: Math.max(0, n(creators, "creators") - n(categories, "with_category")),
      email_pending: Math.max(0, n(creators, "with_username") - n(profiles, "profiles")),
    };
    video.video_pending = Math.max(0, n(video, "enrich_queue") - n(video, "video_ones"));
    video.product_pending = 0;
    pages.pending = Math.max(0, n(pages, "beauty_email") - n(pages, "labeled"));


    const lanes = [
      {
        id: "crawl",
        title: "크롤 계정",
        blurb: "팔로잉 크롤로 모은 TikTok 계정. 위치와 토픽은 bio를 읽어 채웁니다.",
        nodes: [
          stage({
            id: "crawl-accounts",
            title: "계정 수집",
            source: "tiktok_accounts",
            done: n(crawl, "accounts"),
            pending: 0,
            total: n(crawl, "accounts"),
            note: `이메일 ${n(crawl, "with_email").toLocaleString("en-US")} · metro ${n(crawl, "with_metro").toLocaleString("en-US")}`,
            command: "로컬 그래프 http://127.0.0.1:8791",
          }),
          stage({
            id: "crawl-bio",
            title: "Bio 위치·토픽",
            source: "bio_enriched_at",
            done: n(crawl, "bio_done"),
            pending: n(crawl, "bio_pending"),
            total: n(crawl, "bio_done") + n(crawl, "bio_pending"),
            note: "metro가 비어 있고 bio가 있는 계정만 대기",
            command: "python -m ascent.graph enrich-location",
          }),
        ],
      },
      {
        id: "kalodata",
        title: "Kalodata 디렉터리",
        blurb: "US 크리에이터 목록을 받은 뒤 카테고리, TikHub 이메일, 예측을 붙입니다.",
        nodes: [
          stage({
            id: "kalo-creators",
            title: "크리에이터 목록",
            source: "tiktok_kalodata_creators",
            done: n(kalo, "creators"),
            pending: 0,
            total: n(kalo, "creators"),
            note: `Kalodata 이메일 ${n(kalo, "with_email").toLocaleString("en-US")}`,
            command: "node scripts/load-kalodata-directory.mjs --yes --ci",
          }),
          stage({
            id: "kalo-categories",
            title: "카테고리",
            source: "tiktok_kalodata_creator_categories",
            done: n(kalo, "with_category"),
            pending: n(kalo, "category_pending"),
            total: n(kalo, "creators"),
            note: "카테고리가 하나도 없는 크리에이터",
            command: "node scripts/kalodata_fill_rest_categories.mjs",
          }),
          stage({
            id: "kalo-emails",
            title: "TikHub 이메일",
            source: "tiktok_tikhub_profiles",
            done: n(kalo, "profiles"),
            pending: n(kalo, "email_pending"),
            total: n(kalo, "profiles") + n(kalo, "email_pending"),
            note: `프로필에서 이메일 ${n(kalo, "profile_email").toLocaleString("en-US")}`,
            command: "node scripts/tikhub_profile_emails.mjs",
          }),
          stage({
            id: "kalo-forecast",
            title: "응답 예측",
            source: "tiktok_kalodata_creator_forecasts",
            done: n(kalo, "forecasts"),
            pending: Math.max(0, n(kalo, "beauty") - n(kalo, "forecasts")),
            total: Math.max(n(kalo, "forecasts"), n(kalo, "beauty")),
            note: "Beauty 카테고리 기준 예측 행",
            command: "npm run forecasts:fill",
          }),
        ],
      },
      {
        id: "video",
        title: "영상 · 상품",
        blurb: "레벨별 샘플 영상의 GMV를 보고, $100 이상 영상의 상품과 단가를 채웁니다.",
        nodes: [
          stage({
            id: "video-sample",
            title: "영상 샘플",
            source: "tiktok_kalodata_videos",
            done: n(video, "videos"),
            pending: 0,
            total: n(video, "videos"),
            note: `크리에이터 pull ${n(video, "pulls").toLocaleString("en-US")}`,
            command: "node scripts/kalodata_creator_video_pipeline.mjs --creators",
          }),
          stage({
            id: "video-enrich",
            title: "Enrich 큐",
            source: "tiktok_kalodata_video_enrich",
            done: n(video, "enrich_queue"),
            pending: 0,
            total: n(video, "enrich_queue"),
            note: "30일 매출 $100 이상 영상",
            command: "node scripts/kalodata_video_enrich_queue.mjs",
          }),
          stage({
            id: "video-ones",
            title: "TikHub 영상",
            source: "tiktok_kalodata_video_ones",
            done: n(video, "video_ones"),
            pending: n(video, "video_pending"),
            total: n(video, "enrich_queue"),
            note: "영상에서 상품 id를 읽음",
            command: "node scripts/kalodata_video_ones.mjs",
          }),
          stage({
            id: "video-products",
            title: "상품 상세",
            source: "tiktok_shop_products",
            done: n(video, "shop_products"),
            pending: n(video, "product_pending"),
            total: n(video, "shop_products") + n(video, "product_pending"),
            note: "가격, 판매, 평점",
            command: "node scripts/tiktok_shop_products.mjs",
          }),
          stage({
            id: "video-payouts",
            title: "커미션·단가",
            source: "tiktok_kalodata_creator_products",
            done: n(video, "product_pulls"),
            pending: 0,
            total: n(video, "product_pulls"),
            note: `상품 행 ${n(video, "creator_products").toLocaleString("en-US")}`,
            command: "node scripts/kalodata_product_rank.mjs",
          }),
        ],
      },
      {
        id: "pages",
        title: "페이지 라벨",
        blurb: "Beauty이면서 이메일이 있는 크리에이터의 최근 커버를 Gemini가 읽습니다.",
        nodes: [
          stage({
            id: "page-pull",
            title: "최근 영상",
            source: "creator_page_profiles",
            done: n(pages, "pulled"),
            pending: Math.max(0, n(pages, "beauty_email") - n(pages, "pulled")),
            total: n(pages, "beauty_email"),
            note: `대상 Beauty+이메일 ${n(pages, "beauty_email").toLocaleString("en-US")}`,
            command: "node scripts/creator-page-tags.mjs",
          }),
          stage({
            id: "page-label",
            title: "Gemini 라벨",
            source: "labeled_at",
            done: n(pages, "labeled"),
            pending: n(pages, "pending"),
            total: n(pages, "beauty_email"),
            note: "커버 세 장으로 카테고리·태그",
            command: "node scripts/creator-page-tags.mjs",
          }),
        ],
      },
    ];

    const pending = lanes.flatMap((lane) => lane.nodes).reduce((sum, node) => sum + node.pending, 0);
    return {
      at: new Date().toISOString(),
      database: target.label,
      pending,
      lanes,
    };
  } catch (error) {
    throw error;
  }
}

async function status() {
  if (cache.body && Date.now() - cache.at < 10000) return cache.body;
  if (!inflight) {
    inflight = snapshot()
      .then((body) => {
        cache = { at: Date.now(), body };
        return body;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

const PAGE = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Enrichment pipeline</title>
<style>
  :root { color-scheme: light; --ink:#1c1c1a; --muted:#6b6b66; --line:#e4e2db; --bg:#f4f3ef; --card:#fff; --done:#1f7a4d; --wait:#9a5b12; --idle:#8a8880; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink); font: 14px/1.45 "Instrument Sans", Pretendard, system-ui, sans-serif; }
  header { position: sticky; top: 0; z-index: 2; background: rgba(244,243,239,.92); backdrop-filter: blur(10px); border-bottom: 1px solid var(--line); }
  header .wrap, main { max-width: 1180px; margin: 0 auto; padding: 18px 22px; }
  h1 { margin: 0; font-size: 22px; letter-spacing: -0.03em; }
  .sub { color: var(--muted); margin-top: 4px; }
  .stats { display: flex; gap: 18px; margin-top: 12px; flex-wrap: wrap; }
  .stat b { display: block; font-size: 20px; font-variant-numeric: tabular-nums; }
  .stat span { color: var(--muted); font-size: 12px; }
  section { background: var(--card); border: 1px solid var(--line); border-radius: 18px; padding: 18px; margin: 0 0 16px; }
  section h2 { margin: 0 0 4px; font-size: 16px; }
  section p { margin: 0 0 16px; color: var(--muted); }
  .flow { display: flex; gap: 10px; overflow-x: auto; padding-bottom: 6px; align-items: stretch; }
  .node { min-width: 176px; flex: 1 0 176px; border: 1px solid var(--line); border-radius: 14px; padding: 12px; background: #fbfbf9; cursor: pointer; }
  .node.on { outline: 2px solid #1c1c1a; }
  .kicker { font-size: 11px; color: var(--muted); word-break: break-all; }
  .node h3 { margin: 4px 0 10px; font-size: 15px; }
  .bar { height: 7px; background: #eceae3; border-radius: 99px; overflow: hidden; }
  .bar i { display: block; height: 100%; background: var(--done); }
  .node.partial .bar i { background: #c9842a; }
  .node.waiting .bar i, .node.empty .bar i { background: var(--idle); }
  .nums { display: flex; justify-content: space-between; margin-top: 8px; font-variant-numeric: tabular-nums; font-size: 12px; }
  .arrow { align-self: center; color: #b0aea6; font-size: 18px; flex: 0 0 auto; }
  .pill { display: inline-block; margin-top: 8px; font-size: 11px; padding: 2px 7px; border-radius: 99px; background: #eeeae2; }
  .node.done .pill { background: #e5f4eb; color: var(--done); }
  .node.partial .pill, .node.waiting .pill { background: #f8edd9; color: var(--wait); }
  aside { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--line); color: var(--muted); }
  aside code { color: var(--ink); font-size: 12px; }
  .err { color: #9b2c2c; }
</style>
</head>
<body>
<header>
  <div class="wrap">
    <h1>Enrichment pipeline</h1>
    <div class="sub" id="meta">로컬 DB를 읽는 중</div>
    <div class="stats">
      <div class="stat"><b id="pending">–</b><span>남은 작업</span></div>
      <div class="stat"><b id="lanes">4</b><span>파이프라인</span></div>
      <div class="stat"><b id="when">–</b><span>마지막 조회</span></div>
    </div>
  </div>
</header>
<main id="app"><p class="sub">불러오는 중</p></main>
<script>
const state = { data: null, selected: null };
const fmt = (n) => Number(n || 0).toLocaleString("en-US");
function pill(node) {
  if (node.state === "done") return "완료";
  if (node.state === "partial") return "진행 중";
  if (node.state === "waiting") return "대기";
  return "비어 있음";
}
function paint() {
  const data = state.data;
  if (!data) return;
  document.getElementById("meta").textContent = data.database + " · 읽기 전용";
  document.getElementById("pending").textContent = fmt(data.pending);
  document.getElementById("when").textContent = new Date(data.at).toLocaleTimeString("ko-KR");
  const app = document.getElementById("app");
  app.innerHTML = data.lanes.map((lane) => {
    const nodes = lane.nodes.map((node, i) => {
      const arrow = i < lane.nodes.length - 1 ? '<div class="arrow">→</div>' : "";
      return '<article class="node ' + node.state + (state.selected === node.id ? " on" : "") + '" data-id="' + node.id + '">' +
        '<div class="kicker">' + node.source + "</div>" +
        "<h3>" + node.title + "</h3>" +
        '<div class="bar"><i style="width:' + node.pct + '%"></i></div>' +
        '<div class="nums"><span>완료 ' + fmt(node.done) + "</span><span>남음 " + fmt(node.pending) + "</span></div>" +
        '<div class="pill">' + pill(node) + " · " + node.pct + "%</div>" +
        "</article>" + arrow;
    }).join("");
    const selected = lane.nodes.find((node) => node.id === state.selected);
    const detail = selected
      ? "<aside><b>" + selected.title + "</b> · " + selected.note + "<br /><code>" + selected.command + "</code></aside>"
      : "<aside>단계를 누르면 남은 일과 실행 명령이 보입니다. 이 화면은 조회만 합니다.</aside>";
    return "<section><h2>" + lane.title + "</h2><p>" + lane.blurb + '</p><div class="flow">' + nodes + "</div>" + detail + "</section>";
  }).join("");
  app.querySelectorAll(".node").forEach((el) => {
    el.onclick = () => { state.selected = el.dataset.id; paint(); };
  });
}
async function refresh() {
  try {
    const res = await fetch("/api/status");
    if (!res.ok) throw new Error("status " + res.status);
    state.data = await res.json();
    paint();
  } catch (err) {
    document.getElementById("app").innerHTML = '<p class="err">상태를 읽지 못했습니다.</p>';
  }
}
refresh();
setInterval(refresh, 8000);
</script>
</body>
</html>`;

const server = createServer(async (req, res) => {
  try {
    if (req.url === "/api/status") {
      const body = await status();
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
      return;
    }
    if (req.url === "/" || req.url === "/index.html") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      res.end(PAGE);
      return;
    }
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not found");
  } catch (error) {
    res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: error instanceof Error ? error.message : "failed" }));
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Enrichment board http://${HOST}:${PORT}`);
  console.log(`database ${target.label}`);
});
