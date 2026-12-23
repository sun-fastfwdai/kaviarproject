#!/usr/bin/env python3
"""Recent TikHub videos for a list of handles. About $0.001 per creator.

One call collects up to 10 videos. Each call is $0.001. There is no GMV.
A shoppable video can include product id, title, seller, category, and price.
Price is blank when TikHub sends 0.

    python3 scripts/tikhub_recent_videos.py serena_258 dandymz --out videos.xlsx
    python3 scripts/tikhub_recent_videos.py --file handles.txt --out videos.xlsx

``--file`` is one handle per line. ``@`` is optional. ``#`` comments are ignored.
"""

from __future__ import annotations

import argparse
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TIKHUB = "https://api.tikhub.io"
VIDEOS_PATH = "/api/v1/tiktok/app/v3/fetch_user_post_videos"
USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
)
TARGET = 10
PAGE_CALLS = 1

HEADERS = [
    "handle", "video_id", "posted_at", "duration_sec", "desc", "play_count", "digg_count",
    "comment_count", "share_count", "collect_count", "engagement_rate", "is_shoppable",
    "product_ids", "product_titles", "categories", "seller_ids", "price", "currency",
]


def env_value(name: str) -> str:
    found = (os.environ.get(name) or "").strip().strip('"').strip("'")
    if found:
        return found
    path = ROOT / ".env.local"
    if not path.exists():
        return ""
    for line in path.read_text().splitlines():
        if line.startswith(f"{name}="):
            return line.split("=", 1)[1].strip().strip('"').strip("'")
    return ""


def request_json(url: str, headers: dict) -> dict:
    for attempt in range(4):
        req = urllib.request.Request(url, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=60) as response:
                payload = json.loads(response.read().decode())
                return payload if isinstance(payload, dict) else {}
        except urllib.error.HTTPError as error:
            if error.code in {429, 500, 502, 503, 504} and attempt < 3:
                time.sleep(1.5 * (attempt + 1))
                continue
            return {}
        except (TimeoutError, urllib.error.URLError):
            if attempt < 3:
                time.sleep(1.5 * (attempt + 1))
                continue
            return {}
    return {}


def json_field(value):
    if isinstance(value, str) and value[:1] in "[{":
        try:
            return json.loads(value)
        except json.JSONDecodeError:
            return None
    return value if isinstance(value, (dict, list)) else None


def anchors(video: dict) -> list[dict]:
    found = []
    for anchor in video.get("anchors") or []:
        if anchor.get("type") != 35 and anchor.get("component_key") != "anchor_complex_shop":
            continue
        items = json_field(anchor.get("extra")) or []
        if isinstance(items, dict):
            items = [items]
        for item in items if isinstance(items, list) else []:
            if not isinstance(item, dict):
                continue
            inner = json_field(item.get("extra")) or {}
            if not isinstance(inner, dict):
                continue
            categories = [
                str(category.get("category_name"))
                for category in inner.get("categories") or []
                if isinstance(category, dict) and category.get("category_name")
            ]
            try:
                price = float(inner.get("price"))
            except (TypeError, ValueError):
                price = None
            if price is not None and price <= 0:
                price = None
            title = inner.get("title") or item.get("keyword") or ""
            product_id = str(inner.get("product_id") or item.get("id") or "")
            if not product_id and not title:
                continue
            found.append(
                {
                    "product_id": product_id,
                    "title": title,
                    "seller_id": str(inner.get("seller_id") or ""),
                    "categories": categories,
                    "price": price,
                    "currency": inner.get("currency") or "",
                }
            )
    return found


class TikHub:
    def __init__(self, key: str) -> None:
        self.headers = {"Authorization": f"Bearer {key}", "User-Agent": USER_AGENT, "Accept": "application/json"}

    def balance(self) -> float | None:
        payload = request_json(TIKHUB + "/api/v1/tikhub/user/get_user_info", self.headers)
        user = payload.get("user_data") or {}
        if "balance" not in user and "free_credit" not in user:
            return None
        return float(user.get("balance") or 0) + float(user.get("free_credit") or 0)

    def page(self, handle: str, cursor: int) -> tuple[list[dict], int]:
        payload = request_json(
            TIKHUB + VIDEOS_PATH + "?" + urllib.parse.urlencode(
                {"unique_id": handle, "count": 10, "max_cursor": cursor, "sort_type": 0}
            ),
            self.headers,
        )
        data = payload.get("data") if isinstance(payload.get("data"), dict) else {}
        videos = data.get("aweme_list") or []
        nxt = int(data.get("max_cursor") or 0)
        if not nxt and videos:
            times = [int(video.get("create_time") or 0) for video in videos if video.get("create_time")]
            nxt = min(times) * 1000 if times else 0
        return videos, nxt


