#!/usr/bin/env python3
"""Pull a 30-day GMV sample: 10 creators from each level 1–6.

TikHub supplies every video posted in the window, including shoppable
anchors. Kalodata creator detail and one video-rank page are added when
KALODATA_API_KEY is set. Re-running skips creators already saved.

    python3 scripts/pull_gmv_level_sample.py
"""

from __future__ import annotations

import csv
import json
import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CSV_PATH = ROOT / "scripts/data/kalodata-creators.csv"
OUT = ROOT / "scripts/data/gmv-level-sample"
ENV_PATH = ROOT / ".env.local"

WINDOW_DAYS = 30
PER_LEVEL = 10
LEVELS = (1, 2, 3, 4, 5, 6)
MAX_PAGES = 80
WORKERS = 2

TIKHUB = "https://api.tikhub.io"


def gmv_level(amount: float) -> int:
    if amount < 1_000:
        return 0
    if amount < 5_000:
        return 1
    if amount < 25_000:
        return 2
    if amount < 60_000:
        return 3
    if amount < 150_000:
        return 4
    if amount < 400_000:
        return 5
    if amount < 1_500_000:
        return 6
    return 7


def env_value(name: str) -> str:
    if os.environ.get(name):
        return os.environ[name].strip().strip('"').strip("'")
    if not ENV_PATH.exists():
        return ""
    for line in ENV_PATH.read_text().splitlines():
        if line.startswith(f"{name}="):
            return line.split("=", 1)[1].strip().strip('"').strip("'")
    return ""


def load_key(name: str) -> str:
    return env_value(name)


class Http:
    def __init__(self, tikhub_key: str, kalodata_key: str) -> None:
        self.tikhub_key = tikhub_key
        self.kalodata_key = kalodata_key
        self.calls = {"tikhub": 0, "kalodata": 0}
        self._lock = threading.Lock()

    def get_tikhub(self, path: str, params: dict) -> dict:
        url = TIKHUB + path + "?" + urllib.parse.urlencode(params)
        with self._lock:
            self.calls["tikhub"] += 1
        return self._read(
            url,
            {
                "Authorization": f"Bearer {self.tikhub_key}",
                "User-Agent": "Mozilla/5.0",
                "Accept": "application/json",
            },
            None,
            "GET",
        )

    def kalodata_remain(self) -> float | None:
        if not self.kalodata_key:
            return None
        payload = self._read(
            "https://www.kalodata.com/openapi/v1/credit/balance",
            {"secret-key": self.kalodata_key, "User-Agent": "Mozilla/5.0", "Accept": "application/json"},
            None,
            "GET",
        )
        data = payload.get("data") if isinstance(payload, dict) else None
        if not isinstance(data, dict) or data.get("totalRemain") is None:
            return None
        return float(data["totalRemain"])

    def post_kalodata(self, path: str, body: dict) -> dict:
        with self._lock:
            self.calls["kalodata"] += 1
        return self._read(
            "https://www.kalodata.com/openapi/v1" + path,
            {
                "secret-key": self.kalodata_key,
                "content-type": "application/json;charset=UTF-8",
                "User-Agent": "Mozilla/5.0",
            },
            json.dumps(body).encode(),
            "POST",
        )

    def _read(self, url: str, headers: dict, data: bytes | None, method: str) -> dict:
        last = "request failed"
        for attempt in range(3):
            request = urllib.request.Request(url, data=data, headers=headers, method=method)
            try:
                with urllib.request.urlopen(request, timeout=90) as response:
                    return json.loads(response.read().decode())
            except urllib.error.HTTPError as error:
                raw = error.read().decode(errors="replace")
                try:
                    payload = json.loads(raw)
                except json.JSONDecodeError:
                    payload = {"message": raw[:300]}
                message = payload.get("message") or payload.get("detail") or error.reason
                last = f"HTTP {error.code}: {message}"
                if error.code in {400, 429, 500, 502, 503, 504} and attempt < 2:
                    time.sleep(1.5 * (attempt + 1))
                    continue
                raise RuntimeError(last) from error
            except TimeoutError:
                last = "timeout"
                if attempt < 2:
                    time.sleep(1.5 * (attempt + 1))
                    continue
                raise RuntimeError(last)
        raise RuntimeError(last)


