"""CLI for retailer ingest and crawl.

    python -m ascent.retail ingest
    python -m ascent.retail crawl --limit 20
    python -m ascent.retail.http
"""

from __future__ import annotations

import argparse
import asyncio
import logging

from .http import _database_url, _load_dotenv
from .ingest import ingest_places
from .service import CrawlDirector
from .store import RetailStore


async def _run(args: argparse.Namespace) -> None:
    _load_dotenv()
    logging.basicConfig(level=logging.INFO)
    store = RetailStore(_database_url())
    await store.connect()
    try:
        if args.command == "ingest":
            info = await ingest_places(store, cap=args.cap, segment=args.segment)
            print(info)
            return
        director = CrawlDirector(store)
        await director.start(args.limit)
        if director._task:
            await director._task
        print(director.snapshot())
    finally:
        await store.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Retailer discovery")
    sub = parser.add_subparsers(dest="command", required=True)
    ingest = sub.add_parser("ingest")
    ingest.add_argument("--cap", type=int, default=1_000_000)
    ingest.add_argument("--segment", choices=("beauty", "maternity"), default="beauty")
    crawl = sub.add_parser("crawl")
    crawl.add_argument("--limit", type=int, default=20)
    args = parser.parse_args()
    asyncio.run(_run(args))


if __name__ == "__main__":
    main()
