#!/usr/bin/env python3
"""Pull a Kalodata creator list into JSONL.

The list has handles and commerce stats. It does not have emails. One filter
only returns five pages of 100, so a larger ``--target`` splits the follower
window in half and keeps going. Re-running the same ``--out`` skips ids
already written.

    export KALODATA_API_KEY=...
    python3 scripts/kalodata_creators.py --category beauty --target 100 --out creators.jsonl
    python3 scripts/kalodata_creators.py --category k-beauty --target 500 --out kbeauty.jsonl
    python3 scripts/kalodata_creators.py --category beauty --target 10000 --max-credits 15 --dry-run

``--category`` takes an id (``601450``), a preset (``beauty``, ``skincare``,
``k-beauty``), or any other words. Unknown words cost one category search.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import creator_pull_lib as lib

BASE = "https://www.kalodata.com/openapi/v1"
RANK_PATH = "/tiktok/creator/rank"
SEARCH_PATH = "/tiktok/category/searchByKeyword"


class StopPull(Exception):
    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


def _post(key: str, path: str, body: dict) -> dict:
    request = urllib.request.Request(
        BASE + path,
        data=json.dumps(body).encode("utf-8"),
        headers={
            "secret-key": key,
            "content-type": "application/json;charset=UTF-8",
        },
        method="POST",
    )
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
        raise StopPull(f"{path} returned an unexpected payload")
    if payload.get("success"):
        return payload
    message = str(payload.get("message") or "request failed")
    if lib.is_credit_error(message, payload.get("code")):
        raise StopPull(message)
    raise StopPull(f"{path}: {message}")


def _search(key: str, region: str, date_range: str, keyword: str) -> list[dict]:
    payload = _post(
        key,
        SEARCH_PATH,
        {
            "region": region,
            "language": "en-US",
            "currency": "USD",
            "date_range": date_range,
            "keyword": keyword,
        },
    )
    rows = payload.get("data")
    return rows if isinstance(rows, list) else []


def _resolve(key: str, args: argparse.Namespace, *, allow_search: bool) -> tuple[lib.ResolvedCategories, int]:
    resolved = lib.resolve_categories(args.category or ["beauty"])
    searches = 0
    ids = list(resolved.ids)
    seen = set(ids)
    for query in resolved.pending_searches:
        if not allow_search:
            raise lib.UsageError(
                f"{query!r} is not a preset or id; set KALODATA_API_KEY so it can be resolved"
            )
        hits = lib.filter_category_hits(
            _search(key, args.region, args.range, query),
            query,
        )
        searches += 1
        if not hits:
            raise lib.UsageError(f"no Beauty & Personal Care category matched {query!r}")
        for category_id, name in hits:
            print(f"category {query!r} -> {category_id} {name}", file=sys.stderr)
            if category_id not in seen:
                seen.add(category_id)
                ids.append(category_id)
    if not ids:
        raise lib.UsageError("no category ids to query")
    return lib.ResolvedCategories(tuple(ids), resolved.queries, ()), searches


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--category", action="append", default=None, help="id, beauty, skincare, k-beauty, or words to search")
    parser.add_argument("--region", default="US")
    parser.add_argument("--range", default="last30Day", help="Kalodata date_range")
    parser.add_argument("--target", type=int, default=100)
    parser.add_argument("--followers", default=None, help='inclusive min-max, for example "10000-100000"')
    parser.add_argument("--revenue", default=None, help='inclusive min-max, for example "500-150000"')
    parser.add_argument("--max-credits", type=float, default=2)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--out", type=Path, default=Path("creators.jsonl"))
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    args.region = args.region.upper()
    if args.target < 1:
        print("--target must be at least 1", file=sys.stderr)
        return 2
    if args.max_credits < 0:
        print("--max-credits must be >= 0", file=sys.stderr)
        return 2
    try:
        band = lib.parse_span(args.followers, "--followers") if args.followers else lib.Band()
        if args.revenue:
            lib.parse_span(args.revenue, "--revenue")
    except lib.UsageError as error:
        print(str(error), file=sys.stderr)
        return 2

    key = (os.environ.get("KALODATA_API_KEY") or "").strip()
    needs_key = not args.dry_run or bool((args.category or ["beauty"]) and _needs_search(args.category))
    if needs_key and not key:
        print("Set KALODATA_API_KEY.", file=sys.stderr)
        return 2

    try:
        resolved, searches = _resolve(key, args, allow_search=bool(key))
    except (lib.UsageError, StopPull) as error:
        print(str(error), file=sys.stderr)
        return 1

    floor = lib.credit_floor(args.target, searches)
    print(
        f"categories={','.join(resolved.ids)} band={band.label()} "
        f"target={args.target} credit_floor={floor} max_credits={args.max_credits}",
        file=sys.stderr,
    )
    if args.dry_run:
        print("dry-run: no rank calls", file=sys.stderr)
        return 0

    seen = {str(row.get("creator_id") or "") for row in lib.load_jsonl(args.out)}
    seen.discard("")
    already = len(seen)
    remaining = max(0, args.target - already)
    max_tenths = int(round(args.max_credits * 10))
    rank_calls_left = max_tenths - searches
    if remaining == 0:
        print(f"already have {already} in {args.out}", file=sys.stderr)
        return 0
    if rank_calls_left <= 0:
        print("max-credits spent on category search; no rank calls", file=sys.stderr)
        return 0

    spent = searches
    written = 0

    def fetch(current: lib.Band, page: int) -> list[dict]:
        nonlocal spent
        if spent >= max_tenths:
            raise StopPull(f"stopping at {spent * lib.KALODATA_CREDIT:.1f} credits (--max-credits)")
        body = lib.rank_body(
            region=args.region.upper(),
            date_range=args.range,
            category_ids=resolved.ids,
            page=page,
            band=current,
            revenue=args.revenue,
        )
        payload = _post(key, RANK_PATH, body)
        spent += 1
        rows = payload.get("data")
        got = rows if isinstance(rows, list) else []
        print(
            f"rank band={current.label()} page={page} rows={len(got)} credits={spent * lib.KALODATA_CREDIT:.1f}",
            file=sys.stderr,
        )
        return got

    def on_keep(row: dict) -> None:
        nonlocal written
        lib.append_jsonl(args.out, row)
        written += 1

    try:
        lib.collect_creators(
            fetch,
            band=band,
            target=remaining,
            seen=seen,
            max_calls=rank_calls_left,
            category_query=resolved.queries,
            category_ids=resolved.ids,
            on_keep=on_keep,
        )
    except StopPull as error:
        print(str(error), file=sys.stderr)
    print(f"wrote {written} new creators to {args.out} ({already + written} total)", file=sys.stderr)
    return 0


def _needs_search(categories: list[str] | None) -> bool:
    try:
        return bool(lib.resolve_categories(categories or ["beauty"]).pending_searches)
    except lib.UsageError:
        return False


if __name__ == "__main__":
    raise SystemExit(main())