def select() -> list[dict]:
    best: dict[str, dict] = {}
    with CSV_PATH.open(newline="") as handle:
        for row in csv.DictReader(handle):
            creator_id = (row.get("creator_id") or "").strip()
            if not creator_id or not (row.get("sec_uid") or "").strip() or not (row.get("handle") or "").strip():
                continue
            revenue = float(row.get("revenue") or 0)
            current = best.get(creator_id)
            if current is None or revenue > float(current.get("revenue") or 0):
                best[creator_id] = row
    grouped: dict[int, list[dict]] = {level: [] for level in LEVELS}
    for row in best.values():
        level = gmv_level(float(row["revenue"]))
        if level in grouped:
            grouped[level].append(row)
    chosen = []
    for level in LEVELS:
        rows = sorted(grouped[level], key=lambda row: float(row["revenue"]))
        if len(rows) < PER_LEVEL:
            raise SystemExit(f"level {level} has {len(rows)} creators, need {PER_LEVEL}")
        if len(rows) == PER_LEVEL:
            picks = rows
        else:
            indexes = [round(i * (len(rows) - 1) / (PER_LEVEL - 1)) for i in range(PER_LEVEL)]
            picks = [rows[index] for index in indexes]
        for row in picks:
            chosen.append({"level": level, "row": row})
    return chosen


def _json_field(value):
    if isinstance(value, str) and value[:1] in "[{":
        try:
            return json.loads(value)
        except json.JSONDecodeError:
            return None
    return value if isinstance(value, (dict, list)) else None


def products_of(video: dict) -> list[dict]:
    found = []
    for anchor in video.get("anchors") or []:
        if anchor.get("type") != 35 and anchor.get("component_key") != "anchor_complex_shop":
            continue
        items = _json_field(anchor.get("extra")) or []
        if isinstance(items, dict):
            items = [items]
        for item in items:
            if not isinstance(item, dict):
                continue
            inner = _json_field(item.get("extra")) or {}
            if not isinstance(inner, dict):
                inner = {}
            categories = []
            for category in inner.get("categories") or []:
                if isinstance(category, dict):
                    categories.append(
                        {
                            "level": category.get("level"),
                            "category_id": category.get("category_id"),
                            "category_name": category.get("category_name"),
                        }
                    )
            found.append(
                {
                    "product_id": str(inner.get("product_id") or item.get("id") or ""),
                    "seller_id": str(inner.get("seller_id") or ""),
                    "title": inner.get("title") or item.get("keyword") or "",
                    "categories": categories,
                }
            )
    return found


def cover_of(video: dict) -> str:
    cover = (video.get("video") or {}).get("cover") or {}
    urls = cover.get("url_list") if isinstance(cover, dict) else None
    if isinstance(urls, list) and urls:
        return str(urls[0])
    return ""


def flatten_video(video: dict) -> dict:
    stats = video.get("statistics") or {}
    products = products_of(video)
    share = video.get("share_url") or ""
    if not share and isinstance(video.get("share_info"), dict):
        share = video["share_info"].get("share_url") or ""
    return {
        "video_id": str(video.get("aweme_id") or ""),
        "creator_id": str((video.get("author") or {}).get("uid") or video.get("author_user_id") or ""),
        "create_time": int(video.get("create_time") or 0),
        "play_count": stats.get("play_count"),
        "digg_count": stats.get("digg_count"),
        "comment_count": stats.get("comment_count"),
        "share_count": stats.get("share_count"),
        "collect_count": stats.get("collect_count"),
        "duration_ms": (video.get("video") or {}).get("duration"),
        "desc": video.get("desc") or "",
        "share_url": share,
        "cover_url": cover_of(video),
        "is_shoppable": bool(products),
        "products": products,
    }