def video_row(handle: str, video: dict) -> dict:
    stats = video.get("statistics") or {}
    created = int(video.get("create_time") or 0)
    products = anchors(video)
    duration = (video.get("video") or {}).get("duration")
    return {
        "handle": handle,
        "video_id": str(video.get("aweme_id") or ""),
        "posted_at": datetime.fromtimestamp(created, timezone.utc).replace(tzinfo=None) if created else None,
        "duration_sec": round(duration / 1000.0, 3) if isinstance(duration, (int, float)) else None,
        "desc": (video.get("desc") or "").replace("\n", " ").strip(),
        "play_count": stats.get("play_count"),
        "digg_count": stats.get("digg_count"),
        "comment_count": stats.get("comment_count"),
        "share_count": stats.get("share_count"),
        "collect_count": stats.get("collect_count"),
        "is_shoppable": bool(products),
        "product_ids": ", ".join(item["product_id"] for item in products if item["product_id"]),
        "product_titles": ", ".join(item["title"] for item in products if item["title"]),
        "categories": ", ".join(dict.fromkeys(name for item in products for name in item["categories"])),
        "seller_ids": ", ".join(dict.fromkeys(item["seller_id"] for item in products if item["seller_id"])),
        "price": next((item["price"] for item in products if item["price"]), None),
        "currency": next((item["currency"] for item in products if item["currency"]), ""),
    }


def pull_handle(api: TikHub, handle: str) -> list[dict]:
    rows = []
    seen = set()
    cursor = 0
    for _call in range(PAGE_CALLS):
        videos, cursor = api.page(handle, cursor)
        if not videos:
            break
        for video in videos:
            video_id = str(video.get("aweme_id") or "")
            if not video_id or video_id in seen:
                continue
            seen.add(video_id)
            rows.append(video_row(handle, video))
            if len(rows) >= TARGET:
                break
        if len(rows) >= TARGET or not cursor:
            break
        time.sleep(0.15)
    print(f"@{handle} videos {len(rows)}", flush=True)
    return rows


def read_handles(args: argparse.Namespace) -> list[str]:
    raws: list[str] = []
    for raw in args.handles:
        raws.extend(part.strip() for part in raw.split(","))
    if args.file:
        for line in Path(args.file).read_text().splitlines():
            line = line.split("#", 1)[0].strip()
            if line:
                raws.extend(part.strip() for part in line.split(","))
    handles = []
    seen = set()
    for handle in raws:
        key = handle.lstrip("@").strip()
        if key and key.lower() not in seen:
            seen.add(key.lower())
            handles.append(key)
    return handles


def write_xlsx(path: Path, rows: list[dict]) -> None:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter

    book = Workbook()
    sheet = book.active
    sheet.title = "Videos"
    header_font = Font(name="Arial", bold=True, color="FFFFFF", size=10)
    header_fill = PatternFill("solid", fgColor="1F2937")
    cell_font = Font(name="Arial", size=10)
    thin = Border(
        left=Side(style="thin", color="E5E7EB"),
        right=Side(style="thin", color="E5E7EB"),
        top=Side(style="thin", color="E5E7EB"),
        bottom=Side(style="thin", color="E5E7EB"),
    )
    for col, name in enumerate(HEADERS, 1):
        cell = sheet.cell(1, col, name)
        cell.font = header_font
        cell.fill = header_fill
        cell.alignment = Alignment(vertical="center", wrap_text=True)
    for index, row in enumerate(rows):
        excel_row = index + 2
        values = [row[name] if name != "engagement_rate" else None for name in HEADERS]
        for col, value in enumerate(values, 1):
            cell = sheet.cell(excel_row, col, value)
            cell.font = cell_font
            cell.border = thin
        sheet.cell(excel_row, 11, f'=IF(OR(F{excel_row}="",F{excel_row}=0),"",(G{excel_row}+H{excel_row}+I{excel_row})/F{excel_row})')
        sheet.cell(excel_row, 3).number_format = "YYYY-MM-DD HH:MM"
        sheet.cell(excel_row, 4).number_format = "0.00"
        for col in (6, 7, 8, 9, 10):
            sheet.cell(excel_row, col).number_format = "#,##0"
        sheet.cell(excel_row, 11).number_format = "0.00%"
        sheet.cell(excel_row, 17).number_format = "0.00"
    sheet.row_dimensions[1].height = 32
    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = f"A1:{get_column_letter(len(HEADERS))}{max(len(rows) + 1, 2)}"
    sheet.column_dimensions["A"].width = 22
    sheet.column_dimensions["E"].width = 48
    sheet.column_dimensions["N"].width = 36
    sheet.column_dimensions["O"].width = 28
    path.parent.mkdir(parents=True, exist_ok=True)
    book.save(path)


def main() -> None:
    parser = argparse.ArgumentParser(description="Pull up to 10 recent TikHub videos per handle.")
    parser.add_argument("handles", nargs="*")
    parser.add_argument("--file")
    parser.add_argument("--out", default=str(ROOT / "scripts/data/tikhub-recent-videos.xlsx"))
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    handles = read_handles(args)
    if not handles:
        parser.error("pass handles or --file")
    print(f"handles {len(handles)}  max ${len(handles) * PAGE_CALLS * 0.001:.3f}  ($0.001 each)", flush=True)
    if args.dry_run:
        return
    key = env_value("TIKHUB_API_KEY")
    if not key:
        raise SystemExit("Set TIKHUB_API_KEY.")
    try:
        import openpyxl  # noqa: F401
    except ImportError as error:
        raise SystemExit("openpyxl is required: python3 -m pip install openpyxl") from error
    api = TikHub(key)
    before = api.balance()
    rows = []
    for handle in handles:
        rows.extend(pull_handle(api, handle))
    write_xlsx(Path(args.out), rows)
    after = api.balance()
    spent = None if before is None or after is None else round(before - after, 4)
    print(f"wrote {args.out} videos {len(rows)} balance ${before} -> ${after} spent ${spent}", flush=True)


if __name__ == "__main__":
    main()
