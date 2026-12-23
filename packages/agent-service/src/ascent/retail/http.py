"""Control service for the retailer crawl.

    python -m ascent.retail.http

Listens on 127.0.0.1:8793 locally. API calls accept
``Authorization: Bearer $RETAIL_CONTROL_TOKEN`` when that token is set.
``/healthz`` stays open.
"""

from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Any

from aiohttp import web

from ..config import Config, resolve_sslrootcert, pooled_database_url
from .ingest import TOKEN_MISSING, places_token
from .filter import PLACE_CAP
from .service import DEFAULT_LIMIT, MAX_LIMIT, CrawlDirector
from .store import RetailStore

logger = logging.getLogger("ascent.retail.http")


def _load_dotenv() -> None:
    path: Path | None = None
    for parent in Path(__file__).resolve().parents:
        candidate = parent / ".env.local"
        if candidate.is_file():
            path = candidate
            break
    if path is None:
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        text = line.strip()
        if not text or text.startswith("#") or "=" not in text:
            continue
        key, value = text.split("=", 1)
        key = key.strip()
        if key and key not in os.environ:
            os.environ[key] = value.strip().strip('"').strip("'")


def _listen() -> tuple[str, int]:
    if os.environ.get("RAILWAY_ENVIRONMENT"):
        return "0.0.0.0", int(os.environ.get("PORT") or 8793)
    host = os.environ.get("RETAIL_HTTP_HOST", "127.0.0.1")
    return host, int(os.environ.get("RETAIL_HTTP_PORT") or 8793)


def _token() -> str:
    return (os.environ.get("RETAIL_CONTROL_TOKEN") or "").strip()


def _database_url() -> str:
    raw = os.environ.get("DATABASE_URL") or ""
    if not raw:
        raw = Config.from_env().database_url
    return resolve_sslrootcert(pooled_database_url(raw))


def _authorized(request: web.Request) -> bool:
    expected = _token()
    if not expected:
        return True
    header = request.headers.get("Authorization") or ""
    return header == f"Bearer {expected}"


async def build_app(director: CrawlDirector, store: RetailStore) -> web.Application:
    async def health(_request: web.Request) -> web.Response:
        return web.json_response({"ok": True})

    async def guard(request: web.Request) -> web.Response | None:
        if request.path == "/healthz":
            return None
        if not _authorized(request):
            return web.json_response({"error": "Retail crawl control refused the token."}, status=401)
        return None

    @web.middleware
    async def auth_middleware(request: web.Request, handler):
        denied = await guard(request)
        if denied is not None:
            return denied
        return await handler(request)

    async def status(_request: web.Request) -> web.Response:
        try:
            counts = await store.counts()
            job = director.job or await store.latest_job()
        except Exception as exc:
            return web.json_response({"error": str(exc), "phase": director.phase, "tokenPresent": bool(places_token())}, status=503)
        body = director.snapshot()
        body["db"] = counts
        body["job"] = job
        if not places_token():
            body["error"] = body.get("error") or TOKEN_MISSING
        return web.json_response(body)

    async def ingest(request: web.Request) -> web.Response:
        payload = await _json(request)
        cap = int(payload.get("cap") or PLACE_CAP)
        cap = min(PLACE_CAP, max(1, cap))
        segment = "maternity" if payload.get("segment") == "maternity" else "beauty"
        try:
            info = await director.ingest(cap=cap, segment=segment)
        except Exception as exc:
            return web.json_response({"error": str(exc)}, status=400)
        counts = await store.counts()
        return web.json_response({"ok": True, "ingest": info, "db": counts})

    async def start(request: web.Request) -> web.Response:
        payload = await _json(request)
        limit_n = int(payload.get("limit") or DEFAULT_LIMIT)
        limit_n = min(MAX_LIMIT, max(1, limit_n))
        try:
            snap = await director.start(limit_n)
        except Exception as exc:
            return web.json_response({"error": str(exc)}, status=409)
        return web.json_response(snap)

    async def stop(_request: web.Request) -> web.Response:
        snap = await director.stop()
        return web.json_response(snap)

    app = web.Application(middlewares=[auth_middleware])
    app.router.add_get("/healthz", health)
    app.router.add_get("/api/status", status)
    app.router.add_post("/api/ingest", ingest)
    app.router.add_post("/api/start", start)
    app.router.add_post("/api/stop", stop)
    return app


async def _json(request: web.Request) -> dict[str, Any]:
    if not request.can_read_body:
        return {}
    try:
        data = await request.json()
    except Exception:
        return {}
    return data if isinstance(data, dict) else {}


async def _serve() -> None:
    _load_dotenv()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    store = RetailStore(_database_url())
    await store.connect()
    closed = await store.close_orphaned_jobs()
    if closed:
        logger.info("closed %d retailer crawl job(s) left open by a previous process", closed)
    director = CrawlDirector(store)
    app = await build_app(director, store)
    host, port = _listen()
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, host, port)
    await site.start()
    logger.info("retail crawl control on http://%s:%s", host, port)
    try:
        await asyncio_forever()
    finally:
        await runner.cleanup()
        await store.close()


async def asyncio_forever() -> None:
    import asyncio
    await asyncio.Event().wait()


def main() -> None:
    import asyncio
    asyncio.run(_serve())


if __name__ == "__main__":
    main()
