"""Start, stop, and status over HTTP, without a database or TikHub."""

from __future__ import annotations

import asyncio
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))

from aiohttp.test_utils import TestClient, TestServer  # noqa: E402

from ascent.graph.http import _Snapshot, build_app  # noqa: E402
from ascent.graph.service import CrawlDirector, CrawlFleet  # noqa: E402


async def _board(_refresh: bool = False) -> dict:
    return {
        "db": {"total": 10, "ugc": 4, "beauty": 3, "withEmail": 2},
        "quota": 80,
        "recentSeeds": [
            {
                "username": "ada",
                "status": "expanded",
                "pages_done": 2,
                "accounts_new": 5,
                "note": None,
            }
        ],
        "recentRuns": [],
        "model": "openai:gpt-5.4-nano",
    }


def _client(director: CrawlDirector, token: str = "") -> TestClient:
    app = build_app(director=director, board=_board, token=token)
    return TestClient(TestServer(app))


async def test_polling_the_board_never_counts_the_table() -> None:
    """The board polls every 2s and the counts scan the accounts table.

    Refreshing them on a timer meant that scan ran for as long as a tab stayed
    open — a 30-second statement every minute on the database the web app
    shares, whether or not a person was reading the numbers. Only the recount
    button may start one.
    """
    calls = 0

    async def load() -> dict:
        nonlocal calls
        calls += 1
        return {"total": calls}

    snapshot = _Snapshot("counts", load)

    assert (await snapshot.get())["total"] == 1, "the first caller has nothing to show yet"

    served = [await snapshot.get() for _ in range(20)]
    await asyncio.sleep(0)
    assert calls == 1, "twenty polls must not start a single scan"
    assert all(row["total"] == 1 for row in served), "they read the numbers already taken"

    assert (await snapshot.get(refresh=True))["total"] == 2, "the button recounts"


async def test_two_people_pressing_recount_start_one_scan() -> None:
    calls = 0
    gate = asyncio.Event()

    async def load() -> dict:
        nonlocal calls
        calls += 1
        await gate.wait()
        return {"total": calls}

    snapshot = _Snapshot("counts", load)
    gate.set()
    await snapshot.get()

    gate.clear()
    both = asyncio.gather(snapshot.get(refresh=True), snapshot.get(refresh=True))
    await asyncio.sleep(0)
    gate.set()
    await both
    assert calls == 2, "the second press rides along with the scan already running"


async def test_the_board_keeps_its_last_numbers_when_a_read_fails() -> None:
    reads = 0

    async def load() -> dict:
        nonlocal reads
        reads += 1
        if reads > 1:
            raise RuntimeError("canceling statement due to statement timeout")
        return {"total": 7}

    snapshot = _Snapshot("counts", load)
    assert (await snapshot.get())["total"] == 7
    assert (await snapshot.get(refresh=True))["total"] == 7, "a failed recount shows the last"


def test_local_listen_ignores_the_web_app_port(monkeypatch) -> None:
    from ascent.graph.http import _listen

    monkeypatch.setenv("PORT", "3000")
    monkeypatch.delenv("RAILWAY_ENVIRONMENT", raising=False)
    monkeypatch.delenv("GRAPH_HTTP_PORT", raising=False)
    assert _listen() == ("127.0.0.1", 8791)


def test_railway_listen_uses_port(monkeypatch) -> None:
    from ascent.graph.http import _listen

    monkeypatch.setenv("RAILWAY_ENVIRONMENT", "production")
    monkeypatch.setenv("PORT", "4321")
    assert _listen() == ("0.0.0.0", 4321)


async def test_status_and_health_while_idle() -> None:
    async def run_session(**_kwargs):
        return {"exitReason": "budget", "runId": "x", "requestsUsed": 0, "seedsExpanded": []}

    client = _client(CrawlDirector(run_session, pause_s=0))
    async with client:
        health = await client.get("/healthz")
        assert health.status == 200
        page = await client.get("/")
        assert page.status == 200
        assert "Creator crawl" in await page.text()
        assert "수확 메모" in await page.text()
        status = await client.get("/api/status")
        body = await status.json()
        assert body["phase"] == "idle"
        assert body["db"]["ugc"] == 4
        assert body["quota"] == 80
        assert body["recentSeeds"][0]["username"] == "ada"


async def test_start_then_stop() -> None:
    started = asyncio.Event()

    async def run_session(*, interrupt, on_log, **_kwargs):
        on_log("run live  goal: test")
        started.set()
        while not interrupt.requested:
            await asyncio.sleep(0.01)
        return {"exitReason": "stopped", "runId": "live", "requestsUsed": 1, "seedsExpanded": []}

    director = CrawlDirector(run_session, pause_s=0)
    client = _client(director)
    async with client:
        started_res = await client.post("/api/start", json={"maxRequests": 25, "continuous": True})
        assert started_res.status == 200
        body = await started_res.json()
        assert body["phase"] == "running"
        await started.wait()
        again = await client.post("/api/start", json={"maxRequests": 25})
        assert again.status == 409
        stopped = await client.post("/api/stop")
        assert (await stopped.json())["phase"] == "stopping"
        assert director.task is not None
        await director.task
        done = await (await client.get("/api/status")).json()
        assert done["phase"] == "idle"
        assert done["stopReason"] == "stopped"


