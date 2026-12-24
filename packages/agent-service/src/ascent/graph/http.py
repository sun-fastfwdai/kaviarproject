"""Control service for the TikTok creator graph.

    python -m ascent.graph.http

Listens on 127.0.0.1:8791 locally. On Railway (``RAILWAY_ENVIRONMENT``), the
process binds 0.0.0.0 and ``GRAPH_CONTROL_TOKEN`` is required. That token is
the login password: a correct login sets an HttpOnly session cookie. API
calls also accept ``Authorization: Bearer <token>``. ``/healthz`` stays open.

Start chains crawl sessions until Stop, TikHub quota is gone, or no UGC
candidates remain. Stop finishes the page already in flight.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import logging
import os
import time
from pathlib import Path
from typing import Any, Awaitable, Callable

from aiohttp import web

from ..agent.llm import make_llm
from ..config import crawl_database_url
from .__main__ import _graph_config, _load_dotenv, _picker, _tikhub_key
from .agent import run_graph_agent
from .memo import read_memo
from .scheduler import run_graph_scheduler
from .service import DEFAULT_MAX_REQUESTS, MAX_REQUESTS_CAP, CrawlDirector, CrawlFleet
from .store import PgGraphStore
from .tikhub import TikHubClient

__all__ = ["build_app", "main"]

logger = logging.getLogger("ascent.graph.http")

Board = Callable[[bool], Awaitable[dict[str, Any]]]
QUOTA_TTL_S = 60.0
SESSION_COOKIE = "graph_session"
_SEAL = b"ascent-graph-control-v1"
_SESSION_MAX_AGE = 14 * 24 * 3600

PAGE = r"""<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Creator crawl</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0; background: #f6f6f4; color: #1c1c1a;
    font: 14px/1.5 "Instrument Sans", Pretendard, system-ui, sans-serif;
  }
  main { max-width: 880px; margin: 0 auto; padding: 32px 24px 64px; }
  h1 { font-weight: 560; font-size: 22px; margin: 0 0 8px; letter-spacing: -0.02em; }
  p.lead { margin: 0 0 24px; color: #595969; font-size: 13px; line-height: 1.6; }
  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  button, input {
    height: 36px; border-radius: 8px; border: 1px solid #d9d9d4;
    background: #fff; font: inherit; padding: 0 12px;
  }
  button { cursor: pointer; }
  button.primary { background: #1c1c1a; color: #fff; border-color: #1c1c1a; }
  button:disabled { opacity: 0.45; cursor: default; }
  label.field { display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: #595969; }
  .stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 20px 0; }
  #slice.stats { grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); margin-top: 0; }
  .stat { background: #fff; border: 1px solid #e4e4df; border-radius: 12px; padding: 14px 16px; }
  .stat b { display: block; font-size: 22px; font-weight: 560; font-variant-numeric: tabular-nums; }
  .stat span { font-size: 11px; color: #595969; }
  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
  .tabs { display: flex; gap: 8px; flex-wrap: wrap; }
  .tabs + .tabs { margin-top: 8px; }
  .tabs button.on { background: #1c1c1a; color: #fff; border-color: #1c1c1a; }
  .slice-note { margin: 12px 0; }
  #metro-wrap { margin-top: 16px; }
  .meter { height: 8px; background: #f3f3f0; border-radius: 99px; min-width: 72px; }
  .meter > div { height: 8px; background: #1c1c1a; border-radius: 99px; }
  section { margin-top: 20px; }
  h2 { font-size: 15px; margin: 0 0 10px; }
  .plat-row { margin-bottom: 8px; }
  .plat-name { font-size: 14px; color: #1c1c1a; display: flex; align-items: center; gap: 8px; min-width: 120px; }
  .nowline { font-size: 13px; color: #595969; }
  .log-block { margin-bottom: 12px; }
  .log-block p { margin: 0 0 8px; }
  pre {
    margin: 0; background: #fff; border: 1px solid #e4e4df; border-radius: 12px;
    padding: 14px 16px; min-height: 220px; max-height: 420px; overflow: auto;
    font: 12px/1.55 ui-monospace, "SF Mono", Menlo, monospace; white-space: pre-wrap;
  }
  #memo { min-height: 0; max-height: 320px; }
  table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid #e4e4df; border-radius: 12px; overflow: hidden; }
  th, td { text-align: left; padding: 8px 12px; font-size: 13px; border-bottom: 1px solid #eee; }
  th { font-size: 11px; color: #595969; font-weight: 500; background: #f3f3f0; }
  .pill { font-size: 12px; padding: 2px 8px; border-radius: 999px; background: #eee; }
  .pill.run { background: #e5f4ea; color: #0d6b32; }
  .pill.stop { background: #f8ecd4; color: #7a4e00; }
  .err { color: #9b1c1c; font-size: 13px; margin-top: 8px; }
  @media (max-width: 720px) { .stats { grid-template-columns: repeat(2, 1fr); } }
</style>
</head>
<body>
<main>
  <h1>Creator crawl</h1>
  <p class="lead">플랫폼을 고르면 그 크롤만 시작합니다. 두 플랫폼을 같이 고르면 동시에 돕니다. 중지는 그 플랫폼의 지금 페이지가 커밋된 뒤에 멈춥니다. 지금은 TikTok 크롤러만 있습니다.</p>
  <div id="platforms">
    <div class="row plat-row">
      <label class="plat-name"><input class="plat" type="checkbox" value="tiktok" checked style="height:auto" /> TikTok</label>
      <span id="phase-tiktok" class="pill">idle</span>
      <button type="button" class="stop-one" data-platform="tiktok" disabled>중지</button>
      <span id="now-tiktok" class="nowline"></span>
    </div>
    <div class="row plat-row">
      <label class="plat-name"><input class="plat" type="checkbox" value="instagram" style="height:auto" /> Instagram</label>
      <span id="phase-instagram" class="pill">크롤러 없음</span>
      <button type="button" class="stop-one" data-platform="instagram" disabled>중지</button>
      <span id="now-instagram" class="nowline"></span>
    </div>
    <div class="row plat-row">
      <label class="plat-name"><input class="plat" type="checkbox" value="youtube" style="height:auto" /> YouTube</label>
      <span id="phase-youtube" class="pill">크롤러 없음</span>
      <button type="button" class="stop-one" data-platform="youtube" disabled>중지</button>
      <span id="now-youtube" class="nowline"></span>
    </div>
  </div>
  <div class="row" style="margin-top:8px">
    <button id="start" class="primary" type="button">시작</button>
    <label class="field">세션 예산
      <input id="budget" type="number" min="1" max="5000" value="200" />
    </label>
    <label class="field" style="flex-direction:row;align-items:center;gap:8px;margin-top:18px">
      <input id="continuous" type="checkbox" checked style="height:auto" />
      예산이 끝나면 다음 세션
    </label>
  </div>
  <div class="row" style="margin-top:12px">
    <label class="field" style="flex:1;min-width:240px">TikHub 토큰
      <input id="tikhub" type="password" autocomplete="new-password" placeholder="새 토큰을 붙여 넣기" />
    </label>
    <button id="save-tikhub" type="button" style="margin-top:22px">적용</button>
    <span id="tikhub-state" style="margin-top:22px;font-size:13px;color:#595969"></span>
  </div>
  <div class="row" style="margin-top:12px">
    <button id="logout" type="button">로그아웃</button>
  </div>
  <p id="error" class="err"></p>
  <div class="stats">
    <div class="stat"><b id="n-total">–</b><span>계정</span></div>
    <div class="stat"><b id="n-ugc">–</b><span>UGC</span></div>
    <div class="stat"><b id="n-email">–</b><span>이메일</span></div>
    <div class="stat"><b id="n-us">–</b><span>미국</span></div>
    <div class="stat"><b id="n-req">–</b><span id="n-req-label">이번 세션 요청</span></div>
  </div>
  <p class="lead" style="margin:-8px 0 18px">
    계정 수와 기간별 수확은 테이블 전체를 세기 때문에 자동으로 갱신하지 않습니다.
    <button id="recount" type="button">다시 세기</button>
  </p>
  <section>
    <h2>수확 메모</h2>
    <p class="lead" style="margin-bottom:10px">에이전트 프롬프트에 들어가는 메모입니다. 세션 중 플레이북이 바뀌면 여기도 바뀝니다.</p>
    <pre id="memo"></pre>
  </section>
  <section>
    <h2>기간별 수확</h2>
    <div id="platform-tabs" class="tabs"></div>
    <div id="period-tabs" class="tabs"></div>
    <p id="slice-note" class="lead slice-note"></p>
    <div id="slice" class="stats"></div>
    <div id="metro-wrap"></div>
    <p id="day-note" class="lead" style="margin:16px 0 10px"></p>
    <table>
      <thead id="day-head">
        <tr>
          <th>날짜</th>
          <th class="num">신규</th>
          <th class="num">UGC</th>
          <th class="num">이메일</th>
        </tr>
      </thead>
      <tbody id="days"></tbody>
    </table>
  </section>
  <section>
    <h2>로그</h2>
    <div class="log-block" id="log-block-tiktok">
      <p class="lead">TikTok</p>
      <pre id="log-tiktok"></pre>
    </div>
    <div class="log-block" id="log-block-instagram" style="display:none">
      <p class="lead">Instagram</p>
      <pre id="log-instagram"></pre>
    </div>
    <div class="log-block" id="log-block-youtube" style="display:none">
      <p class="lead">YouTube</p>
      <pre id="log-youtube"></pre>
    </div>
  </section>
  <section>
    <h2>최근 시드</h2>
    <table>
      <thead><tr><th>계정</th><th>상태</th><th>페이지</th><th>신규</th><th>메모</th></tr></thead>
      <tbody id="seeds"></tbody>
    </table>
  </section>
</main>
<script>
const $ = (id) => document.getElementById(id);
let localNote = "";
let harvest = null;
let harvestStamp = "";
let viewPlatform = "tiktok";
let viewPeriod = "30d";
function headers() {
  return { "content-type": "application/json" };
}
async function api(path, opts) {
  const res = await fetch(path, { ...opts, headers: { ...headers(), ...(opts && opts.headers) } });
  if (res.status === 401) {
    window.location.reload();
    throw new Error("다시 로그인하세요");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || res.statusText);
  return body;
}
function fmt(n) {
  return Number(n || 0).toLocaleString("en-US");
}
const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
function dateParts(iso) {
  const [y, m, d] = String(iso || "").split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d));
  return { y, m, d, w: WEEK[utc.getUTCDay()] || "" };
}
function koDay(iso) {
  const p = dateParts(iso);
  return p.m + "월 " + p.d + "일 (" + p.w + ")";
}
function koSpan(from, to) {
  const a = dateParts(from);
  const b = dateParts(to);
  if (from === to) return koDay(to);
  const left = (a.y === b.y ? "" : a.y + "년 ") + a.m + "월 " + a.d + "일";
  const right = (a.y === b.y ? "" : b.y + "년 ") + b.m + "월 " + b.d + "일";
  return left + " – " + right;
}
function tabButton(label, on, attrs) {
  return "<button type='button' class='" + (on ? "on" : "") + "' " + attrs + ">" + esc(label) + "</button>";
}
function windowOf(list, id) {
  return (list || []).find((w) => w.id === id) || null;
}
function daysIn(list, since) {
  const rows = list || [];
  const picked = viewPeriod === "all" || !since ? rows : rows.filter((d) => d.day >= since);
  return picked.filter((d) => d.accounts > 0).reverse();
}
function renderHarvest(h) {
  harvest = h;
  const platforms = $("platform-tabs");
  const periods = $("period-tabs");
  const note = $("slice-note");
  const slice = $("slice");
  const metro = $("metro-wrap");
  const dayNote = $("day-note");
  const days = $("days");
  if (!h || !h.windows) {
    platforms.innerHTML = "";
    periods.innerHTML = "";
    note.textContent = "집계를 못 읽었습니다";
    slice.innerHTML = "";
    metro.innerHTML = "";
    dayNote.textContent = "";
    days.innerHTML = "";
    return;
  }
  const choices = [{ id: "tiktok", label: "TikTok" }].concat(
    (h.platforms || []).map((p) => ({ id: p.id, label: p.label }))
  );
  if (!choices.some((c) => c.id === viewPlatform)) viewPlatform = "tiktok";
  platforms.innerHTML = choices.map((c) =>
    tabButton(c.label, c.id === viewPlatform, "data-platform='" + esc(c.id) + "'")
  ).join("");
  const periodChoices = h.windows.map((w) => ({ id: w.id, label: w.label })).concat([{ id: "all", label: "전체" }]);
  periods.innerHTML = periodChoices.map((c) =>
    tabButton(c.label, c.id === viewPeriod, "data-period='" + esc(c.id) + "'")
  ).join("");
  platforms.querySelectorAll("button").forEach((btn) => {
    btn.onclick = () => { viewPlatform = btn.getAttribute("data-platform"); renderHarvest(harvest); };
  });
  periods.querySelectorAll("button").forEach((btn) => {
    btn.onclick = () => { viewPeriod = btn.getAttribute("data-period"); renderHarvest(harvest); };
  });

  const tiktokWindow = windowOf(h.windows, viewPeriod === "all" ? "365d" : viewPeriod);
  if (viewPlatform === "tiktok") {
    note.textContent = viewPeriod === "all"
      ? "TikTok 크롤 · 전체 · 계정을 처음 본 날"
      : "TikTok 크롤 · " + koSpan(tiktokWindow.since, tiktokWindow.until) + " · 계정을 처음 본 날";
    slice.innerHTML = [
      ["신규", tiktokWindow.accounts],
      ["UGC", tiktokWindow.ugc],
      ["연락 가능", tiktokWindow.contact],
      ["시드", tiktokWindow.seeds],
      ["요청", tiktokWindow.requests],
    ].map((pair) => "<div class='stat'><b>" + fmt(pair[1]) + "</b><span>" + pair[0] + "</span></div>").join("");
    const metroKey = viewPeriod === "all" ? "365d" : viewPeriod;
    const rows = (h.metros || []).filter((m) => (m[metroKey] || {}).accounts > 0);
    metro.innerHTML = "<h2>도시</h2><table><thead><tr><th>도시</th><th class='num'>신규</th><th class='num'>UGC</th><th class='num'>연락 가능</th></tr></thead><tbody>"
      + (rows.map((m) => {
          const cell = m[metroKey] || {};
          return "<tr><td>" + esc(m.label) + "</td><td class='num'>" + fmt(cell.accounts) + "</td><td class='num'>" + fmt(cell.ugc) + "</td><td class='num'>" + fmt(cell.contact) + "</td></tr>";
        }).join("") || "<tr><td colspan='4'>이 기간에 들어온 계정이 없습니다</td></tr>")
      + "</tbody></table>";
    $("day-head").innerHTML = "<tr><th>날짜</th><th class='num'>신규</th><th class='num'>UGC</th><th class='num'>이메일</th></tr>";
    const active = daysIn(h.days, tiktokWindow.since);
    dayNote.textContent = active.length ? "들어온 날 " + active.length + "일" : "이 기간에 들어온 날이 없습니다";
    days.innerHTML = active.map((d) =>
      "<tr><td>" + esc(koDay(d.day)) + "</td><td class='num'>" + fmt(d.accounts) + "</td><td class='num'>" + fmt(d.ugc) + "</td><td class='num'>" + fmt(d.email) + "</td></tr>"
    ).join("") || "<tr><td colspan='4'>없음</td></tr>";
    return;
  }

  const platform = (h.platforms || []).find((p) => p.id === viewPlatform);
  const current = platform ? windowOf(platform.windows, viewPeriod === "all" ? "365d" : viewPeriod) : null;
  const registered = viewPeriod === "all" ? (platform ? platform.total : 0) : (current ? current.accounts : 0);
  const emailed = viewPeriod === "all" ? (platform ? platform.email : 0) : (current ? current.email : 0);
  note.textContent = (platform ? platform.label : "") + " · 캠페인에 등록된 크리에이터"
    + (viewPeriod === "all" || !tiktokWindow ? " · 전체" : " · " + koSpan(tiktokWindow.since, tiktokWindow.until));
  slice.innerHTML = [
    ["등록", registered],
    ["이메일", emailed],
  ].map((pair) => "<div class='stat'><b>" + fmt(pair[1]) + "</b><span>" + pair[0] + "</span></div>").join("");
  metro.innerHTML = "";
  $("day-head").innerHTML = "<tr><th>날짜</th><th class='num'>등록</th><th class='num'>이메일</th></tr>";
  const active = daysIn(platform ? platform.days : [], tiktokWindow ? tiktokWindow.since : "");
  dayNote.textContent = active.length ? "등록된 날 " + active.length + "일" : "이 기간에 등록된 날이 없습니다";
  days.innerHTML = active.map((d) =>
    "<tr><td>" + esc(koDay(d.day)) + "</td><td class='num'>" + fmt(d.accounts) + "</td><td class='num'>" + fmt(d.email) + "</td></tr>"
  ).join("") || "<tr><td colspan='3'>없음</td></tr>";
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}
const PLATFORMS = ["tiktok", "instagram", "youtube"];
function paintCrawl(id, crawl, quota) {
  const phase = crawl && crawl.available === false ? "크롤러 없음" : (crawl && crawl.phase) || "idle";
  const el = $("phase-" + id);
  el.textContent = phase;
  el.className = "pill" + (phase === "running" ? " run" : phase === "stopping" ? " stop" : "");
  const stop = document.querySelector('.stop-one[data-platform="' + id + '"]');
  if (stop) stop.disabled = phase !== "running";
  const cur = crawl && crawl.current;
  let line = "";
  if (cur) {
    const seed = cur.seed ? "@" + cur.seed : "시드 고르는 중";
    line = seed + " · 세션 " + cur.index + " · " + cur.requestsUsed + " / " + cur.maxRequests;
    if (quota != null) line += " · TikHub 잔여 " + quota;
  } else if (crawl && crawl.stopReason) {
    line = "마지막 종료: " + crawl.stopReason;
  } else if (crawl && crawl.available === false) {
    line = "이 플랫폼 크롤러는 아직 없습니다";
  }
  $("now-" + id).textContent = line;
  const block = $("log-block-" + id);
  const logs = (crawl && crawl.logs) || [];
  const show = id === "tiktok" || phase === "running" || phase === "stopping" || logs.length > 0;
  block.style.display = show ? "" : "none";
  const log = $("log-" + id);
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  log.textContent = logs.join("\n");
  if (atBottom) log.scrollTop = log.scrollHeight;
}
async function refresh(opts) {
  try {
    const s = await api("/api/status" + (opts && opts.recount ? "?refresh=1" : ""));
    const crawls = s.crawls || { tiktok: s };
    PLATFORMS.forEach((id) => paintCrawl(id, crawls[id], s.quota));
    const db = s.db || {};
    $("n-total").textContent = db.total ?? "–";
    $("n-ugc").textContent = db.ugc ?? "–";
    $("n-email").textContent = db.withEmail ?? "–";
    $("n-us").textContent = db.us ?? "–";
    const active = PLATFORMS.map((id) => crawls[id]).filter((c) => c && c.current);
    if (active.length === 1) {
      const cur = active[0].current;
      $("n-req").textContent = cur.requestsUsed + " / " + cur.maxRequests;
      $("n-req-label").textContent = active[0].platform + " 세션 요청";
    } else if (active.length > 1) {
      $("n-req").textContent = String(active.length);
      $("n-req-label").textContent = "동시에 도는 크롤";
    } else {
      $("n-req").textContent = s.quota == null ? "–" : String(s.quota);
      $("n-req-label").textContent = "TikHub 잔여 요청";
    }
    if (!$("tikhub").value) {
      $("tikhub-state").textContent = s.tikhubKeyHint ? "적용 중 · …" + s.tikhubKeyHint : "";
    }
    const crawlError = PLATFORMS.map((id) => crawls[id] && crawls[id].error).find(Boolean);
    if (crawlError) localNote = "";
    $("error").textContent = crawlError || s.quotaError || localNote;
    const memo = s.memo || "없음";
    if ($("memo").textContent !== memo) $("memo").textContent = memo;
    const stamp = JSON.stringify(s.harvest || null);
    if (stamp !== harvestStamp) {
      harvestStamp = stamp;
      renderHarvest(s.harvest);
    }
    $("seeds").innerHTML = (s.recentSeeds || []).map((r) =>
      "<tr><td>@" + esc(r.username) + "</td><td>" + esc(r.status) + "</td><td>"
      + esc(r.pages_done) + "</td><td>" + esc(r.accounts_new) + "</td><td>"
      + esc(r.note || "") + "</td></tr>"
    ).join("") || "<tr><td colspan='5'>없음</td></tr>";
  } catch (err) {
    $("error").textContent = err.message || String(err);
  }
}
$("start").onclick = async () => {
  const platforms = [...document.querySelectorAll(".plat:checked")].map((el) => el.value);
  if (!platforms.length) {
    localNote = "플랫폼을 고르세요";
    $("error").textContent = localNote;
    return;
  }
  try {
    const body = await api("/api/start", {
      method: "POST",
      body: JSON.stringify({
        platforms,
        maxRequests: Number($("budget").value || 200),
        continuous: $("continuous").checked,
      }),
    });
    localNote = (body.startErrors || []).join(" · ");
    $("error").textContent = localNote;
    refresh();
  } catch (err) {
    localNote = err.message || String(err);
    $("error").textContent = localNote;
  }
};
document.querySelectorAll(".stop-one").forEach((btn) => {
  btn.onclick = async () => {
    try {
      await api("/api/stop", {
        method: "POST",
        body: JSON.stringify({ platforms: [btn.dataset.platform] }),
      });
      refresh();
    } catch (err) {
      $("error").textContent = err.message || String(err);
    }
  };
});
$("save-tikhub").onclick = async () => {
  const apiKey = $("tikhub").value.trim();
  if (!apiKey) {
    localNote = "토큰을 붙여 넣으세요";
    $("error").textContent = localNote;
    return;
  }
  $("save-tikhub").disabled = true;
  try {
    await api("/api/tikhub-key", { method: "POST", body: JSON.stringify({ apiKey }) });
    $("tikhub").value = "";
    localNote = "";
    $("error").textContent = "";
    refresh();
  } catch (err) {
    localNote = err.message || String(err);
    $("error").textContent = localNote;
  } finally {
    $("save-tikhub").disabled = false;
  }
};
$("recount").onclick = async () => {
  $("recount").disabled = true;
  $("recount").textContent = "세는 중…";
  try {
    await refresh({ recount: true });
  } finally {
    $("recount").disabled = false;
    $("recount").textContent = "다시 세기";
  }
};
$("logout").onclick = async () => {
  await fetch("/api/logout", { method: "POST" });
  window.location.reload();
};
refresh();
// No argument: the poll keeps the crawl log and seed table moving, and never
// asks for a recount. setInterval passes none of its own.
setInterval(refresh, 2000);
</script>
</body>
</html>
"""

LOGIN_PAGE = r"""<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>로그인</title>
<style>
  body {
    margin: 0; background: #f6f6f4; color: #1c1c1a;
    font: 14px/1.5 "Instrument Sans", Pretendard, system-ui, sans-serif;
  }
  main { max-width: 420px; margin: 12vh auto; padding: 32px 24px; }
  h1 { font-weight: 560; font-size: 22px; margin: 0 0 8px; letter-spacing: -0.02em; }
  p { margin: 0 0 20px; color: #595969; font-size: 13px; }
  label { display: block; font-size: 13px; color: #595969; margin-bottom: 6px; }
  input, button {
    height: 36px; border-radius: 8px; border: 1px solid #d9d9d4;
    background: #fff; font: inherit; padding: 0 12px;
  }
  input { width: 100%; margin-bottom: 12px; }
  button { cursor: pointer; background: #1c1c1a; color: #fff; border-color: #1c1c1a; }
  .err { color: #9b1c1c; font-size: 13px; min-height: 1.4em; }
</style>
</head>
<body>
<main>
  <h1>로그인</h1>
  <p>크롤 제어는 비밀번호가 있어야 열립니다.</p>
  <form id="login">
    <label for="password">비밀번호</label>
    <input id="password" type="password" autocomplete="current-password" autofocus />
    <button type="submit">들어가기</button>
  </form>
  <p id="error" class="err"></p>
</main>
<script>
document.getElementById("login").onsubmit = async (event) => {
  event.preventDefault();
  const error = document.getElementById("error");
  error.textContent = "";
  const res = await fetch("/api/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: document.getElementById("password").value }),
  });
  if (res.ok) {
    window.location.assign("/");
    return;
  }
  const body = await res.json().catch(() => ({}));
  error.textContent = body.error || "로그인에 실패했습니다";
};
</script>
</body>
</html>
"""


SetTikHubKey = Callable[[str], Awaitable[dict[str, Any]]]


def build_app(
    *,
    director: CrawlDirector | None = None,
    fleet: CrawlFleet | None = None,
    board: Board,
    token: str = "",
    set_tikhub_key: SetTikHubKey | None = None,
) -> web.Application:
    if fleet is None:
        if director is None:
            raise TypeError("director or fleet is required")
        fleet = CrawlFleet.single(director)
    app = web.Application()
    app["fleet"] = fleet
    app["board"] = board
    app["token"] = token.strip()
    app["set_tikhub_key"] = set_tikhub_key
    app.router.add_get("/", _page)
    app.router.add_get("/healthz", _health)
    app.router.add_post("/api/login", _login)
    app.router.add_post("/api/logout", _logout)
    app.router.add_get("/api/status", _status)
    app.router.add_post("/api/start", _start)
    app.router.add_post("/api/stop", _stop)
    app.router.add_post("/api/tikhub-key", _set_tikhub_key)
    return app


def session_seal(secret: str) -> str:
    return hmac.new(secret.encode(), _SEAL, hashlib.sha256).hexdigest()


def _same(left: str, right: str) -> bool:
    return hmac.compare_digest(left.encode(), right.encode())


def _authorized(request: web.Request) -> bool:
    expected = request.app["token"]
    if not expected:
        return True
    header = request.headers.get("Authorization", "")
    if _same(header, f"Bearer {expected}"):
        return True
    cookie = request.cookies.get(SESSION_COOKIE, "")
    return bool(cookie) and _same(cookie, session_seal(expected))


def _deny() -> web.Response:
    return web.json_response({"error": "unauthorized"}, status=401)


def _set_session(response: web.Response, secret: str) -> None:
    response.set_cookie(
        SESSION_COOKIE,
        session_seal(secret),
        max_age=_SESSION_MAX_AGE,
        httponly=True,
        secure=bool(os.environ.get("RAILWAY_ENVIRONMENT")),
        samesite="Lax",
        path="/",
    )


async def _page(request: web.Request) -> web.Response:
    if not _authorized(request):
        return web.Response(text=LOGIN_PAGE, content_type="text/html")
    return web.Response(text=PAGE, content_type="text/html")


async def _login(request: web.Request) -> web.Response:
    expected = request.app["token"]
    if not expected:
        return web.json_response({"ok": True})
    try:
        body = await request.json()
    except Exception:  # noqa: BLE001
        body = {}
    if not isinstance(body, dict):
        body = {}
    password = str(body.get("password") or "")
    if not password or not _same(password, expected):
        return web.json_response({"error": "비밀번호가 맞지 않습니다"}, status=401)
    response = web.json_response({"ok": True})
    _set_session(response, expected)
    return response


async def _logout(request: web.Request) -> web.Response:
    response = web.json_response({"ok": True})
    response.del_cookie(SESSION_COOKIE, path="/")
    return response


async def _health(_request: web.Request) -> web.Response:
    return web.json_response({"ok": True})


async def _status(request: web.Request) -> web.Response:
    if not _authorized(request):
        return _deny()
    snap = request.app["fleet"].snapshot()
    # Only the recount button asks for new totals. The 2-second poll that keeps
    # the crawl log moving must never start a table scan.
    recount = request.query.get("refresh") == "1"
    try:
        board = await request.app["board"](recount)
    except Exception as exc:  # noqa: BLE001 — the page should still show the crawl
        logger.warning("board read failed: %s", exc)
        board = {"error": str(exc)}
    snap.update(board)
    return web.json_response(snap)


async def _start(request: web.Request) -> web.Response:
    if not _authorized(request):
        return _deny()
    try:
        body = await request.json()
    except Exception:  # noqa: BLE001
        body = {}
    if not isinstance(body, dict):
        body = {}
    raw = body.get("maxRequests", DEFAULT_MAX_REQUESTS)
    try:
        max_requests = int(raw)
    except (TypeError, ValueError):
        return web.json_response({"error": "maxRequests must be an integer"}, status=400)
    if max_requests < 1 or max_requests > MAX_REQUESTS_CAP:
        return web.json_response(
            {"error": f"maxRequests must be 1..{MAX_REQUESTS_CAP}"}, status=400
        )
    continuous = body.get("continuous", True)
    if not isinstance(continuous, bool):
        return web.json_response({"error": "continuous must be a boolean"}, status=400)
    platforms = body.get("platforms")
    if isinstance(platforms, str):
        platforms = [platforms]
    if platforms is not None and not isinstance(platforms, list):
        return web.json_response({"error": "platforms must be a list"}, status=400)
    try:
        snap = request.app["fleet"].start(
            platforms=platforms,
            max_requests=max_requests,
            continuous=continuous,
        )
    except ValueError as exc:
        return web.json_response({"error": str(exc)}, status=400)
    except RuntimeError as exc:
        return web.json_response({"error": str(exc)}, status=409)
    return web.json_response(snap)


async def _stop(request: web.Request) -> web.Response:
    if not _authorized(request):
        return _deny()
    try:
        body = await request.json()
    except Exception:  # noqa: BLE001
        body = {}
    if not isinstance(body, dict):
        body = {}
    platforms = body.get("platforms")
    if isinstance(platforms, str):
        platforms = [platforms]
    if platforms is not None and not isinstance(platforms, list):
        return web.json_response({"error": "platforms must be a list"}, status=400)
    try:
        snap = request.app["fleet"].stop(platforms)
    except ValueError as exc:
        return web.json_response({"error": str(exc)}, status=400)
    return web.json_response(snap)


async def _set_tikhub_key(request: web.Request) -> web.Response:
    if not _authorized(request):
        return _deny()
    setter = request.app["set_tikhub_key"]
    if setter is None:
        return web.json_response({"error": "이 서버는 토큰 교체를 지원하지 않습니다"}, status=501)
    try:
        body = await request.json()
    except Exception:  # noqa: BLE001
        body = {}
    if not isinstance(body, dict):
        body = {}
    key = str(body.get("apiKey") or "").strip()
    if len(key) < 20 or any(c in key for c in "\n\r\t \"'"):
        return web.json_response({"error": "토큰을 붙여 넣으세요"}, status=400)
    try:
        result = await setter(key)
    except ValueError as exc:
        return web.json_response({"error": str(exc)}, status=400)
    except Exception:  # noqa: BLE001 — never echo the key
        logger.exception("tikhub key update failed")
        return web.json_response({"error": "토큰을 저장하지 못했습니다"}, status=500)
    if isinstance(result, dict) and "apiKey" in result:
        result = {k: v for k, v in result.items() if k != "apiKey"}
    return web.json_response(result)


def _quota_message(exc: Exception) -> str:
    text = str(exc).lower()
    if "expired" in text:
        return "TikHub 토큰이 만료됐습니다. 위 칸에 새 토큰을 붙여 넣으세요."
    if "403" in text or "401" in text:
        return "TikHub가 이 토큰을 거부했습니다."
    return "TikHub 잔액을 읽지 못했습니다."


class _QuotaCache:
    def __init__(self, client: TikHubClient) -> None:
        self._client = client
        self.value: int | None = None
        self.error: str | None = None
        self.at = 0.0

    def invalidate(self) -> None:
        self.at = 0.0
        self.value = None
        self.error = None

    async def get(self) -> tuple[int | None, str | None]:
        if self.at and (time.monotonic() - self.at) < QUOTA_TTL_S:
            return self.value, self.error
        try:
            self.value = await self._client.balance()
            self.error = None
        except Exception as exc:  # noqa: BLE001 — quota is display, not the crawl
            logger.warning("tikhub balance failed: %s", exc)
            self.error = _quota_message(exc)
        self.at = time.monotonic()
        return self.value, self.error


class _Snapshot:
    """A read the board shows, recomputed only when someone asks for it.

    These totals scan the whole accounts table on the database the web app
    shares. Refreshing them on a timer meant that scan ran for as long as a
    tab stayed open anywhere, whether or not a person was reading the
    numbers — a 30-second statement every minute, forever. On Micro compute
    that is enough on its own to push campaign routes into ECHECKOUTTIMEOUT.

    So the board's 2-second poll never triggers a read. The numbers load once
    and then hold until someone presses the button, which is the only moment
    anybody actually wants them recounted.
    """

    def __init__(self, name: str, load: Callable[[], Awaitable[Any]]) -> None:
        self._name = name
        self._load = load
        self._lock = asyncio.Lock()
        self.value: Any = None

    async def _refresh(self) -> None:
        if self._lock.locked():
            # A read is already in flight; its answer is the fresh one. Two
            # people pressing the button must not start two table scans.
            return
        async with self._lock:
            try:
                self.value = await self._load()
            except Exception as exc:  # noqa: BLE001 — the board renders the last value
                logger.warning("%s refresh failed: %s", self._name, exc)

    async def get(self, *, refresh: bool = False) -> Any:
        # `value is None` is the first caller, who has nothing to render yet.
        if self.value is None or refresh:
            await self._refresh()
        return self.value


def _quiet_logs() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
        force=True,
    )
    for name in ("openai", "openai._base_client", "httpx", "httpcore", "aiohttp.access"):
        logging.getLogger(name).setLevel(logging.WARNING)


def _listen() -> tuple[str, int]:
    """Railway injects PORT. Locally that name belongs to the web app, so ignore it."""
    if os.environ.get("RAILWAY_ENVIRONMENT"):
        return "0.0.0.0", int(os.environ.get("PORT") or 8791)
    host = os.environ.get("GRAPH_HTTP_HOST", "127.0.0.1")
    return host, int(os.environ.get("GRAPH_HTTP_PORT") or 8791)


def env_local_path() -> Path | None:
    for parent in Path(__file__).resolve().parents:
        candidate = parent / ".env.local"
        if candidate.is_file():
            return candidate
    return None


def write_tikhub_key(key: str, path: Path) -> None:
    """Replace ``TIKHUB_API_KEY`` in an env file. The value is one line, unquoted."""
    text = path.read_text(encoding="utf-8") if path.is_file() else ""
    lines = text.splitlines()
    replaced = False
    out: list[str] = []
    for line in lines:
        if line.startswith("TIKHUB_API_KEY="):
            out.append(f"TIKHUB_API_KEY={key}")
            replaced = True
        else:
            out.append(line)
    if not replaced:
        out.append(f"TIKHUB_API_KEY={key}")
    path.write_text("\n".join(out) + "\n", encoding="utf-8")


async def _serve() -> None:
    _load_dotenv()
    _quiet_logs()
    host, port = _listen()
    config = _graph_config(None)
    store = PgGraphStore(crawl_database_url())
    await store.connect()
    closed = await store.close_orphaned_runs()
    if closed:
        logger.info("closed %d crawl run(s) left open by a previous process", closed)

    client = TikHubClient(_tikhub_key())
    quota = _QuotaCache(client)
    counts_cache = _Snapshot("counts", store.counts)
    harvest_cache = _Snapshot("harvest summary", store.harvest_summary)
    llm = make_llm(config) if _picker() == "llm" else None
    picker_label = llm.provider_info if llm else "score (no LLM)"
    logger.info("crawl picker %s", picker_label)

    async def run_session(**kwargs: Any) -> dict[str, Any]:
        if llm is None:
            return await run_graph_scheduler(store=store, client=client, **kwargs)
        return await run_graph_agent(llm=llm, store=store, client=client, **kwargs)

    async def board(refresh: bool = False) -> dict[str, Any]:
        counts = await counts_cache.get(refresh=refresh) or {}
        seeds = await store.recent_seeds(12)
        runs = await store.recent_runs(8)
        left, quota_error = await quota.get()
        harvest = await harvest_cache.get(refresh=refresh)
        return {
            "db": {
                "total": counts.get("total", 0),
                "ugc": counts.get("ugc", 0),
                "beauty": counts.get("beauty", 0),
                "withEmail": counts.get("with_email", 0),
                "us": counts.get("us", 0),
                "byMetro": counts.get("by_metro") or {},
                "seedsExpanded": counts.get("seeds_expanded", 0),
                "seedsLocked": counts.get("seeds_locked", 0),
                "seedsInProgress": counts.get("seeds_in_progress", 0),
            },
            "quota": left,
            "quotaError": quota_error,
            "tikhubKeyHint": client._api_key[-4:] if client._api_key else None,
            "harvest": harvest,
            "memo": read_memo(),
            "recentSeeds": seeds,
            "recentRuns": runs,
            "model": picker_label,
        }

    async def set_tikhub_key(key: str) -> dict[str, Any]:
        previous = client._api_key
        client.use_key(key)
        quota.invalidate()
        left, err = await quota.get()
        if err:
            client.use_key(previous)
            quota.invalidate()
            raise ValueError(err)
        os.environ["TIKHUB_API_KEY"] = key
        path = env_local_path()
        if path is not None:
            write_tikhub_key(key, path)
        logger.info("tikhub key updated (…%s)", key[-4:])
        return {"ok": True, "hint": key[-4:], "quota": left, "saved": path is not None}

    token = (os.environ.get("GRAPH_CONTROL_TOKEN") or "").strip()
    if os.environ.get("RAILWAY_ENVIRONMENT") and not token:
        raise SystemExit("GRAPH_CONTROL_TOKEN is required when RAILWAY_ENVIRONMENT is set")
    director = CrawlDirector(run_session, platform="tiktok")
    app = build_app(
        fleet=CrawlFleet.single(director),
        board=board,
        token=token,
        set_tikhub_key=set_tikhub_key,
    )
    app["store"] = store

    async def _cleanup(_app: web.Application) -> None:
        director.stop()
        if director.task is not None:
            try:
                await asyncio.wait_for(director.task, timeout=30)
            except asyncio.TimeoutError:
                director.task.cancel()
        await store.close()

    app.on_cleanup.append(_cleanup)

    runner = web.AppRunner(app)
    await runner.setup()
    await web.TCPSite(runner, host, port).start()
    logger.info("graph control listening on http://%s:%s", host, port)
    try:
        await asyncio.Event().wait()
    finally:
        await runner.cleanup()


def main() -> None:
    try:
        asyncio.run(_serve())
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
