#!/usr/bin/env python3
"""Write the same workbook as kalodata-input-sample-10.xlsx, for about $0.025 a creator.

The 10-creator sample cost $2.56 because each person paid for every video page,
a second 7-day window, a product rank, three historical months, and up to 40
video-detail calls. This script keeps the same sheets and columns, and spends
two Kalodata calls per creator:

- one creator lookup (id, 30-day GMV, growth, category)
- the first video-rank page, up to 100 videos, highest 30-day GMV first

That is 0.2 credits, $0.02. Up to five TikHub post pages ($0.001 each) fill
product ids, categories, duration, and seller counts. Together that is $0.025.

Blank on purpose, because each extra Kalodata call is another $0.01:

- 7-day views and GMV
- units, CPA, ad period, and per-video GPM (video detail)
- August, September, October GMV, and the 90-day sum
- shop count, product count, unit price, creator GPM, new followers, status
- product revenue, commission, and the other product-rank fields
- content format, margin, ratings, fees, and usage rights, which neither API has

    python3 scripts/kalodata_creator_inputs.py serena_258 emily_shopping --out out.xlsx
    python3 scripts/kalodata_creator_inputs.py --file handles.txt --out out.xlsx

Keys are ``KALODATA_API_KEY`` and ``TIKHUB_API_KEY`` in the environment or
``.env.local``. Without TikHub the sheet still builds, with product columns blank.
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
KALODATA = "https://www.kalodata.com/openapi/v1"
TIKHUB = "https://api.tikhub.io"
USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
)
HIT_GMV = 100
TIKHUB_PAGES = 5
CREDIT_USD = 0.10

CREATOR_HEADERS = [
    "creator_id", "handle", "nickname", "tier", "followers", "category", "videos_30d",
    "gmv_30d", "gmv_2026_08", "gmv_2026_09", "gmv_2026_10", "gmv_90d",
    "median_gmv_per_video", "p75_gmv_per_video", "hit_rate", "paid_collaboration_count",
    "brand_diversity", "shop_number", "performance_trend", "revenue_growth_rate",
    "product_number", "unit_price", "video_gpm", "new_followers", "creator_status",
    "video_row_start", "video_row_end",
]
VIDEO_HEADERS = [
    "creator_id", "handle", "video_id", "video_title", "product_ids", "product_categories",
    "posted_at", "video_age_days", "duration_sec", "views_30d", "views_7d", "digg_30d",
    "comment_30d", "share_30d", "engagement_rate", "gmv_30d", "gmv_7d", "units_sold",
    "is_ad", "ad_revenue_share", "ad_view_share", "ads_roas", "ad_spend", "organic_gmv",
    "paid_gmv", "ad_cpa", "ads_period_days", "video_gpm", "ai_video", "content_format",
]
PRODUCT_HEADERS = [
    "creator_id", "handle", "product_id", "product_name", "category", "revenue_30d",
    "commission_rate", "units_sold", "unit_price", "video_revenue", "live_revenue",
    "showcase_revenue", "launch_date", "revenue_growth_rate", "seller_id",
    "contribution_margin", "product_rating", "review_count", "historical_cvr",
    "brand_gmv_tier", "shop_maturity", "promotion_discount", "product_creator_fit",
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
    cuts = (1000, 5000, 25000, 60000, 150000, 400000, 1500000)
    for tier, cut in enumerate(cuts):
        if gmv < cut:
            return tier
    return len(cuts)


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
            if isinstance(data, dict) and data:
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
        for item in items:
            if not isinstance(item, dict):
                continue
            inner = json_field(item.get("extra")) or {}
            if not isinstance(inner, dict):
                inner = {}
            categories = [
                str(category["category_name"])
                for category in inner.get("categories") or []
                if isinstance(category, dict) and category.get("category_name")
            ]
            found.append(
                {
                    "product_id": str(inner.get("product_id") or item.get("id") or ""),
                    "seller_id": str(inner.get("seller_id") or ""),
                    "title": inner.get("title") or item.get("keyword") or "",
                    "categories": categories,
                }
            )
    return found


def tikhub_match(key: str, handle: str, wanted: set[str]) -> dict[str, dict]:
    headers = {"Authorization": f"Bearer {key}", "User-Agent": USER_AGENT, "Accept": "application/json"}
    matched: dict[str, dict] = {}
    cursor = 0
    for _page in range(TIKHUB_PAGES):
        payload = request_json(
            TIKHUB + "/api/v1/tiktok/app/v3/fetch_user_post_videos?"
            + urllib.parse.urlencode({"unique_id": handle, "count": 20, "max_cursor": cursor, "sort_type": 0}),
            headers,
            None,
        )
        data = payload.get("data") if isinstance(payload.get("data"), dict) else {}
        batch = data.get("aweme_list") or []
        if not batch:
            break
        for video in batch:
            video_id = str(video.get("aweme_id") or "")
            if video_id not in wanted or video_id in matched:
                continue
            duration = (video.get("video") or {}).get("duration")
            created = int(video.get("create_time") or 0)
            matched[video_id] = {
                "products": anchors(video),
                "duration_sec": round(duration / 1000.0, 3) if isinstance(duration, (int, float)) else None,
                "posted_at": created or None,
            }
        if len(matched) >= len(wanted) or not data.get("has_more"):
            break
        cursor = data.get("max_cursor") or 0
        if not cursor:
            break
        time.sleep(0.25)
    return matched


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


def pull_one(api: Kalodata, tikhub_key: str, handle: str) -> tuple[dict, list[dict], list[dict]] | None:
    found = api.find(handle)
    if not found:
        print(f"@{handle}: not on the US last-30-day rank", flush=True)
        return None
    creator_id = str(found.get("creator_id") or "")
    canonical = str(found.get("creator_handle") or handle).lstrip("@")
    videos = api.videos(creator_id)
    wanted = {str(row.get("video_id")) for row in videos if row.get("video_id")}
    linked = tikhub_match(tikhub_key, canonical, wanted) if tikhub_key else {}
    print(f"@{canonical} videos {len(videos)} tikhub {len(linked)}", flush=True)

    video_rows = []
    products: dict[str, dict] = {}
    sellers: set[str] = set()
    for row in videos:
        video_id = str(row.get("video_id") or "")
        link = linked.get(video_id) or {}
        posted = parse_date(row.get("publish_date"))
        if posted is None and link.get("posted_at"):
            posted = datetime.fromtimestamp(link["posted_at"], timezone.utc).replace(tzinfo=None)
        items = link.get("products") or []
        for item in items:
            if item["seller_id"]:
                sellers.add(item["seller_id"])
            if not item["product_id"] or item["product_id"] in products:
                continue
            products[item["product_id"]] = {
                "creator_id": creator_id,
                "handle": canonical,
                "product_id": item["product_id"],
                "name": item["title"],
                "category": ", ".join(item["categories"]),
                "seller_id": item["seller_id"],
            }
        video_rows.append(
            {
                "creator_id": creator_id,
                "handle": canonical,
                "video_id": video_id,
                "video_title": row.get("video_title") or "",
                "product_ids": ", ".join(item["product_id"] for item in items if item["product_id"]),
                "product_categories": ", ".join(dict.fromkeys(name for item in items for name in item["categories"])),
                "posted_at": posted,
                "duration_sec": link.get("duration_sec"),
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
        "brand_diversity": len(sellers),
        "video_count": len(video_rows),
    }
    return creator, video_rows, list(products.values())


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


def write_xlsx(path: Path, creators: list[dict], videos: list[dict], products: list[dict], pulled: datetime) -> None:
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
        sheet.sheet_view.showGridLines = False
        for row in sheet.iter_rows(min_row=2, max_row=max(sheet.max_row, 2), max_col=len(headers)):
            for cell in row:
                cell.font = cell_font
                cell.border = thin
                cell.alignment = Alignment(vertical="center")

    notes = book.active
    notes.title = "Notes"
    notes.sheet_view.showGridLines = False
    notes["A1"] = "Kalodata + TikHub input sample"
    notes["A1"].font = Font(name="Arial", bold=True, size=16)
    notes["A2"] = "Pulled at (UTC)"
    notes["B2"] = pulled.date()
    notes["B2"].number_format = "YYYY-MM-DD"
    notes["A12"] = "Hit-rate threshold, video GMV last 30 days (USD)"
    notes["B12"] = HIT_GMV
    notes["B12"].number_format = '"$"#,##0'
    for cell in (notes["A2"], notes["A12"]):
        cell.font = Font(name="Arial", bold=True, size=10)
    notes["B2"].font = Font(name="Arial", size=10)
    notes["B12"].font = Font(name="Arial", size=10)
    lines = [
        (4, "Same columns as kalodata-input-sample-10.xlsx. Budget is two Kalodata calls per creator, $0.02, plus up to five TikHub post pages, $0.005."),
        (5, "Videos are the first rank page only: at most 100 videos, sorted by 30-day GMV. A creator with more videos is cut there."),
        (6, "median_gmv_per_video, p75_gmv_per_video, hit_rate, video_age_days, engagement_rate, ad_spend, organic_gmv, and paid_gmv are formulas. Hit rate uses B12."),
        (7, "ad_spend = gmv_30d × ad_revenue_share / ads_roas. Kalodata's estimate, not Seller Center GMV Max spend."),
        (8, "Blank because they need another paid call: views_7d, gmv_7d, units_sold, ad_cpa, ads_period_days, video_gpm, gmv_2026_08/09/10, gmv_90d, shop_number, product_number, unit_price, new_followers, creator_status, and every product dollar column."),
        (9, "Blank because neither API has them: content_format, paid_collaboration_count, contribution_margin, rating, reviews, conversion, brand tier, shop maturity, discount, fit."),
        (10, "is_ad means Kalodata saw an ad. It is not permission to run the video. brand_diversity counts TikHub seller ids on the videos that were matched."),
        (11, "Product rows are TikHub anchors only. Revenue and commission are blank without the product rank."),
    ]
    for row, text in lines:
        notes.cell(row, 1, text).font = Font(name="Arial", size=10)
        notes.merge_cells(start_row=row, start_column=1, end_row=row, end_column=8)
        notes.cell(row, 1).alignment = Alignment(wrap_text=True, vertical="center")
        notes.row_dimensions[row].height = 32
    notes.column_dimensions["A"].width = 140

    offset = 2
    blocks = []
    for creator in creators:
        count = creator["video_count"]
        start = offset if count else 0
        end = offset + count - 1 if count else 0
        offset += count
        blocks.append((start, end))

    creators_sheet = book.create_sheet("Creators")
    for col, name in enumerate(CREATOR_HEADERS, 1):
        creators_sheet.cell(1, col, name)
    for index, creator in enumerate(creators):
        excel_row = index + 2
        start, end = blocks[index]
        values = [
            creator["creator_id"], creator["handle"], creator["nickname"], creator["tier"],
            creator["followers"], creator["category"], None, creator["gmv_30d"],
            None, None, None, None, None, None, None, None, creator["brand_diversity"],
            None, None, creator["revenue_growth_rate"], None, None, None, None, None,
            start or None, end or None,
        ]
        for col, value in enumerate(values, 1):
            creators_sheet.cell(excel_row, col, value)
        creators_sheet.cell(excel_row, 7, f'=COUNTIF(Videos!$A$2:$A$10000,A{excel_row})')
        creators_sheet.cell(excel_row, 12, f'=IF(COUNT(I{excel_row}:K{excel_row})=0,"",SUM(I{excel_row}:K{excel_row}))')
        if start and end:
            creators_sheet.cell(excel_row, 13, f'=MEDIAN(Videos!$P${start}:$P${end})')
            creators_sheet.cell(excel_row, 14, f'=PERCENTILE(Videos!$P${start}:$P${end},0.75)')
        creators_sheet.cell(
            excel_row, 15,
            f'=IF(G{excel_row}=0,"",COUNTIFS(Videos!$A$2:$A$10000,A{excel_row},Videos!$P$2:$P$10000,">="&Notes!$B$12)/G{excel_row})',
        )
        creators_sheet.cell(excel_row, 19, f'=IF(OR(J{excel_row}="",J{excel_row}<=0),"",(K{excel_row}-J{excel_row})/J{excel_row})')
    style_header(creators_sheet, CREATOR_HEADERS, {
        "videos_30d": "Count of videos on the first rank page, not the creator's full catalog.",
        "gmv_90d": "Blank. The three month columns are not fetched at this budget.",
        "hit_rate": "Share of pulled videos whose 30-day GMV is at least Notes!B12.",
    })
    for row in range(2, len(creators) + 2):
        for col in (5, 7, 17):
            creators_sheet.cell(row, col).number_format = "#,##0"
        for col in (8, 9, 10, 11, 12, 13, 14):
            creators_sheet.cell(row, col).number_format = '"$"#,##0.00'
        for col in (15, 19, 20):
            creators_sheet.cell(row, col).number_format = "0.0%"
    for col, width in {"A": 22, "B": 22, "C": 24, "F": 36, "P": 26, "Y": 18}.items():
        creators_sheet.column_dimensions[col].width = width

    videos_sheet = book.create_sheet("Videos")
    for col, name in enumerate(VIDEO_HEADERS, 1):
        videos_sheet.cell(1, col, name)
    for index, row in enumerate(videos):
        excel_row = index + 2
        values = [
            row["creator_id"], row["handle"], row["video_id"], row["video_title"], row["product_ids"],
            row["product_categories"], row["posted_at"], None, row["duration_sec"], row["views_30d"],
            None, row["digg_30d"], row["comment_30d"], row["share_30d"], None, row["gmv_30d"],
            None, None, row["is_ad"], row["ad_revenue_share"], row["ad_view_share"], row["ads_roas"],
            None, None, None, None, None, None, row["ai_video"], None,
        ]
        for col, value in enumerate(values, 1):
            videos_sheet.cell(excel_row, col, value)
        videos_sheet.cell(excel_row, 8, f'=IF(G{excel_row}="","",Notes!$B$2-G{excel_row})')
        videos_sheet.cell(excel_row, 15, f'=IF(OR(J{excel_row}="",J{excel_row}=0),"",(L{excel_row}+M{excel_row}+N{excel_row})/J{excel_row})')
        videos_sheet.cell(excel_row, 23, f'=IF(OR(V{excel_row}="",V{excel_row}<=0,T{excel_row}=""),"",P{excel_row}*T{excel_row}/V{excel_row})')
        videos_sheet.cell(excel_row, 24, f'=IF(T{excel_row}="","",P{excel_row}*(1-T{excel_row}))')
        videos_sheet.cell(excel_row, 25, f'=IF(T{excel_row}="","",P{excel_row}*T{excel_row})')
    style_header(videos_sheet, VIDEO_HEADERS, {
        "views_7d": "Blank. A second date window is another $0.01 and is not called.",
        "units_sold": "Blank. Video detail is $0.01 per video and is not called.",
        "ad_spend": "gmv_30d × ad_revenue_share / ads_roas. Kalodata estimate.",
        "content_format": "Not labeled by either API.",
    })
    for row in range(2, len(videos) + 2):
        videos_sheet.cell(row, 7).number_format = "YYYY-MM-DD HH:MM"
        videos_sheet.cell(row, 8).number_format = "0"
        for col in (9, 22):
            videos_sheet.cell(row, col).number_format = "0.00"
        for col in (10, 12, 13, 14, 19, 29):
            videos_sheet.cell(row, col).number_format = "#,##0"
        for col in (15, 20, 21):
            videos_sheet.cell(row, col).number_format = "0.0%"
        for col in (16, 23, 24, 25):
            videos_sheet.cell(row, col).number_format = '"$"#,##0.00'
    videos_sheet.column_dimensions["D"].width = 48
    videos_sheet.column_dimensions["A"].width = 22
    videos_sheet.column_dimensions["B"].width = 22

    products_sheet = book.create_sheet("Products")
    for col, name in enumerate(PRODUCT_HEADERS, 1):
        products_sheet.cell(1, col, name)
    for index, row in enumerate(products):
        values = [
            row["creator_id"], row["handle"], row["product_id"], row["name"], row["category"],
            None, None, None, None, None, None, None, None, None, row["seller_id"],
        ]
        for col, value in enumerate(values, 1):
            products_sheet.cell(index + 2, col, value)
    style_header(products_sheet, PRODUCT_HEADERS, {
        "revenue_30d": "Blank. Product rank is another $0.01 per page and is not called.",
        "seller_id": "TikHub product anchor.",
    })
    products_sheet.column_dimensions["A"].width = 22
    products_sheet.column_dimensions["D"].width = 48
    products_sheet.freeze_panes = "A2"

    path.parent.mkdir(parents=True, exist_ok=True)
    book.save(path)


def main() -> None:
    parser = argparse.ArgumentParser(description="Pull the sample workbook for about $0.025 per creator.")
    parser.add_argument("handles", nargs="*", help="Handles, with or without @. Commas are fine.")
    parser.add_argument("--file", help="Text file, one handle per line. # comments are ignored.")
    parser.add_argument("--out", default=str(ROOT / "scripts/data/kalodata-creator-inputs.xlsx"))
    parser.add_argument("--region", default="US")
    parser.add_argument("--dry-run", action="store_true", help="Print the budget and do not call the APIs.")
    args = parser.parse_args()
    handles = read_handles(args)
    if not handles:
        parser.error("pass handles or --file")
    budget = len(handles) * 0.025
    print(f"handles {len(handles)}  max ${budget:.3f}  (${0.025:.3f} each)", flush=True)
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
    print(f"kalodata credits {before}", flush=True)
    tikhub_key = env_value("TIKHUB_API_KEY")
    if not tikhub_key:
        print("TIKHUB_API_KEY is unset. Product ids, categories, and duration will be blank.", flush=True)
    creators, videos, products = [], [], []
    for handle in handles:
        pulled = pull_one(api, tikhub_key, handle)
        if pulled is None:
            continue
        creator, video_rows, product_rows = pulled
        creators.append(creator)
        videos.extend(video_rows)
        products.extend(product_rows)
    if not creators:
        raise SystemExit("No creators found.")
    write_xlsx(Path(args.out), creators, videos, products, datetime.now(timezone.utc).replace(tzinfo=None))
    after = api.balance()
    spent = None if before is None or after is None else round(before - after, 1)
    dollars = None if spent is None else round(spent * CREDIT_USD, 2)
    each = None if dollars is None or not creators else round(dollars / len(creators), 3)
    print(
        f"wrote {args.out} creators {len(creators)} videos {len(videos)} products {len(products)} "
        f"credits {before} -> {after} spent {spent} (${dollars}, ${each} each)",
        flush=True,
    )


if __name__ == "__main__":
    main()