async def test_two_platforms_run_together_and_one_can_stop() -> None:
    gates = {name: asyncio.Event() for name in ("tiktok", "instagram")}

    def runner(name: str):
        async def run_session(*, interrupt, on_log, **_kwargs):
            on_log(f"run {name}")
            gates[name].set()
            while not interrupt.requested:
                await asyncio.sleep(0.01)
            return {"exitReason": "stopped", "runId": name, "requestsUsed": 1, "seedsExpanded": []}

        return run_session

    tiktok = CrawlDirector(runner("tiktok"), pause_s=0, platform="tiktok")
    instagram = CrawlDirector(runner("instagram"), pause_s=0, platform="instagram")
    app = build_app(
        fleet=CrawlFleet({"tiktok": tiktok, "instagram": instagram}),
        board=_board,
    )
    client = TestClient(TestServer(app))
    async with client:
        started = await client.post(
            "/api/start",
            json={"platforms": ["tiktok", "instagram", "youtube"], "maxRequests": 25},
        )
        assert started.status == 200
        body = await started.json()
        assert body["crawls"]["tiktok"]["phase"] == "running"
        assert body["crawls"]["instagram"]["phase"] == "running"
        assert body["crawls"]["youtube"]["available"] is False
        assert any("youtube" in note for note in body["startErrors"])
        await gates["tiktok"].wait()
        await gates["instagram"].wait()

        stopped = await client.post("/api/stop", json={"platforms": ["tiktok"]})
        snap = await stopped.json()
        assert snap["crawls"]["tiktok"]["phase"] == "stopping"
        assert snap["crawls"]["instagram"]["phase"] == "running"
        await tiktok.task
        assert instagram.phase == "running"

        missing = await client.post("/api/start", json={"platforms": ["youtube"], "maxRequests": 10})
        assert missing.status == 400
        assert instagram.phase == "running"

        await client.post("/api/stop", json={"platforms": ["instagram"]})
        await instagram.task


async def test_bad_budget_is_400() -> None:
    director = CrawlDirector(lambda **_k: _never(), pause_s=0)
    client = _client(director)
    async with client:
        res = await client.post("/api/start", json={"maxRequests": 0})
        assert res.status == 400


def test_write_tikhub_key_replaces_the_existing_line(tmp_path) -> None:
    from ascent.graph.http import write_tikhub_key

    path = tmp_path / ".env.local"
    path.write_text('DATABASE_URL=postgres://local\nTIKHUB_API_KEY="old"\nOTHER=1\n', encoding="utf-8")
    write_tikhub_key("new-token-value-123456", path)
    text = path.read_text(encoding="utf-8")
    assert 'TIKHUB_API_KEY=new-token-value-123456\n' in text
    assert "old" not in text
    assert "DATABASE_URL=postgres://local" in text
    assert "OTHER=1" in text


async def test_tikhub_key_is_applied_and_not_echoed() -> None:
    seen: dict[str, str] = {}

    async def run_session(**_kwargs):
        return {"exitReason": "budget", "runId": "x", "requestsUsed": 0, "seedsExpanded": []}

    async def setter(key: str) -> dict:
        seen["key"] = key
        if key.startswith("rejected"):
            raise ValueError("TikHub가 이 토큰을 거부했습니다.")
        return {"ok": True, "hint": key[-4:], "quota": 40, "apiKey": key}

    app = build_app(
        director=CrawlDirector(run_session, pause_s=0),
        board=_board,
        set_tikhub_key=setter,
    )
    client = TestClient(TestServer(app))
    secret = "tikhub-live-key-1234"
    async with client:
        page = await client.get("/")
        assert "TikHub 토큰" in await page.text()
        saved = await client.post("/api/tikhub-key", json={"apiKey": secret})
        body = await saved.json()
        raw = await saved.text()
        assert saved.status == 200
        assert body["hint"] == "1234"
        assert body["quota"] == 40
        assert "apiKey" not in body
        assert secret not in raw
        assert seen["key"] == secret

        short = await client.post("/api/tikhub-key", json={"apiKey": "too-short"})
        assert short.status == 400

        rejected = await client.post(
            "/api/tikhub-key", json={"apiKey": "rejected-token-value-0000"}
        )
        assert rejected.status == 400
        assert "거부" in (await rejected.json())["error"]
        assert "rejected-token-value-0000" not in await rejected.text()


async def test_token_gates_the_page_and_the_api() -> None:
    director = CrawlDirector(lambda **_k: _never(), pause_s=0)
    client = _client(director, token="secret")
    async with client:
        page = await client.get("/")
        assert page.status == 200
        text = await page.text()
        assert "로그인" in text
        assert "세션 예산" not in text
        assert (await client.get("/healthz")).status == 200
        assert (await client.get("/api/status")).status == 401
        ok = await client.get("/api/status", headers={"Authorization": "Bearer secret"})
        assert ok.status == 200


async def test_login_cookie_opens_the_page_and_logout_closes_it() -> None:
    director = CrawlDirector(lambda **_k: _never(), pause_s=0)
    client = _client(director, token="secret")
    async with client:
        bad = await client.post("/api/login", json={"password": "nope"})
        assert bad.status == 401
        assert (await client.get("/api/status")).status == 401

        good = await client.post("/api/login", json={"password": "secret"})
        assert good.status == 200
        assert (await client.get("/api/status")).status == 200
        home = await client.get("/")
        assert "Creator crawl" in await home.text()

        await client.post("/api/logout")
        assert (await client.get("/api/status")).status == 401
        again = await client.get("/")
        assert "로그인" in await again.text()


async def _never():
    raise AssertionError("should not run")
