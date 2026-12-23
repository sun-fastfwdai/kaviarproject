"""Start/stop director for the retailer website crawl."""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from .crawl import crawl_domain_pause, crawl_website
from .filter import PLACE_CAP
from .ingest import TOKEN_MISSING, ingest_places, places_token
from .store import RetailStore

logger = logging.getLogger("ascent.retail.service")

DEFAULT_LIMIT = 20
MAX_LIMIT = 10_000


class CrawlDirector:
    def __init__(self, store: RetailStore) -> None:
        self.store = store
        self.phase = "idle"
        self.stop_reason: str | None = None
        self.error: str | None = None
        self.logs: list[str] = []
        self.job: dict[str, Any] | None = None
        self._task: asyncio.Task[None] | None = None
        self._stop = asyncio.Event()
        self.ingest_info: dict[str, Any] | None = None

    def snapshot(self) -> dict[str, Any]:
        return {
            "phase": self.phase,
            "stopReason": self.stop_reason,
            "error": self.error,
            "logs": self.logs[-20:],
            "job": self.job,
            "tokenPresent": bool(places_token()),
            "tokenHint": TOKEN_MISSING if not places_token() else None,
            "ingest": self.ingest_info,
        }

    def _log(self, line: str) -> None:
        logger.info(line)
        self.logs.append(line)
        self.logs = self.logs[-40:]

    async def ingest(self, cap: int = PLACE_CAP, segment: str = "beauty") -> dict[str, Any]:
        if not places_token():
            raise RuntimeError(TOKEN_MISSING)
        self._log(f"Ingesting Foursquare OS Places ({segment})")
        info = await ingest_places(self.store, cap=cap, segment=segment)
        self.ingest_info = info
        self._log(f"Kept {info['kept']} places ({info['websites']} with websites)")
        return info

    async def start(self, limit_n: int = DEFAULT_LIMIT) -> dict[str, Any]:
        if self.phase in {"running", "stopping"}:
            raise RuntimeError("A retailer crawl is already running.")
        limit_n = min(MAX_LIMIT, max(1, int(limit_n)))
        pending = await self.store.pending_domains(limit_n)
        self._stop = asyncio.Event()
        self.phase = "running"
        self.stop_reason = None
        self.error = None
        self.job = await self.store.start_job(limit_n, len(pending))
        self._task = asyncio.create_task(self._run(pending), name="retail-crawl")
        return self.snapshot()

    async def stop(self) -> dict[str, Any]:
        if self.phase != "running":
            return self.snapshot()
        self.phase = "stopping"
        self._stop.set()
        if self.job:
            await self.store.update_job(self.job["id"], status="stopping")
        return self.snapshot()

    async def _run(self, pending: list[dict[str, Any]]) -> None:
        done = 0
        failed = 0
        try:
            for row in pending:
                if self._stop.is_set():
                    break
                domain = str(row["domain"])
                website = str(row.get("website") or f"https://{domain}")
                if self.job:
                    self.job["currentDomain"] = domain
                    await self.store.update_job(self.job["id"], current_domain=domain, done=done, failed=failed)
                self._log(f"Crawling {domain}")
                try:
                    result = await crawl_website(website, name=str(row.get("name") or ""), city=None)
                    await self.store.save_domain_result(domain, result)
                    if result.get("crawl_status") == "crawled":
                        done += 1
                    else:
                        failed += 1
                except Exception as exc:
                    failed += 1
                    logger.exception("crawl failed for %s", domain)
                    await self.store.save_domain_result(domain, {
                        "crawl_status": "failed",
                        "crawl_error": str(exc)[:400],
                        "pages_crawled": 0,
                    })
                    if self.job:
                        await self.store.update_job(self.job["id"], last_error=str(exc)[:400])
                await crawl_domain_pause()
            stopped = self._stop.is_set()
            self.phase = "idle"
            self.stop_reason = "Stopped." if stopped else "Finished the queued domains."
            if self.job:
                self.job.update({"status": "done", "done": done, "failed": failed, "currentDomain": None})
                await self.store.update_job(
                    self.job["id"], status="done", done=done, failed=failed, current_domain=None,
                )
        except Exception as exc:
            self.phase = "idle"
            self.error = str(exc)
            self.stop_reason = "Crawl failed."
            logger.exception("retail crawl job failed")
            if self.job:
                await self.store.update_job(self.job["id"], status="failed", last_error=str(exc)[:400], done=done, failed=failed)
