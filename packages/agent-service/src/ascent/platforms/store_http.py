"""HTTP surface for store probe / scrape / price — what Kay cannot spawn on Vercel.

Locally Kay shells out to ``packages/agent-service/.venv``. Staging has no
venv, so those same CLIs run here and stream back.

    POST /v1/store/probe   { url, limit? } -> one StoreProbe JSON
    POST /v1/store/scrape  { url, limit? } -> shopify_min --ndjson
    POST /v1/store/price   { brand, products } -> pricing NDJSON
"""

from __future__ import annotations

import asyncio
import json
import logging
import sys
from typing import Any

from aiohttp import web

logger = logging.getLogger("ascent.http.store")

__all__ = ["register_store_routes"]

_PROBE_TIMEOUT_S = 60
_SCRAPE_TIMEOUT_S = 240
_PRICE_TIMEOUT_S = 180


def register_store_routes(app: web.Application) -> None:
    handlers = _StoreRoutes()
    app.router.add_post("/v1/store/probe", handlers.probe)
    app.router.add_post("/v1/store/scrape", handlers.scrape)
    app.router.add_post("/v1/store/price", handlers.price)


class _StoreRoutes:
    async def probe(self, request: web.Request) -> web.Response:
        body = await _json(request)
        url = str(body.get("url") or "").strip()
        if not url:
            return web.json_response({"error": "url required"}, status=400)
        limit = _limit(body.get("limit"), default=6)
        code, stdout, stderr = await _run(
            [sys.executable, "-m", "ascent.store.probe", url, "--limit", str(limit)],
            timeout=_PROBE_TIMEOUT_S,
        )
        verdict = _last_json(stdout)
        if verdict is None:
            logger.warning("store probe produced no verdict: %s", stderr[:300])
            return web.json_response(
                {"error": stderr.strip()[:300] or f"probe exited {code}"},
                status=502,
            )
        return web.json_response(verdict)

    async def scrape(self, request: web.Request) -> web.StreamResponse:
        body = await _json(request)
        url = str(body.get("url") or "").strip()
        if not url:
            return web.json_response({"error": "url required"}, status=400)
        limit = _limit(body.get("limit"), default=8)
        return await _stream_ndjson(
            request,
            [
                sys.executable,
                "-m",
                "ascent.shopify_min",
                url,
                "--limit",
                str(limit),
                "--dry-run",
                "--ndjson",
            ],
            timeout=_SCRAPE_TIMEOUT_S,
        )

    async def price(self, request: web.Request) -> web.StreamResponse:
        raw = await request.read()
        try:
            json.loads(raw.decode("utf-8") or "{}")
        except json.JSONDecodeError:
            return web.json_response({"error": "Invalid JSON body"}, status=400)
        return await _stream_ndjson(
            request,
            [sys.executable, "-m", "ascent.store.pricing"],
            timeout=_PRICE_TIMEOUT_S,
            stdin=raw,
        )


async def _json(request: web.Request) -> dict[str, Any]:
    try:
        body = await request.json()
    except (json.JSONDecodeError, ValueError):
        raise web.HTTPBadRequest(text='{"error":"Invalid JSON body"}', content_type="application/json")
    if not isinstance(body, dict):
        raise web.HTTPBadRequest(text='{"error":"Invalid JSON body"}', content_type="application/json")
    return body


def _limit(value: Any, *, default: int) -> int:
    try:
        n = int(value)
    except (TypeError, ValueError):
        return default
    return max(1, min(n, 20))


def _last_json(stdout: str) -> dict[str, Any] | None:
    for line in reversed(stdout.splitlines()):
        line = line.strip()
        if not line:
            continue
        try:
            parsed = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(parsed, dict) and "ok" in parsed:
            return parsed
    return None


async def _run(
    argv: list[str], *, timeout: int, stdin: bytes | None = None
) -> tuple[int, str, str]:
    proc = await asyncio.create_subprocess_exec(
        *argv,
        stdin=asyncio.subprocess.PIPE if stdin is not None else None,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        out, err = await asyncio.wait_for(proc.communicate(stdin), timeout=timeout)
    except asyncio.TimeoutError:
        proc.kill()
        await proc.wait()
        return 124, "", "timed out"
    return proc.returncode if proc.returncode is not None else 1, out.decode(
        "utf-8", "replace"
    ), err.decode("utf-8", "replace")


async def _stream_ndjson(
    request: web.Request,
    argv: list[str],
    *,
    timeout: int,
    stdin: bytes | None = None,
) -> web.StreamResponse:
    resp = web.StreamResponse(
        status=200,
        headers={"content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store"},
    )
    await resp.prepare(request)
    proc = await asyncio.create_subprocess_exec(
        *argv,
        stdin=asyncio.subprocess.PIPE if stdin is not None else None,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    assert proc.stdout is not None
    stderr_chunks: list[bytes] = []

    async def _drain_err() -> None:
        if proc.stderr is None:
            return
        while True:
            chunk = await proc.stderr.read(4096)
            if not chunk:
                return
            stderr_chunks.append(chunk)

    err_task = asyncio.create_task(_drain_err())
    if stdin is not None and proc.stdin is not None:
        proc.stdin.write(stdin)
        await proc.stdin.drain()
        proc.stdin.close()
    try:
        while True:
            line = await asyncio.wait_for(proc.stdout.readline(), timeout=timeout)
            if not line:
                break
            await resp.write(line)
    except asyncio.TimeoutError:
        proc.kill()
        await resp.write(b'{"event":"error","message":"scrape timed out"}\n')
    code = await proc.wait()
    await err_task
    if code not in (0, None):
        err = b"".join(stderr_chunks).decode("utf-8", "replace").strip()
        if err:
            await resp.write(
                (json.dumps({"event": "error", "message": err[:300]}) + "\n").encode()
            )
    await resp.write_eof()
    return resp
