"""GET /v1/marketing/kit/{id} and /v1/marketing/asset/{name} — what the board refetches."""

from __future__ import annotations

from aiohttp.test_utils import TestClient, TestServer

from ascent.platforms.http import HttpAdapter
from kit.schema import MarketingKit
from kit.store import FileKitStore


async def _client() -> TestClient:
    client = TestClient(TestServer(HttpAdapter(port=0).build_app()))
    await client.start_server()
    return client


async def test_a_saved_kit_is_readable(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("MARKETING_KITS_DIR", str(tmp_path))
    kit = MarketingKit(brief_id="saenggwabang-com-4faa04", goal={"objective": "미국 침투", "metric": "저장률"})
    kit_id = await FileKitStore(tmp_path).save(kit)

    client = await _client()
    try:
        resp = await client.get(f"/v1/marketing/kit/{kit_id}")
        body = await resp.json()
    finally:
        await client.close()

    assert resp.status == 200
    assert body["kitId"] == kit_id
    assert body["kit"]["brief_id"] == kit_id
    assert body["kit"]["goal"]["objective"] == "미국 침투"


async def test_a_missing_kit_is_404(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("MARKETING_KITS_DIR", str(tmp_path))
    client = await _client()
    try:
        resp = await client.get("/v1/marketing/kit/no-such-kit")
        body = await resp.json()
    finally:
        await client.close()

    assert resp.status == 404
    assert body["error"] == "저장된 킷이 없습니다: no-such-kit"


async def test_an_unreadable_kit_is_not_reported_as_missing(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("MARKETING_KITS_DIR", str(tmp_path))
    (tmp_path / "broken-aaaaaa.json").write_text("{", encoding="utf-8")
    client = await _client()
    try:
        resp = await client.get("/v1/marketing/kit/broken-aaaaaa")
    finally:
        await client.close()

    assert resp.status == 502


async def test_a_produced_asset_is_readable(tmp_path, monkeypatch) -> None:
    assets = tmp_path / "assets"
    assets.mkdir()
    monkeypatch.setenv("MARKETING_ASSETS_DIR", str(assets))
    name = "saenggwabang-com-4faa04_instagram-royal-unbox_6386e698.png"
    (assets / name).write_bytes(b"\x89PNG\r\n")

    client = await _client()
    try:
        resp = await client.get(f"/v1/marketing/asset/{name}")
        body = await resp.read()
    finally:
        await client.close()

    assert resp.status == 200
    assert resp.content_type == "image/png"
    assert body.startswith(b"\x89PNG")


async def test_an_asset_name_that_escapes_the_dir_is_400(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("MARKETING_ASSETS_DIR", str(tmp_path))
    client = await _client()
    try:
        resp = await client.get("/v1/marketing/asset/..%2Fsecret.png")
    finally:
        await client.close()

    assert resp.status == 400
