#!/usr/bin/env python3
"""Look up Kalodata handles on TikHub and keep a bio email when one is written there.

TikHub's profile call takes the handle, not Kalodata's numeric creator id.
There is no contact-email field. The address is whatever ``signature`` contains.
An empty email means the bio did not list one.

    export TIKHUB_API_KEY=...
    python3 scripts/tikhub_bio_emails.py --in creators.jsonl --max-usd 1 --out emails.jsonl

Re-running skips handles already in ``--out``. A CSV with the same rows is
written next to the JSONL.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import creator_pull_lib as lib

PROFILE_URL = "https://api.tikhub.io/api/v1/tiktok/web/fetch_user_profile"
#: Cloudflare rejects urllib's default client. A browser signature is accepted.
USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
)
RETRY_STATUSES = {429, 500, 502, 503, 504}


class StopPull(Exception):
    """The balance is spent. Do not start more profile calls."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class MissingProfile(Exception):
    """This handle will not resolve. Write an empty email so a re-run skips it."""


def _profile(key: str, handle: str) -> dict:
    query = urllib.parse.urlencode({"uniqueId": handle.lstrip("@")})
    request = urllib.request.Request(
        f"{PROFILE_URL}?{query}",
        headers={
            "Authorization": f"Bearer {key}",
            "accept": "application/json",
            "User-Agent": USER_AGENT,
        },
        method="GET",
    )
    error: urllib.error.HTTPError | None = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(request, timeout=40) as response:
                payload = json.loads(response.read().decode("utf-8"))
            error = None
            break
        except urllib.error.HTTPError as caught:
            error = caught
            if caught.code in RETRY_STATUSES and attempt < 2:
                time.sleep(1.5 * (attempt + 1))
                continue
            break
    if error is not None:
        raw = error.read().decode("utf-8", errors="replace")[:300]
        if error.code == 402 or lib.is_credit_error(raw, error.code):
            raise StopPull(raw or "TikHub balance is spent")
        if error.code in (400, 404):
            raise MissingProfile(f"@{handle}: HTTP {error.code}")
        raise RuntimeError(f"@{handle}: HTTP {error.code} {raw}")
    if not isinstance(payload, dict):
        raise RuntimeError(f"@{handle}: unexpected payload")
    if lib.is_credit_error(str(payload.get("message") or ""), payload.get("code")):
        raise StopPull(str(payload.get("message") or "TikHub balance is spent"))
    return payload


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--in", dest="source", type=Path, required=True)
    parser.add_argument("--out", type=Path, default=Path("emails.jsonl"))
    parser.add_argument("--max-usd", type=float, default=1)
    parser.add_argument("--concurrency", type=int, default=4)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    if args.max_usd < 0:
        print("--max-usd must be >= 0", file=sys.stderr)
        return 2
    if args.concurrency < 1:
        print("--concurrency must be at least 1", file=sys.stderr)
        return 2
    key = (os.environ.get("TIKHUB_API_KEY") or "").strip()
    if not key:
        print("Set TIKHUB_API_KEY.", file=sys.stderr)
        return 2
    if not args.source.exists():
        print(f"missing input {args.source}", file=sys.stderr)
        return 2

    done = {lib.handle_key(str(row.get("handle") or "")) for row in lib.load_jsonl(args.out)}
    done.discard("")
    pending = []
    for row in lib.load_jsonl(args.source):
        handle = str(row.get("handle") or "").strip()
        if not handle or lib.handle_key(handle) in done:
            continue
        pending.append(row)
        done.add(lib.handle_key(handle))

    budget = int(round(args.max_usd * 1000))
    print(
        f"pending={len(pending)} already={len(lib.load_jsonl(args.out))} "
        f"max_usd={args.max_usd} cost_per_profile={lib.TIKHUB_USD}",
        file=sys.stderr,
    )
    if not pending or budget <= 0:
        _flush_csv(args.out)
        return 0

    lock = threading.Lock()
    spent = 0
    written = 0
    stopped = ""

    def one(row: dict) -> dict:
        nonlocal spent, stopped
        with lock:
            if stopped or spent >= budget:
                raise StopPull(stopped or f"stopping at ${spent * lib.TIKHUB_USD:.3f}")
            spent += 1
        handle = str(row.get("handle") or "")
        try:
            payload = _profile(key, handle)
        except StopPull as error:
            with lock:
                spent -= 1
                if not stopped:
                    stopped = error.message
            raise
        except MissingProfile:
            merged = dict(row)
            merged.update({"email": "", "bio": "", "bio_link": "", "sec_uid": "", "region": ""})
            return merged
        merged = dict(row)
        merged.update(lib.profile_fields(payload))
        return merged

    batch_size = max(1, args.concurrency)
    index = 0
    while index < len(pending):
        with lock:
            if stopped or spent >= budget:
                break
            room = budget - spent
        batch = pending[index : index + min(batch_size, room)]
        index += len(batch)
        if not batch:
            break
        with ThreadPoolExecutor(max_workers=len(batch)) as pool:
            futures = [pool.submit(one, row) for row in batch]
            for future in as_completed(futures):
                try:
                    row = future.result()
                except StopPull as error:
                    if not stopped:
                        stopped = error.message
                    continue
                except Exception as error:
                    print(str(error), file=sys.stderr)
                    continue
                lib.append_jsonl(args.out, row)
                written += 1
        print(
            f"profiles={spent} wrote={written} usd={spent * lib.TIKHUB_USD:.3f}",
            file=sys.stderr,
        )

    if stopped:
        print(stopped, file=sys.stderr)
    _flush_csv(args.out)
    print(f"wrote {written} rows to {args.out} and {lib.csv_path_for(args.out)}", file=sys.stderr)
    return 0


def _flush_csv(jsonl_path: Path) -> None:
    lib.write_csv(lib.csv_path_for(jsonl_path), lib.load_jsonl(jsonl_path))


if __name__ == "__main__":
    raise SystemExit(main())
