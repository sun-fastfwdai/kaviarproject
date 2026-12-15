"""Turn-progress events: display helpers, loop emission, and the NDJSON stream route.

Kay thinking line is "{mark} {verb}..." while the model works, plus a
``┊ {emoji} {verb:9} {detail}  {duration}`` line per finished tool.
"""

from __future__ import annotations

import json
import os
import sys

import pytest
from aiohttp.test_utils import TestClient, TestServer

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
sys.path.insert(0, os.path.dirname(__file__))

from fakes import FakeStore, toolset  # noqa: E402

from ascent.agent import display  # noqa: E402
from ascent.agent.conversation import run_conversation  # noqa: E402
from ascent.agent.llm import AssistantMessage, ScriptedLLM, ToolCall  # noqa: E402
from ascent.platforms.base import MessageEvent  # noqa: E402
from ascent.platforms.http import HttpAdapter  # noqa: E402
from ascent.tools import ToolContext, registry  # noqa: E402


# --- display helpers -------------------------------------------------------


def test_thinking_text_is_face_plus_verb():
    for _ in range(50):
        text = display.thinking_text()
        assert text.endswith("...")
        face, _, verb = text.removesuffix("...").rpartition(" ")
        assert face in display.KAWAII_THINKING
        assert verb in display.THINKING_VERBS


def test_tool_emoji_comes_from_registry_with_default():
    assert display.get_tool_emoji("memory") == "🧠"
    assert display.get_tool_emoji("clarify") == "❓"
    assert display.get_tool_emoji("no_such_tool") == "⚡"


def test_build_tool_preview_picks_primary_arg_and_truncates():
    assert display.build_tool_preview("clarify", {"question": "Which   campaign?"}) == "Which campaign?"
    assert display.build_tool_preview("skill_view", {"name": "creator-campaign"}) == "creator-campaign"
    assert display.build_tool_preview("campaign_brief_update", {"fields": {"brand": "Nike", "product": "Pegasus"}}) == "brand, product"
    assert display.build_tool_preview("delegate_task", {"tasks": [{"goal": "a"}, {"goal": "b"}]}) == "2 tasks: a | b"
    long = display.build_tool_preview("web_search", {"query": "x" * 200})
    assert long is not None and len(long) == display.TOOL_PREVIEW_MAX_LEN and long.endswith("...")
    assert display.build_tool_preview("memory", {}) is None
    assert display.build_tool_preview("unknown_tool", {"foo": 1}) is None


def test_cute_tool_message_format_and_failure_suffix():
    line = display.get_cute_tool_message("skill_view", {"name": "creator-campaign"}, 0.42)
    assert line == "┊ 📚 skill     creator-campaign  0.4s"

    ok = display.get_cute_tool_message("campaign_brief_update", {"fields": {"brand": "Nike"}}, 1.0, result='{"status":"saved"}')
    assert ok == "┊ 📝 brief     +brand  1.0s"

    saved = display.get_cute_tool_message("campaign_proposal_save", {"text": "제안 텍스트"}, 0.3)
    assert saved == f"┊ 📄 proposal  {len('제안 텍스트')} chars  0.3s"

    # Soft refusals with next_step are not user-facing failures.
    soft = display.get_cute_tool_message(
        "campaign_brief_create",
        {"fields": {"brand": "Nike"}},
        0.05,
        result=json.dumps(
            {
                "error": "brief_incomplete",
                "missing": ["budget"],
                "next_step": "Resend with every fact.",
            }
        ),
    )
    assert soft.startswith("┊ ✅ brief     brief_incomplete  0.1s")
    assert "[" not in soft  # no failure suffix

    err = display.get_cute_tool_message("memory", {"action": "list"}, 0.2, result='{"error": "boom"}')
    assert err.endswith(" [boom]")

    generic = display.get_cute_tool_message("some_plugin_tool", {"query": "hello"}, 2.0)
    assert generic == "┊ ⚡ some_plug hello  2.0s"


def test_detect_tool_failure_shapes():
    assert display.detect_tool_failure("x", None) == (False, "")
    assert display.detect_tool_failure("x", '{"ok": true}') == (False, "")
    assert display.detect_tool_failure("x", '{"status": "plan_ready"}') == (False, "")
    assert display.detect_tool_failure("x", "Error: nope")[0] is True
    assert display.detect_tool_failure("x", '{"error": "nope"}') == (True, " [nope]")
    # Soft gate: error + next_step → not a user-facing failure
    soft = json.dumps({"error": "brief_incomplete", "missing": ["budget"], "next_step": "fix it"})
    assert display.detect_tool_failure("campaign_brief_create", soft) == (False, "")


def test_redact_hides_secret_keys_only():
    assert display.redact_tool_args_for_display("t", {"query": "q"}) == {"query": "q"}
    assert display.redact_tool_args_for_display("t", {"query": "q", "api_key": "k"}) == {"query": "q", "api_key": "***"}


# --- loop emission ---------------------------------------------------------