def tikhub_creator(http: Http, row: dict, cutoff: int, prior: dict | None = None) -> dict:
    handle = row["handle"].lstrip("@")
    prior = prior or {}
    videos = list(prior.get("videos") or [])
    seen = {video["video_id"] for video in videos}
    cursor = 0
    if videos:
        cursor = min(video["create_time"] for video in videos if video.get("create_time")) * 1000
    pages = int(prior.get("pages") or 0)
    country = prior.get("country") or ""
    user_id = prior.get("user_id") or ""
    sec_user_id = prior.get("sec_user_id") or row.get("sec_uid") or ""
    if not country:
        country_payload = http.get_tikhub(
            "/api/v1/tiktok/app/v3/fetch_user_country_by_username",
            {"username": handle},
        )
        country_data = (country_payload.get("data") or {}) if isinstance(country_payload.get("data"), dict) else {}
        country = country_data.get("country") or ""
        user_id = str(country_data.get("user_id") or "")
        sec_user_id = country_data.get("sec_user_id") or sec_user_id
    truncated = False
    started = pages
    while pages - started < MAX_PAGES:
        payload = http.get_tikhub(
            "/api/v1/tiktok/app/v3/fetch_user_post_videos",
            {"unique_id": handle, "count": 20, "max_cursor": cursor, "sort_type": 0},
        )
        pages += 1
        data = payload.get("data") or {}
        batch = data.get("aweme_list") or []
        if not batch:
            break
        kept_any = False
        for video in batch:
            created = int(video.get("create_time") or 0)
            flat = flatten_video(video)
            if flat["video_id"] in seen:
                continue
            if created >= cutoff:
                seen.add(flat["video_id"])
                videos.append(flat)
                kept_any = True
        oldest = min(int(video.get("create_time") or 0) for video in batch)
        if oldest < cutoff or not data.get("has_more"):
            break
        if not kept_any:
            break
        cursor = data.get("max_cursor") or 0
        if not cursor:
            break
    else:
        truncated = True
    shoppable = [video for video in videos if video["is_shoppable"]]
    return {
        "country": country,
        "user_id": user_id,
        "sec_user_id": sec_user_id,
        "pages": pages,
        "truncated": truncated,
        "video_count": len(videos),
        "shoppable_count": len(shoppable),
        "videos": videos,
    }


KALO = {
    "region": "US",
    "language": "en-US",
    "currency": "USD",
    "date_range": "last30Day",
}


def kalo_data(payload: dict):
    if not isinstance(payload, dict) or not payload.get("success"):
        message = payload.get("message") if isinstance(payload, dict) else payload
        raise RuntimeError(str(message or "kalodata request failed")[:300])
    return payload.get("data")


def post_kalodata(http: Http, path: str, body: dict) -> dict:
    last = "kalodata request failed"
    for attempt in range(6):
        payload = http.post_kalodata(path, body)
        if isinstance(payload, dict) and payload.get("success"):
            return payload
        last = str(payload.get("message") if isinstance(payload, dict) else payload)[:300]
        if "traffic" in last.lower() or "try again" in last.lower():
            time.sleep(2.5 * (attempt + 1))
            continue
        break
    raise RuntimeError(last)


def kalo_pages(http: Http, path: str, extra: dict) -> list:
    rows = []
    for page in range(1, 6):
        data = kalo_data(
            post_kalodata(
                http,
                path,
                {**KALO, **extra, "page_number": page, "page_size": 100},
            )
        )
        batch = data if isinstance(data, list) else []
        rows.extend(batch)
        if len(batch) < 100:
            break
    return rows


