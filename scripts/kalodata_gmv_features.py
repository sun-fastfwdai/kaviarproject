#!/usr/bin/env python3
"""Kalodata features for a GMV model, about $0.02 per creator.

Two calls per handle. The creator lookup returns 30-day GMV, followers,
growth, and category. The first video-rank page returns up to 100 videos,
highest 30-day GMV first, with views, engagement, ad share, and ads ROAS.
Ad spend, organic GMV, and paid GMV are formulas:

    ad_spend = gmv_30d * ad_revenue_share / ads_roas

That spend is Kalodata's estimate, not Seller Center GMV Max spend. Blank
columns need a call this budget does not make: 7-day windows, units, CPA,
and per-video GPM.

    python3 scripts/kalodata_gmv_features.py serena_258 emily_shopping --out features.xlsx
    python3 scripts/kalodata_gmv_features.py --file handles.txt --out features.xlsx

``--file`` is one handle per line. ``@`` is optional. ``#`` comments are ignored.
"""

from __future__ import annotations

import argparse
import json
import os
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
KALODATA = "https://www.kalodata.com/openapi/v1"
USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
)
HIT_GMV = 100
CREDIT_USD = 0.10

CREATOR_HEADERS = [
    "creator_id", "handle", "nickname", "tier", "followers", "category", "videos_30d",
    "gmv_30d", "revenue_growth_rate", "median_gmv_per_video", "p75_gmv_per_video",
    "hit_rate", "video_row_start", "video_row_end",
]
VIDEO_HEADERS = [
    "creator_id", "handle", "video_id", "video_title", "posted_at", "video_age_days",
    "views_30d", "digg_30d", "comment_30d", "share_30d", "engagement_rate", "gmv_30d",
    "is_ad", "ad_revenue_share", "ad_view_share", "ads_roas", "ad_spend", "organic_gmv",
    "paid_gmv", "ai_video",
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


def num(value):
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def share(value):
    number = num(value)
    if number is None or number < 0:
        return None
    if number == 0:
        return 0.0
    if number <= 1:
        return number
    return min(number / 100.0, 1.0)


def percent(value):
    number = num(value)
    if number is None:
        return None
    if abs(number) <= 1:
        return number
    return number / 100.0


def tier_of(gmv: float | None) -> int | None:
    if gmv is None:
        return None
    for tier, cut in enumerate((1000, 5000, 25000, 60000, 150000, 400000, 1500000)):
        if gmv < cut:
            return tier
    return 7


def request_json(url: str, headers: dict, body: dict | None) -> dict:
    data = None if body is None else json.dumps(body).encode()
    sent = dict(headers)
    if body is not None:
        sent["content-type"] = "application/json;charset=UTF-8"
    for attempt in range(4):
        req = urllib.request.Request(url, data=data, headers=sent, method="POST" if body else "GET")
        try:
            with urllib.request.urlopen(req, timeout=60) as response:
                payload = json.loads(response.read().decode())
                return payload if isinstance(payload, dict) else {}
        except urllib.error.HTTPError as error:
            raw = error.read().decode("utf-8", errors="replace")
            try:
                payload = json.loads(raw)
            except json.JSONDecodeError:
                payload = {"message": raw[:300]}
            if error.code in {429, 500, 502, 503, 504} and attempt < 3:
                time.sleep(1.5 * (attempt + 1))
                continue
            return payload if isinstance(payload, dict) else {}
        except (TimeoutError, urllib.error.URLError):
            if attempt < 3:
                time.sleep(1.5 * (attempt + 1))
                continue
            return {}
    return {}


class Kalodata:
    def __init__(self, key: str, region: str) -> None:
        self.headers = {"secret-key": key, "User-Agent": USER_AGENT, "Accept": "application/json"}
        self.region = region

    def balance(self) -> float | None:
        payload = request_json(KALODATA + "/credit/balance", self.headers, None)
        data = payload.get("data") if isinstance(payload, dict) else None
        if isinstance(data, dict) and data.get("totalRemain") is not None:
            return float(data["totalRemain"])
        return None

    def post(self, path: str, body: dict) -> dict:
        last: dict = {}
        for attempt in range(4):
            payload = request_json(KALODATA + path, self.headers, body)
            message = str(payload.get("message") or "")
            if "credit" in message.lower() or "balance" in message.lower():
                raise SystemExit(message)
            data = payload.get("data")
            if isinstance(data, list) and data:
                return payload
            last = payload
            if "not found" in message.lower() and attempt >= 1:
                return last
            time.sleep(1.2 * (attempt + 1))
        return last

    def find(self, handle: str) -> dict | None:
        payload = self.post(
            "/tiktok/creator/rank",
            {
                "region": self.region,
                "language": "en-US",
                "currency": "USD",
                "date_range": "last30Day",
                "keyword": handle,
                "page_number": 1,
                "page_size": 5,
                "need_category": 1,
                "sort_field": {"field": "revenue", "type": "DESC"},
            },
        )
        rows = payload.get("data") if isinstance(payload.get("data"), list) else []
        wanted = handle.lstrip("@").lower()
        for row in rows:
            if str(row.get("creator_handle") or "").lstrip("@").lower() == wanted:
                return row
        return rows[0] if len(rows) == 1 else None

    def videos(self, creator_id: str) -> list[dict]:
        payload = self.post(
            "/tiktok/video/rank",
            {
                "region": self.region,
                "language": "en-US",
                "currency": "USD",
                "date_range": "last30Day",
                "creator_id": creator_id,
                "page_number": 1,
                "page_size": 100,
                "sort_field": {"field": "revenue", "type": "DESC"},
            },
        )
        rows = payload.get("data") if isinstance(payload.get("data"), list) else []
        return rows


def category_names(row: dict) -> str:
    raw = row.get("category_list")
    if not isinstance(raw, list):
        return ""
    names = []
    for item in raw:
        if isinstance(item, str) and item:
            names.append(item)
        elif isinstance(item, dict) and (item.get("category_name") or item.get("name")):
            names.append(str(item.get("category_name") or item.get("name")))
    return ", ".join(dict.fromkeys(names))


def parse_date(value):
    if not value:
        return None
    text = str(value).strip()
    for fmt in ("%Y/%m/%d %H:%M:%S", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d"):
        try:
            return datetime.strptime(text, fmt)
        except ValueError:
            continue
    return None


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


def pull_one(api: Kalodata, handle: str) -> tuple[dict, list[dict]] | None:
    found = api.find(handle)
    if not found:
        print(f"@{handle}: not on the US last-30-day rank", flush=True)
        return None
    creator_id = str(found.get("creator_id") or "")
    canonical = str(found.get("creator_handle") or handle).lstrip("@")
    rows = api.videos(creator_id)
    print(f"@{canonical} videos {len(rows)}", flush=True)
    gmv = num(found.get("revenue"))
    creator = {
        "creator_id": creator_id,
        "handle": canonical,
        "nickname": found.get("creator_nickname") or "",
        "tier": tier_of(gmv),
        "followers": num(found.get("creator_followers")),
        "category": category_names(found),
        "gmv_30d": gmv,
        "revenue_growth_rate": percent(found.get("revenue_growth_rate")),
        "video_count": len(rows),
    }
    videos = []
    for row in rows:
        videos.append(
            {
                "creator_id": creator_id,
                "handle": canonical,
                "video_id": str(row.get("video_id") or ""),
                "video_title": row.get("video_title") or "",
                "posted_at": parse_date(row.get("publish_date")),
                "views_30d": num(row.get("views")),
                "digg_30d": num(row.get("digg_count")),
                "comment_30d": num(row.get("comment_count")),
                "share_30d": num(row.get("share_count")),
                "gmv_30d": num(row.get("revenue")) or 0,
                "is_ad": num(row.get("ad")),
                "ad_revenue_share": share(row.get("ad_revenue_ratio")),
                "ad_view_share": share(row.get("ad_view_ratio")),
                "ads_roas": num(row.get("ads_roas")),
                "ai_video": num(row.get("ai_video")),
            }
        )
    return creator, videos


def write_xlsx(path: Path, creators: list[dict], videos: list[dict], pulled: datetime) -> None:
    from openpyxl import Workbook
    from openpyxl.comments import Comment
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter

    book = Workbook()
    header_font = Font(name="Arial", bold=True, color="FFFFFF", size=10)
    header_fill = PatternFill("solid", fgColor="1F2937")
    cell_font = Font(name="Arial", size=10)
    thin = Border(
        left=Side(style="thin", color="E5E7EB"),
        right=Side(style="thin", color="E5E7EB"),
        top=Side(style="thin", color="E5E7EB"),
        bottom=Side(style="thin", color="E5E7EB"),
    )

    def style_header(sheet, headers, comments=None):
        for col, name in enumerate(headers, 1):
            cell = sheet.cell(1, col, name)
            cell.font = header_font
            cell.fill = header_fill
            cell.alignment = Alignment(vertical="center", wrap_text=True)
            if comments and name in comments:
                cell.comment = Comment(comments[name], "Kay")
        sheet.row_dimensions[1].height = 32
        sheet.freeze_panes = "A2"
        sheet.auto_filter.ref = f"A1:{get_column_letter(len(headers))}{max(sheet.max_row, 2)}"
        for row in sheet.iter_rows(min_row=2, max_row=max(sheet.max_row, 2), max_col=len(headers)):
            for cell in row:
                cell.font = cell_font
                cell.border = thin

    notes = book.active
    notes.title = "Notes"
    notes["A1"] = "Kalodata GMV features"
    notes["A1"].font = Font(name="Arial", bold=True, size=16)
    notes["A2"] = "Pulled at (UTC)"
    notes["B2"] = pulled.date()
    notes["B2"].number_format = "YYYY-MM-DD"
    notes["A12"] = "Hit-rate threshold, video GMV last 30 days (USD)"
    notes["B12"] = HIT_GMV
    notes["B12"].number_format = '"$"#,##0'
    notes["A3"] = (
        "Two Kalodata calls per creator, $0.02. Videos are the first rank page, at most 100, "
        "highest 30-day GMV first. ad_spend = gmv_30d × ad_revenue_share / ads_roas. "
        "That is Kalodata's estimate, not Seller Center spend. "
        "7-day fields, units, CPA, and per-video GPM are not fetched."
    )
    notes["A3"].alignment = Alignment(wrap_text=True, vertical="center")
    notes.merge_cells("A3:F3")
    notes.row_dimensions[3].height = 48
    notes.column_dimensions["A"].width = 42
    for cell in (notes["A2"], notes["A3"], notes["A12"], notes["B2"], notes["B12"]):
        cell.font = Font(name="Arial", size=10)

    offset = 2
    blocks = []
    for creator in creators:
        count = creator["video_count"]
        start = offset if count else 0
        end = offset + count - 1 if count else 0
        offset += count
        blocks.append((start, end))

    creators_sheet = book.create_sheet("Creators", 0)
    for col, name in enumerate(CREATOR_HEADERS, 1):
        creators_sheet.cell(1, col, name)
    for index, creator in enumerate(creators):
        excel_row = index + 2
        start, end = blocks[index]
        values = [
            creator["creator_id"], creator["handle"], creator["nickname"], creator["tier"],
            creator["followers"], creator["category"], None, creator["gmv_30d"],
            creator["revenue_growth_rate"], None, None, None, start or None, end or None,
        ]
        for col, value in enumerate(values, 1):
            creators_sheet.cell(excel_row, col, value)
        creators_sheet.cell(excel_row, 7, f'=COUNTIF(Videos!$A$2:$A$100000,A{excel_row})')
        if start and end:
            creators_sheet.cell(excel_row, 10, f'=MEDIAN(Videos!$L${start}:$L${end})')
            creators_sheet.cell(excel_row, 11, f'=PERCENTILE(Videos!$L${start}:$L${end},0.75)')
        creators_sheet.cell(
            excel_row, 12,
            f'=IF(G{excel_row}=0,"",COUNTIFS(Videos!$A$2:$A$100000,A{excel_row},Videos!$L$2:$L$100000,">="&Notes!$B$12)/G{excel_row})',
        )
    style_header(creators_sheet, CREATOR_HEADERS, {
        "videos_30d": "Videos on the first rank page, not the full catalog.",
        "hit_rate": "Share of those videos with 30-day GMV at least Notes!B12.",
        "gmv_30d": "Creator revenue for the last 30 days, all channels.",
    })
    for row in range(2, len(creators) + 2):
        creators_sheet.cell(row, 5).number_format = "#,##0"
        creators_sheet.cell(row, 7).number_format = "#,##0"
        for col in (8, 10, 11):
            creators_sheet.cell(row, col).number_format = '"$"#,##0.00'
        for col in (9, 12):
            creators_sheet.cell(row, col).number_format = "0.0%"
    creators_sheet.column_dimensions["A"].width = 22
    creators_sheet.column_dimensions["B"].width = 22
    creators_sheet.column_dimensions["F"].width = 36

    videos_sheet = book.create_sheet("Videos")
    for col, name in enumerate(VIDEO_HEADERS, 1):
        videos_sheet.cell(1, col, name)
    for index, row in enumerate(videos):
        excel_row = index + 2
        values = [
            row["creator_id"], row["handle"], row["video_id"], row["video_title"], row["posted_at"],
            None, row["views_30d"], row["digg_30d"], row["comment_30d"], row["share_30d"], None,
            row["gmv_30d"], row["is_ad"], row["ad_revenue_share"], row["ad_view_share"], row["ads_roas"],
            None, None, None, row["ai_video"],
        ]
        for col, value in enumerate(values, 1):
            videos_sheet.cell(excel_row, col, value)
        videos_sheet.cell(excel_row, 6, f'=IF(E{excel_row}="","",Notes!$B$2-E{excel_row})')
        videos_sheet.cell(excel_row, 11, f'=IF(OR(G{excel_row}="",G{excel_row}=0),"",(H{excel_row}+I{excel_row}+J{excel_row})/G{excel_row})')
        videos_sheet.cell(excel_row, 17, f'=IF(OR(P{excel_row}="",P{excel_row}<=0,N{excel_row}=""),"",L{excel_row}*N{excel_row}/P{excel_row})')
        videos_sheet.cell(excel_row, 18, f'=IF(N{excel_row}="","",L{excel_row}*(1-N{excel_row}))')
        videos_sheet.cell(excel_row, 19, f'=IF(N{excel_row}="","",L{excel_row}*N{excel_row})')
    style_header(videos_sheet, VIDEO_HEADERS, {
        "ad_spend": "gmv_30d × ad_revenue_share / ads_roas. Kalodata estimate, not Seller Center spend.",
    })
    for row in range(2, len(videos) + 2):
        videos_sheet.cell(row, 5).number_format = "YYYY-MM-DD HH:MM"
        videos_sheet.cell(row, 6).number_format = "0"
        videos_sheet.cell(row, 16).number_format = "0.00"
        for col in (7, 8, 9, 10, 13, 20):
            videos_sheet.cell(row, col).number_format = "#,##0"
        for col in (11, 14, 15):
            videos_sheet.cell(row, col).number_format = "0.0%"
        for col in (12, 17, 18, 19):
            videos_sheet.cell(row, col).number_format = '"$"#,##0.00'
    videos_sheet.column_dimensions["D"].width = 48
    videos_sheet.column_dimensions["A"].width = 22
    videos_sheet.column_dimensions["B"].width = 22
    path.parent.mkdir(parents=True, exist_ok=True)
    book.save(path)


def main() -> None:
    parser = argparse.ArgumentParser(description="Pull Kalodata GMV features for about $0.02 per creator.")
    parser.add_argument("handles", nargs="*")
    parser.add_argument("--file")
    parser.add_argument("--out", default=str(ROOT / "scripts/data/kalodata-gmv-features.xlsx"))
    parser.add_argument("--region", default="US")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    handles = read_handles(args)
    if not handles:
        parser.error("pass handles or --file")
    print(f"handles {len(handles)}  max ${len(handles) * 0.02:.2f}  ($0.02 each)", flush=True)
    if args.dry_run:
        return
    key = env_value("KALODATA_API_KEY")
    if not key:
        raise SystemExit("Set KALODATA_API_KEY.")
    try:
        import openpyxl  # noqa: F401
    except ImportError as error:
        raise SystemExit("openpyxl is required: python3 -m pip install openpyxl") from error
    api = Kalodata(key, args.region)
    before = api.balance()
    creators, videos = [], []
    for handle in handles:
        pulled = pull_one(api, handle)
        if pulled is None:
            continue
        creator, rows = pulled
        creators.append(creator)
        videos.extend(rows)
    if not creators:
        raise SystemExit("No creators found.")
    write_xlsx(Path(args.out), creators, videos, datetime.now(timezone.utc).replace(tzinfo=None))
    after = api.balance()
    spent = None if before is None or after is None else round(before - after, 1)
    dollars = None if spent is None else round(spent * CREDIT_USD, 2)
    print(f"wrote {args.out} creators {len(creators)} videos {len(videos)} credits {before} -> {after} spent {spent} (${dollars})", flush=True)


if __name__ == "__main__":
    main()