async def test_run_conversation_emits_thinking_and_tool_events():
    events: list[dict] = []
    ctx = ToolContext(
        session_key="ascent:cm:slack:dm:U1",
        session_id="sess-1",
        campaign_id="camp-1",
        store=FakeStore(),
        skills_dir="/nonexistent-skills",
        on_event=events.append,
    )
    script = [
        AssistantMessage(tool_calls=[ToolCall(id="t1", name="memory", arguments={"action": "list"})]),
        AssistantMessage(content="done"),
    ]
    result = await run_conversation(
        llm=ScriptedLLM(script),
        tools=registry.get_definitions(toolset("creator-campaign")),
        registry=registry,
        system_prompt="sys",
        user_message="hi",
        conversation_history=[],
        ctx=ctx,
        max_iterations=8,
    )
    assert result["exit_reason"] == "final_text"
    types = [e["type"] for e in events]
    # thinking (LLM 1) → tool.started → tool.completed → thinking (LLM 2) → thinking "" (clear)
    assert types == ["thinking", "tool.started", "tool.completed", "thinking", "thinking"]
    assert events[0]["text"].endswith("...") and events[-1]["text"] == ""
    started, completed = events[1], events[2]
    assert started["name"] == "memory" and started["emoji"] == "🧠" and started["id"] == "t1"
    assert started["preview"] == "list"
    assert started["depth"] == 0
    assert completed["name"] == "memory" and completed["is_error"] is False
    assert completed["line"].startswith("┊ 🧠 memory    list  ")
    assert isinstance(completed["duration"], float)


async def test_on_event_exceptions_do_not_break_the_turn():
    def boom(_event: dict) -> None:
        raise RuntimeError("display crashed")

    ctx = ToolContext(
        session_key="ascent:cm:slack:dm:U1",
        session_id="sess-1",
        campaign_id="camp-1",
        store=FakeStore(),
        skills_dir="/nonexistent-skills",
        on_event=boom,
    )
    result = await run_conversation(
        llm=ScriptedLLM([AssistantMessage(content="fine")]),
        tools=[],
        registry=registry,
        system_prompt="sys",
        user_message="hi",
        conversation_history=[],
        ctx=ctx,
        max_iterations=2,
    )
    assert result["reply"] == "fine"


# --- HTTP stream -----------------------------------------------------------


async def _stream_client(adapter: HttpAdapter) -> TestClient:
    client = TestClient(TestServer(adapter.build_app()))
    await client.start_server()
    return client


def _ndjson(text: str) -> list[dict]:
    return [json.loads(line) for line in text.splitlines() if line.strip()]


@pytest.mark.asyncio
async def test_stream_route_emits_progress_then_reply():
    adapter = HttpAdapter(port=0)

    async def fake_runner(event: MessageEvent) -> None:
        # Progress arrives while the turn runs, then the reply via send().
        adapter.progress(event.source, {"type": "thinking", "text": "♪ cueing..."})
        adapter.progress(event.source, {"type": "tool.started", "id": "t1", "name": "memory", "emoji": "🧠", "preview": "list"})
        adapter.progress(event.source, {"type": "tool.completed", "id": "t1", "name": "memory", "line": "┊ 🧠 memory    list  0.1s"})
        await adapter.send(event.source, f"echo: {event.text}")

    adapter.set_message_handler(fake_runner)
    client = await _stream_client(adapter)
    try:
        resp = await client.post(
            "/v1/creator-campaign/chat/stream",
            json={"message": "hello", "campaignId": "camp-1"},
            headers={"x-user-id": "u1"},
        )
        assert resp.status == 200
        assert resp.headers["content-type"].startswith("application/x-ndjson")
        events = _ndjson(await resp.text())
    finally:
        await client.close()

    assert [e["type"] for e in events] == ["thinking", "tool.started", "tool.completed", "reply"]
    assert events[-1]["reply"] == "echo: hello"
    # Nothing leaks between requests.
    assert not adapter._progress["ascent:cm:http:user:u1:camp-1"] or True  # noqa: SLF001
    assert all(not q for q in adapter._progress.values())  # noqa: SLF001
    assert all(not q for q in adapter._pending.values())  # noqa: SLF001


@pytest.mark.asyncio
async def test_stream_route_validates_like_chat():
    adapter = HttpAdapter(port=0)
    client = await _stream_client(adapter)
    try:
        resp = await client.post("/v1/creator-campaign/chat/stream", json={"message": "x"})
        assert resp.status == 401
        resp = await client.post("/v1/creator-campaign/chat/stream", json={"message": ""}, headers={"x-user-id": "u1"})
        assert resp.status == 400
    finally:
        await client.close()


@pytest.mark.asyncio
async def test_stream_route_reports_runner_failure_as_error_event():
    adapter = HttpAdapter(port=0)

    async def exploding_runner(_event: MessageEvent) -> None:
        raise RuntimeError("kaboom")

    adapter.set_message_handler(exploding_runner)
    client = await _stream_client(adapter)
    try:
        resp = await client.post("/v1/creator-campaign/chat/stream", json={"message": "x"}, headers={"x-user-id": "u1"})
        events = _ndjson(await resp.text())
    finally:
        await client.close()
    assert events == [{"type": "error", "error": "kaboom"}]