def ensure_kalodata(http: Http, record: dict, row: dict) -> dict:
    """Creator detail plus the 30-day video and product ranks. Detail rows come later."""
    kalo = record.get("kalodata") or {}
    creator_id = row["creator_id"]
    if not isinstance(kalo.get("creator"), dict):
        data = kalo_data(post_kalodata(http, "/tiktok/creator/detail", {**KALO, "creator_id": creator_id}))
        if not isinstance(data, dict):
            raise RuntimeError("creator detail returned no object")
        kalo["creator"] = data
    if not isinstance(kalo.get("videos"), list):
        kalo["videos"] = kalo_pages(
            http,
            "/tiktok/video/rank",
            {"creator_id": creator_id, "sort_field": {"field": "revenue", "type": "DESC"}},
        )
    if not isinstance(kalo.get("products"), list):
        kalo["products"] = kalo_pages(http, "/tiktok/product/rank", {"creator_id": creator_id})
    kalo.setdefault("video_details", {})
    kalo.setdefault("product_details", {})
    record["kalodata"] = kalo
    return record


def fill_details(http: Http, records: list[tuple[Path, dict]], kind: str) -> None:
    """Spend remaining credits on per-video and per-product detail, highest revenue first."""
    id_key = "video_id" if kind == "video" else "product_id"
    list_key = "videos" if kind == "video" else "products"
    detail_key = "video_details" if kind == "video" else "product_details"
    path = "/tiktok/video/detail" if kind == "video" else "/tiktok/product/detail"
    pending = []
    for file, record in records:
        kalo = record.get("kalodata") or {}
        have = kalo.get(detail_key) or {}
        for index, row in enumerate(kalo.get(list_key) or []):
            item_id = str(row.get(id_key) or "")
            if item_id and item_id not in have:
                pending.append((index, file, record, item_id))
    pending.sort(key=lambda item: item[0])
    remain = http.kalodata_remain()
    spent = 0.0
    for _index, file, record, item_id in pending:
        if remain is not None and remain - spent < 1:
            remain = http.kalodata_remain()
            spent = 0.0
            if remain is not None and remain < 1:
                print(f"stop {kind} details, credits={remain}", flush=True)
                return
        try:
            data = kalo_data(post_kalodata(http, path, {**KALO, id_key: item_id}))
        except RuntimeError as error:
            record["kalodata"][detail_key][item_id] = {"error": str(error)[:300]}
        else:
            record["kalodata"][detail_key][item_id] = data if isinstance(data, dict) else {"data": data}
        spent += 0.1
        file.write_text(json.dumps(record, ensure_ascii=False))
        done = len((record.get("kalodata") or {}).get(detail_key) or {})
        if done % 25 == 0:
            print(f"{kind} details {item_id} running_total_file={done}", flush=True)


def export_of(row: dict, level: int) -> dict:
    return {
        "level": level,
        "creator_id": row["creator_id"],
        "handle": row["handle"].lstrip("@").lower(),
        "nickname": row.get("nickname") or "",
        "followers": row.get("followers") or "",
        "revenue": row.get("revenue") or "",
        "revenue_growth_rate": row.get("revenue_growth_rate") or "",
        "content_views": row.get("content_views") or "",
        "sales_volumn": row.get("sales_volumn") or "",
        "video_revenue": row.get("video_revenue") or "",
        "live_revenue": row.get("live_revenue") or "",
        "email": row.get("email") or "",
        "sec_uid": row.get("sec_uid") or "",
        "category_query": row.get("category_query") or "",
        "category_ids": row.get("category_ids") or "",
    }


def out_path(level: int, handle: str) -> Path:
    return OUT / f"level-{level}" / f"{handle.lstrip('@').lower()}.json"


