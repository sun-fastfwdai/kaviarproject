#!/usr/bin/env python3
"""Last-30-day shoppable videos for a list of TikTok handles.

One row per video Kalodata returns, including videos with zero GMV. Ads and
organic videos are both kept. ``video_roas`` is video GMV divided by estimated
ad spend, and it is blank when that spend is zero.

    export KALODATA_API_KEY=...
    export TIKHUB_API_KEY=...
    python3 scripts/kalodata_handle_videos.py serena_258 other --out videos.xlsx
    python3 scripts/kalodata_handle_videos.py --file handles.txt --out videos.xlsx

``--file`` is one handle per line. ``@`` is optional. Blank lines and ``#``
comments are ignored.

Kalodata creator lookup and video rank are 0.1 credit per 100 rows. Each
video detail, which supplies ``product_price``, is another 0.1 credit.
TikHub category pages are $0.001 each. ``--max-credits`` stops detail calls
after that much Kalodata spend; rank calls still finish and price stays blank.
``--no-price`` skips detail entirely.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

sys.path.insert(0, str(Path(__file__).resolve().parent))

import creator_pull_lib as lib

KALODATA = "https://www.kalodata.com/openapi/v1"
TIKHUB_VIDEOS = "https://api.tikhub.io/api/v1/tiktok/app/v3/fetch_user_post_videos"
USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
)
PAGE_CAP = 20
TIKHUB_PAGE_CAP = 40
FIELDS = (
    "handle",
    "creator_id",
    "video_id",
    "product_category",
    "product_price",
    "video_gmv",
    "video_views",
    "ad_spend",
    "video_roas",
    "posted_at",
)


class StopPull(Exception):
    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


def normalize_handle(raw: str) -> str:
    return raw.strip().lstrip("@").lower()


def read_handles(text: str) -> list[str]:
    handles: list[str] = []
    seen: set[str] = set()
    for line in text.splitlines():
        body = line.split("#", 1)[0]
        for part in body.replace(",", " ").split():
            handle = normalize_handle(part)
            if handle and handle not in seen:
                seen.add(handle)
                handles.append(handle)
    return handles


def number(value: Any) -> Optional[float]:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def fraction(value: Any) -> float:
    """Kalodata ratios arrive as 28.6 for 28.6%. A 0–1 value stays."""
    parsed = number(value)
    if parsed is None or parsed <= 0:
        return 0.0
    if parsed <= 1:
        return parsed
    return min(parsed / 100.0, 1.0)


def ad_spend(revenue: Any, is_ad: Any, roas: Any, ad_revenue_ratio: Any) -> Optional[float]:
    """Estimated spend. Zero when the video was not an ad. None when it was an ad but the ratio is missing."""
    if number(is_ad) != 1:
        return 0.0
    gmv = number(revenue) or 0.0
    rate = number(roas) or 0.0
    share = fraction(ad_revenue_ratio)
    if gmv <= 0 or rate <= 0 or share <= 0:
        return None
    return gmv * share / rate


def product_price(revenue: Any, units: Any) -> Optional[float]:
    gmv = number(revenue)
    sold = number(units)
    if gmv is None or sold is None or sold <= 0:
        return None
    return gmv / sold


def category_label(products: list[dict]) -> Optional[str]:
    leaves: list[str] = []
    for product in products:
        categories = product.get("categories") or []
        if categories:
            leaves.append(str(categories[-1]))
    unique = list(dict.fromkeys(leaves))
    return ", ".join(unique) or None


def parse_posted(value: Any) -> Optional[datetime]:
    if not value:
        return None
    for fmt in ("%Y/%m/%d %H:%M:%S", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d"):
        try:
            return datetime.strptime(str(value).strip(), fmt)
        except ValueError:
            continue
    return None


def _json_field(value: Any) -> Any:
    if isinstance(value, str) and value[:1] in "[{":
        try:
            return json.loads(value)
        except json.JSONDecodeError:
            return None
    return value if isinstance(value, (dict, list)) else None


def anchors_of(video: dict) -> list[dict]:
    found = []
    for anchor in video.get("anchors") or []:
        if anchor.get("type") != 35 and anchor.get("component_key") != "anchor_complex_shop":
            continue
        items = _json_field(anchor.get("extra")) or []
        if isinstance(items, dict):
            items = [items]
        for item in items if isinstance(items, list) else []:
            if not isinstance(item, dict):
                continue
            inner = _json_field(item.get("extra")) or {}
            if not isinstance(inner, dict):
                inner = {}
            categories = [
                str(category.get("category_name"))
                for category in inner.get("categories") or []
                if isinstance(category, dict) and category.get("category_name")
            ]
            found.append({"categories": categories})
    return found


def _env(name: str) -> str:
    found = (os.environ.get(name) or "").strip()
    if found:
        return found
    env_path = Path(__file__).resolve().parents[1] / ".env.local"
    if not env_path.exists():
        return ""
    for line in env_path.read_text().splitlines():
        if line.startswith(f"{name}="):
            return line.split("=", 1)[1].strip().strip('"').strip("'")
    return ""


def _request(url: str, headers: dict, data: Optional[bytes], method: str) -> dict:
    request = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        raw = error.read().decode("utf-8", errors="replace")[:500]
        try:
            payload = json.loads(raw)
        except json.JSONDecodeError:
            payload = {"success": False, "message": raw, "code": error.code}
    if not isinstance(payload, dict):
        raise StopPull(f"{url} returned an unexpected payload")
    return payload


def _kalodata(key: str, path: str, body: dict) -> dict:
    last: dict = {}
    for attempt in range(4):
        payload = _request(
            KALODATA + path,
            {
                "secret-key": key,
                "content-type": "application/json;charset=UTF-8",
                "User-Agent": USER_AGENT,
                "Accept": "application/json",
            },
            json.dumps(body).encode("utf-8"),
            "POST",
        )
        message = str(payload.get("message") or "")
        if lib.is_credit_error(message, payload.get("code")):
            raise StopPull(message)
        data = payload.get("data")
        if (isinstance(data, list) and data) or (isinstance(data, dict) and data):
            return payload
        last = payload
        if "not found" in message.lower() and attempt >= 2:
            return payload
        time.sleep(1.2 * (attempt + 1))
    return last


def _base() -> dict:
    return {"region": "US", "language": "en-US", "currency": "USD", "date_range": "last30Day"}


def find_creator(key: str, handle: str) -> Optional[dict]:
    payload = _kalodata(
        key,
        "/tiktok/creator/rank",
        dict(
            _base(),
            keyword=handle,
            page_number=1,
            page_size=5,
            need_category=1,
            sort_field={"field": "revenue", "type": "DESC"},
        ),
    )
    for row in payload.get("data") or []:
        if normalize_handle(str(row.get("creator_handle") or "")) == handle:
            return row
    return None


def video_pages(key: str, creator_id: str) -> list[dict]:
    rows: list[dict] = []
    for page in range(1, PAGE_CAP + 1):
        payload = _kalodata(
            key,
            "/tiktok/video/rank",
            dict(
                _base(),
                creator_id=creator_id,
                page_number=page,
                page_size=100,
                sort_field={"field": "revenue", "type": "DESC"},
            ),
        )
        batch = payload.get("data") if isinstance(payload.get("data"), list) else []
        if not batch:
            break
        rows.extend(batch)
        print(f"  video page {page}: {len(batch)}", file=sys.stderr)
        if len(batch) < 100:
            break
        time.sleep(0.3)
    return rows


def video_detail(key: str, video_id: str) -> dict:
    payload = _kalodata(key, "/tiktok/video/detail", dict(_base(), video_id=video_id))
    data = payload.get("data")
    return data if isinstance(data, dict) else {}


def tikhub_categories(key: str, handle: str, wanted: set[str]) -> dict[str, str]:
    found: dict[str, str] = {}
    cursor = 0
    cutoff = int((datetime.now(timezone.utc) - timedelta(days=45)).timestamp())
    for _page in range(TIKHUB_PAGE_CAP):
        if len(found) >= len(wanted):
            break
        query = urllib.parse.urlencode(
            {"unique_id": handle, "count": 20, "max_cursor": cursor, "sort_type": 0}
        )
        payload = _request(
            f"{TIKHUB_VIDEOS}?{query}",
            {
                "Authorization": f"Bearer {key}",
                "User-Agent": USER_AGENT,
                "Accept": "application/json",
            },
            None,
            "GET",
        )
        data = payload.get("data") if isinstance(payload.get("data"), dict) else {}
        batch = data.get("aweme_list") or []
        if not batch:
            break
        oldest = None
        for video in batch:
            created = int(video.get("create_time") or 0)
            oldest = created if oldest is None else min(oldest, created)
            video_id = str(video.get("aweme_id") or "")
            if video_id in wanted and video_id not in found:
                found[video_id] = category_label(anchors_of(video)) or ""
        if oldest and oldest < cutoff:
            break
        if not data.get("has_more"):
            break
        cursor = data.get("max_cursor") or 0
        if not cursor:
            break
        time.sleep(0.25)
    return found


def rows_for_handle(
    kalodata_key: str,
    tikhub_key: str,
    handle: str,
    *,
    prices: bool,
    credits: list[float],
    max_credits: float,
) -> list[dict]:
    creator = find_creator(kalodata_key, handle)
    credits[0] += lib.KALODATA_CREDIT
    if creator is None:
        print(f"{handle}: not on the Kalodata last-30-day rank", file=sys.stderr)
        return []
    creator_id = str(creator.get("creator_id") or "")
    videos = video_pages(kalodata_key, creator_id)
    credits[0] += lib.KALODATA_CREDIT * max(1, (len(videos) + 99) // 100)
    categories = tikhub_categories(tikhub_key, handle, {str(video.get("video_id")) for video in videos})
    rows = []
    for video in videos:
        video_id = str(video.get("video_id") or "")
        gmv = number(video.get("revenue")) or 0.0
        price = None
        if prices and credits[0] + lib.KALODATA_CREDIT <= max_credits:
            detail = video_detail(kalodata_key, video_id)
            credits[0] += lib.KALODATA_CREDIT
            price = product_price(detail.get("revenue"), detail.get("sales_volumn"))
            time.sleep(0.2)
        rows.append(
            {
                "handle": handle,
                "creator_id": creator_id,
                "video_id": video_id,
                "product_category": categories.get(video_id) or None,
                "product_price": price,
                "video_gmv": gmv,
                "video_views": number(video.get("views")) or 0,
                "ad_spend": ad_spend(gmv, video.get("ad"), video.get("ads_roas"), video.get("ad_revenue_ratio")),
                "posted_at": parse_posted(video.get("publish_date")),
            }
        )
    rows.sort(key=lambda row: (-(row["video_gmv"] or 0), row["video_id"]))
    print(f"{handle}: {len(rows)} videos", file=sys.stderr)
    return rows


def write_workbook(rows: list[dict], path: Path) -> None:
    try:
        from openpyxl import Workbook
        from openpyxl.comments import Comment
        from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    except ImportError as error:
        raise SystemExit("openpyxl is required: python3 -m pip install openpyxl") from error

    book = Workbook()
    sheet = book.active
    sheet.title = "Videos"
    header_font = Font(name="Arial", bold=True, color="FFFFFF", size=10)
    header_fill = PatternFill("solid", fgColor="1F2937")
    body = Font(name="Arial", size=10)
    thin = Border(
        left=Side(style="thin", color="E5E7EB"),
        right=Side(style="thin", color="E5E7EB"),
        top=Side(style="thin", color="E5E7EB"),
        bottom=Side(style="thin", color="E5E7EB"),
    )
    comments = {
        "product_category": "Most specific TikHub shoppable category. Blank when the post had no product anchor.",
        "product_price": "Last-30-day video GMV divided by units from Kalodata video detail.",
        "ad_spend": "0 when Kalodata did not mark the video as an ad. Otherwise GMV times the ad revenue share divided by ads_roas.",
        "video_roas": "video_gmv / ad_spend. Blank when ad spend is 0 or unknown.",
    }
    for col, name in enumerate(FIELDS, 1):
        cell = sheet.cell(1, col, name)
        cell.font = header_font
        cell.fill = header_fill
        cell.alignment = Alignment(vertical="center", wrap_text=True)
        if name in comments:
            cell.comment = Comment(comments[name], "Kay")
    sheet.row_dimensions[1].height = 30
    for index, row in enumerate(rows):
        excel_row = index + 2
        values = [row[name] for name in FIELDS if name != "video_roas"]
        # FIELDS order has video_roas before posted_at, so write explicitly.
        ordered = [
            row["handle"],
            row["creator_id"],
            row["video_id"],
            row["product_category"],
            row["product_price"],
            row["video_gmv"],
            row["video_views"],
            row["ad_spend"],
            None,
            row["posted_at"],
        ]
        for col, value in enumerate(ordered, 1):
            cell = sheet.cell(excel_row, col, value)
            cell.font = body
            cell.border = thin
            cell.alignment = Alignment(vertical="center")
        sheet.cell(excel_row, 9, f'=IF(OR(H{excel_row}="",H{excel_row}=0),"",F{excel_row}/H{excel_row})')
        sheet.cell(excel_row, 9).font = body
        sheet.cell(excel_row, 9).border = thin
        sheet.cell(excel_row, 5).number_format = '"$"#,##0.00'
        sheet.cell(excel_row, 6).number_format = '"$"#,##0.00'
        sheet.cell(excel_row, 7).number_format = "#,##0"
        sheet.cell(excel_row, 8).number_format = '"$"#,##0.00'
        sheet.cell(excel_row, 9).number_format = "0.00"
        sheet.cell(excel_row, 10).number_format = "YYYY-MM-DD HH:MM"
    del values
    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = f"A1:J{max(len(rows) + 1, 2)}"
    sheet.sheet_view.showGridLines = False
    for col, width in {"A": 18, "B": 22, "C": 22, "D": 32, "E": 15, "F": 14, "G": 14, "H": 14, "I": 12, "J": 20}.items():
        sheet.column_dimensions[col].width = width
    sheet.page_setup.orientation = "landscape"
    sheet.page_setup.fitToPage = True
    sheet.page_setup.fitToWidth = 1
    sheet.page_setup.fitToHeight = 0
    sheet.sheet_properties.pageSetUpPr.fitToPage = True
    sheet.page_setup.paperSize = sheet.PAPERSIZE_TABLOID
    sheet.oddFooter.right.text = "Page &P of &N"

    notes = book.create_sheet("Notes")
    notes.sheet_view.showGridLines = False
    notes["A1"] = "Last 30 days, every returned video"
    notes["A1"].font = Font(name="Arial", bold=True, size=16)
    note_lines = [
        "Filter the handle column. Rows include videos with zero GMV. Ads and organic videos are both kept.",
        "gross_margin and target_roas are brand inputs. They are not in Kalodata or TikHub.",
        "product_price is blank when --no-price was set or the detail budget ran out.",
    ]
    for index, line in enumerate(note_lines, 3):
        notes.cell(index, 1, line).font = Font(name="Arial", size=10)
        notes.cell(index, 1).alignment = Alignment(wrap_text=True, vertical="center")
        notes.row_dimensions[index].height = 28
        notes.merge_cells(start_row=index, start_column=1, end_row=index, end_column=6)
    notes.column_dimensions["A"].width = 140
    path.parent.mkdir(parents=True, exist_ok=True)
    book.save(path)


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("handles", nargs="*", help="TikTok handles, with or without @")
    parser.add_argument("--file", type=Path, default=None, help="text file, one handle per line")
    parser.add_argument("--out", type=Path, default=Path("handle-videos.xlsx"))
    parser.add_argument("--max-credits", type=float, default=25, help="stop video-detail calls after this much Kalodata spend")
    parser.add_argument("--no-price", action="store_true", help="skip video detail, so product_price stays blank")
    return parser


def main(argv: Optional[list[str]] = None) -> int:
    args = _parser().parse_args(argv)
    handles = [normalize_handle(handle) for handle in args.handles]
    if args.file:
        handles.extend(read_handles(args.file.read_text()))
    deduped: list[str] = []
    seen: set[str] = set()
    for handle in handles:
        if handle and handle not in seen:
            seen.add(handle)
            deduped.append(handle)
    if not deduped:
        print("pass handles, or --file handles.txt", file=sys.stderr)
        return 2
    if args.max_credits < 0:
        print("--max-credits must be >= 0", file=sys.stderr)
        return 2
    kalodata_key = _env("KALODATA_API_KEY")
    tikhub_key = _env("TIKHUB_API_KEY")
    if not kalodata_key or not tikhub_key:
        print("KALODATA_API_KEY and TIKHUB_API_KEY are required", file=sys.stderr)
        return 2
    credits = [0.0]
    rows: list[dict] = []
    try:
        for handle in deduped:
            rows.extend(
                rows_for_handle(
                    kalodata_key,
                    tikhub_key,
                    handle,
                    prices=not args.no_price,
                    credits=credits,
                    max_credits=args.max_credits,
                )
            )
    except StopPull as error:
        print(error.message, file=sys.stderr)
        if not rows:
            return 1
    write_workbook(rows, args.out)
    print(f"wrote {args.out} rows {len(rows)} kalodata_credits {credits[0]:.1f}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
