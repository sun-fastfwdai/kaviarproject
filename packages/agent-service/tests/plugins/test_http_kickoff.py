"""Kickoff over /v1/creator-campaign/chat/stream: profile KICKOFF.md + resumed shortcut."""

from __future__ import annotations

import json
import os
import sys

from aiohttp.test_utils import TestClient, TestServer

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from fakes import profile  # noqa: E402

from ascent.platforms.base import MessageEvent  # noqa: E402
from ascent.platforms.http import HttpAdapter  # noqa: E402

KICKOFF = profile("creator-campaign").kickoff


async def _client(adapter: HttpAdapter) -> TestClient:
    client = TestClient(TestServer(adapter.build_app()))
    await client.start_server()
    return client


def _ndjson(text: str) -> list[dict]:
    return [json.loads(line) for line in text.splitlines() if line.strip()]


async def test_kickoff_body_substitutes_the_intake_prompt():
    adapter = HttpAdapter(port=0)
    seen: list[MessageEvent] = []

    async def runner(event: MessageEvent) -> None:
        seen.append(event)
        await adapter.send(event.source, "안녕하세요! 링크와 예산을 알려주세요.")

    adapter.set_message_handler(runner)
    client = await _client(adapter)
    try:
        resp = await client.post(
            "/v1/creator-campaign/chat/stream",
            json={"kickoff": "intake", "campaignId": "camp-1"},
            headers={"x-user-id": "u1"},
        )
        assert resp.status == 200
        events = _ndjson(await resp.text())
    finally:
        await client.close()

    assert len(seen) == 1
    assert seen[0].text == KICKOFF
    assert seen[0].text.startswith("[kickoff:intake]")
    assert seen[0].source.thread_id == "camp-1"
    assert events[-1] == {"type": "reply", "reply": "안녕하세요! 링크와 예산을 알려주세요."}


async def test_kickoff_revisit_replays_last_reply_without_a_turn():
    adapter_calls: list[str] = []

    async def resume_provider(source) -> str | None:
        adapter_calls.append(source.thread_id)
        return "지난번 인사입니다."

    adapter = HttpAdapter(port=0, resume_provider=resume_provider)

    async def runner(_event: MessageEvent) -> None:  # pragma: no cover - must not run
        raise AssertionError("kickoff revisit must not start a turn")

    adapter.set_message_handler(runner)
    client = await _client(adapter)
    try:
        resp = await client.post(
            "/v1/creator-campaign/chat/stream",
            json={"kickoff": "intake", "campaignId": "camp-9"},
            headers={"x-user-id": "u1"},
        )
        events = _ndjson(await resp.text())
    finally:
        await client.close()

    assert adapter_calls == ["camp-9"]
    assert events == [{"type": "reply", "reply": "지난번 인사입니다.", "resumed": True}]


async def test_kickoff_runs_a_turn_when_history_is_empty():
    async def resume_provider(_source) -> str | None:
        return None  # fresh session

    adapter = HttpAdapter(port=0, resume_provider=resume_provider)

    async def runner(event: MessageEvent) -> None:
        await adapter.send(event.source, "첫 인사")

    adapter.set_message_handler(runner)
    client = await _client(adapter)
    try:
        resp = await client.post(
            "/v1/creator-campaign/chat/stream",
            json={"kickoff": "intake", "campaignId": "camp-2"},
            headers={"x-user-id": "u1"},
        )
        events = _ndjson(await resp.text())
    finally:
        await client.close()
    assert events[-1] == {"type": "reply", "reply": "첫 인사"}


async def test_kickoff_resume_only_skips_llm_when_empty():
    async def resume_provider(_source) -> str | None:
        return None

    adapter = HttpAdapter(port=0, resume_provider=resume_provider)

    async def runner(_event: MessageEvent) -> None:  # pragma: no cover
        raise AssertionError("resumeOnly must not start a turn")

    adapter.set_message_handler(runner)
    client = await _client(adapter)
    try:
        resp = await client.post(
            "/v1/creator-campaign/chat/stream",
            json={"kickoff": "intake", "resumeOnly": True, "campaignId": "camp-3"},
            headers={"x-user-id": "u1"},
        )
        events = _ndjson(await resp.text())
    finally:
        await client.close()
    assert events == [{"type": "reply", "reply": "", "resumed": False}]


async def test_explicit_message_wins_over_kickoff():
    adapter = HttpAdapter(port=0, resume_provider=None)
    seen: list[str] = []

    async def runner(event: MessageEvent) -> None:
        seen.append(event.text)
        await adapter.send(event.source, "ok")

    adapter.set_message_handler(runner)
    client = await _client(adapter)
    try:
        await client.post(
            "/v1/creator-campaign/chat/stream",
            json={"message": "예산은 5백만원", "kickoff": "intake", "campaignId": "c"},
            headers={"x-user-id": "u1"},
        )
    finally:
        await client.close()
    assert seen == ["예산은 5백만원"]


async def test_the_ads_kickoff_threads_on_a_brand_not_a_campaign():
    """`thread_role: brand`, so `campaignId` is not what opens this chat."""
    adapter = HttpAdapter(port=0)
    seen: list[MessageEvent] = []

    async def runner(event: MessageEvent) -> None:
        seen.append(event)
        await adapter.send(event.source, "Meta는 연결돼 있고 광고 계정은 아직입니다.")

    adapter.set_message_handler(runner)
    client = await _client(adapter)
    try:
        resp = await client.post(
            "/v1/ads/chat/stream",
            json={"kickoff": "ads", "brandId": "brand-1"},
            headers={"x-user-id": "u1"},
        )
        assert resp.status == 200
        events = _ndjson(await resp.text())
    finally:
        await client.close()

    assert len(seen) == 1
    assert seen[0].text == profile("ads").kickoff
    assert seen[0].source.chat_type == "ads"
    assert seen[0].source.thread_id == "brand-1"
    assert events[-1]["reply"] == "Meta는 연결돼 있고 광고 계정은 아직입니다."


async def test_an_ads_chat_with_no_message_and_no_kickoff_is_still_400():
    adapter = HttpAdapter(port=0)
    client = await _client(adapter)
    try:
        resp = await client.post(
            "/v1/ads/chat/stream",
            json={"brandId": "brand-1"},
            headers={"x-user-id": "u1"},
        )
        assert resp.status == 400
    finally:
        await client.close()


async def test_unknown_kickoff_and_plain_chat_still_400_without_message():
    adapter = HttpAdapter(port=0)
    client = await _client(adapter)
    try:
        # Store has no KICKOFF.md, so a kickoff body is just a missing message.
        resp = await client.post(
            "/v1/store/chat/stream",
            json={"kickoff": "intake", "slug": "acme"},
            headers={"x-user-id": "u1"},
        )
        assert resp.status == 400
        # Non-stream /chat has no kickoff support at all.
        resp = await client.post(
            "/v1/creator-campaign/chat",
            json={"kickoff": "intake"},
            headers={"x-user-id": "u1"},
        )
        assert resp.status == 400
    finally:
        await client.close()