def pull_one(http: Http, item: dict, cutoff: int, now: datetime) -> dict:
    row = item["row"]
    level = item["level"]
    handle = row["handle"].lstrip("@").lower()
    path = out_path(level, handle)
    if path.exists():
        saved = json.loads(path.read_text())
        done = saved.get("tikhub") and not (saved.get("tikhub") or {}).get("truncated")
        kalo = saved.get("kalodata") or {}
        kalo_done = (
            isinstance(kalo.get("creator"), dict)
            and isinstance(kalo.get("videos"), list)
            and isinstance(kalo.get("products"), list)
        )
        if done and (kalo_done or not http.kalodata_key):
            return {"handle": handle, "level": level, "skipped": True}
    record = {
        "pulled_at": now.isoformat(),
        "window_days": WINDOW_DAYS,
        "window_start": datetime.fromtimestamp(cutoff, timezone.utc).isoformat(),
        "export": export_of(row, level),
        "tikhub": None,
        "kalodata": None,
        "error": "",
    }
    if path.exists():
        record = json.loads(path.read_text())
    try:
        tikhub = record.get("tikhub") or {}
        if not tikhub or tikhub.get("truncated"):
            record["tikhub"] = tikhub_creator(http, row, cutoff, tikhub or None)
            record["error"] = ""
        if http.kalodata_key:
            ensure_kalodata(http, record, row)
            record["error"] = ""
    except Exception as error:
        record["error"] = str(error)[:500]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(record, ensure_ascii=False))
    tikhub = record.get("tikhub") or {}
    return {
        "handle": handle,
        "level": level,
        "skipped": False,
        "videos": tikhub.get("video_count"),
        "shoppable": tikhub.get("shoppable_count"),
        "error": record.get("error") or "",
    }


def main() -> None:
    tikhub_key = load_key("TIKHUB_API_KEY")
    kalodata_key = load_key("KALODATA_API_KEY")
    if not tikhub_key:
        raise SystemExit("TIKHUB_API_KEY is not set")
    http = Http(tikhub_key, kalodata_key)
    balance = http.get_tikhub("/api/v1/tikhub/user/get_user_info", {})
    user = (balance.get("user_data") or {}) if isinstance(balance, dict) else {}
    dollars = float(user.get("balance") or 0)
    print(f"tikhub_balance={dollars:.2f}", flush=True)
    if dollars < 1:
        raise SystemExit("TikHub balance is under $1")
    now = datetime.now(timezone.utc)
    cutoff = int((now - timedelta(days=WINDOW_DAYS)).timestamp())
    chosen = select()
    OUT.mkdir(parents=True, exist_ok=True)
    print(
        f"creators={len(chosen)} kalodata={'yes' if kalodata_key else 'no'} cutoff={cutoff}",
        flush=True,
    )
    results = []
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        futures = [pool.submit(pull_one, http, item, cutoff, now) for item in chosen]
        for future in as_completed(futures):
            result = future.result()
            results.append(result)
            print(
                f"lv{result['level']} @{result['handle']} "
                f"videos={result.get('videos')} shoppable={result.get('shoppable')} "
                f"skip={result.get('skipped')} {result.get('error', '')}",
                flush=True,
            )
    saved = []
    for item in chosen:
        handle = item["row"]["handle"].lstrip("@").lower()
        path = out_path(item["level"], handle)
        if path.exists():
            saved.append((path, json.loads(path.read_text())))
    if kalodata_key:
        remain = http.kalodata_remain()
        print(f"kalodata_credits={remain}", flush=True)
        fill_details(http, saved, "video")
        fill_details(http, saved, "product")
        remain = http.kalodata_remain()
        print(f"kalodata_credits_left={remain}", flush=True)
    summary = {
        "pulled_at": now.isoformat(),
        "window_days": WINDOW_DAYS,
        "creators": len(chosen),
        "tikhub_calls": http.calls["tikhub"],
        "kalodata_calls": http.calls["kalodata"],
        "kalodata_key": bool(kalodata_key),
        "errors": [row for row in results if row.get("error")],
        "levels": {
            str(level): [
                {
                    "handle": item["row"]["handle"].lstrip("@").lower(),
                    "creator_id": item["row"]["creator_id"],
                    "revenue": item["row"]["revenue"],
                }
                for item in chosen
                if item["level"] == level
            ]
            for level in LEVELS
        },
    }
    (OUT / "index.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2))
    print(
        f"tikhub_calls={http.calls['tikhub']} kalodata_calls={http.calls['kalodata']} "
        f"errors={len(summary['errors'])}",
        flush=True,
    )


if __name__ == "__main__":
    main()
