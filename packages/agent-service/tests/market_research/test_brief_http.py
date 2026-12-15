"""GET /v1/creator-campaign/market-research/{id} — the brief the screen refetches."""

from __future__ import annotations

from aiohttp.test_utils import TestClient, TestServer

from ascent.platforms.http import HttpAdapter
from market_research.conftest import good_brief
from research.sanitize import sanitize_brief
from research.store import FileBriefStore


async def _client() -> TestClient:
    client = TestClient(TestServer(HttpAdapter(port=0).build_app()))
    await client.start_server()
    return client


async def test_a_saved_brief_is_readable(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("MARKET_RESEARCH_DIR", str(tmp_path))
    brief = sanitize_brief(good_brief()).brief
    assert brief is not None
    brief_id = await FileBriefStore(tmp_path).save(brief)

    client = await _client()
    try:
        resp = await client.get(f"/v1/creator-campaign/market-research/{brief_id}")
        body = await resp.json()
    finally:
        await client.close()

    assert resp.status == 200
    assert body["briefId"] == brief_id
    assert body["mode"] == "saved"
    assert body["saved"] is True
    assert body["problems"] == []
    assert body["brief"]["brand"]["name"] == "Melixir"
    assert body["brief"]["headline"] == brief.headline


async def test_posting_a_url_saves_a_brief_the_get_can_read(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("MARKET_RESEARCH_DIR", str(tmp_path))
    client = await _client()
    try:
        created = await client.post(
            "/v1/creator-campaign/market-research",
            json={"url": "https://www.melixir.com", "mode": "mock"},
        )
        body = await created.json()
        fetched = await client.get(
            f"/v1/creator-campaign/market-research/{body['briefId']}"
        )
    finally:
        await client.close()

    assert created.status == 200
    assert body["saved"] is True
    assert body["mode"] == "mock"
    assert body["problems"] == []
    assert body["brief"]["brand"]["name"]
    assert fetched.status == 200


async def test_posting_without_a_url_is_400(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("MARKET_RESEARCH_DIR", str(tmp_path))
    client = await _client()
    try:
        resp = await client.post("/v1/creator-campaign/market-research", json={})
    finally:
        await client.close()

    assert resp.status == 400


async def test_a_missing_brief_is_404(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("MARKET_RESEARCH_DIR", str(tmp_path))
    client = await _client()
    try:
        resp = await client.get("/v1/creator-campaign/market-research/no-such-brief")
        body = await resp.json()
    finally:
        await client.close()

    assert resp.status == 404
    assert body["error"] == "저장된 브리프가 없습니다: no-such-brief"


async def test_an_unreadable_brief_is_not_reported_as_missing(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("MARKET_RESEARCH_DIR", str(tmp_path))
    (tmp_path / "broken-aaaaaa.json").write_text("{", encoding="utf-8")
    client = await _client()
    try:
        resp = await client.get("/v1/creator-campaign/market-research/broken-aaaaaa")
    finally:
        await client.close()

    assert resp.status == 502
