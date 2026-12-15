"""The research chat: its first turn, its context, and what it reports while working.

The analyst is the first profile whose value depends on one turn taking a minute,
so two things are asserted here that the other chats don't need: that a URL makes
it run instead of asking questions, and that the run narrates itself on the way
through. The rest is the profile contract — a read-only toolset, and a prompt
that already knows which brief the chat is about.
"""

from __future__ import annotations

import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import pytest  # noqa: E402
from aiohttp.test_utils import TestClient, TestServer  # noqa: E402
from fakes import FakeStore, profile  # noqa: E402

from ascent.agent.ai_agent import AgentManager  # noqa: E402
from ascent.agent.llm import AssistantMessage, ScriptedLLM  # noqa: E402
from ascent.agent.profile_env import build_env  # noqa: E402
from ascent.config import Config  # noqa: E402
from ascent.platforms.base import MessageEvent  # noqa: E402
from ascent.platforms.http import HttpAdapter  # noqa: E402
from research import sanitize_brief  # noqa: E402
from research.store import FileBriefStore  # noqa: E402
from ascent.session_store import SessionRecord  # noqa: E402

from .conftest import SITE, good_brief

_SKILLS_DIR = os.path.join(os.path.dirname(__file__), "..", "..", "skills")


def _config() -> Config:
    return Config(database_url="postgres://unused", skills_dir=_SKILLS_DIR)


def _session(brief_id: str | None = None) -> SessionRecord:
    return SessionRecord(
        session_key="ascent:cm:http:research:u1" + (f":{brief_id}" if brief_id else ""),
        session_id="sess-1",
        campaign_id=None,
        chat_type="research",
        chat_id="u1",
        thread_id=brief_id,
        user_id="u1",
    )


async def _turn(session: SessionRecord, llm: ScriptedLLM) -> AgentManager:
    manager = AgentManager(_config(), FakeStore(), llm=llm)
    await manager.run_turn(session=session, user_message=SITE, history=[])
    return manager


@pytest.fixture
def with_plugins(tmp_path, monkeypatch):
    """The market-research tools registered, the way boot registers them.

    The analyst's tools come from a plugin, and `profile.yaml` only names that
    plugin's toolset — so a turn can only offer them if the plugin loaded first.
    That is the order `__main__.py` uses, and this fixture is that order.
    """
    monkeypatch.setenv("MARKET_RESEARCH_DIR", str(tmp_path))
    yield


@pytest.fixture
def plugin(tmp_path, monkeypatch):
    """The plugin module itself, by path (its directory name has a hyphen)."""
    from pathlib import Path

    monkeypatch.setenv("MARKET_RESEARCH_DIR", str(tmp_path))
    from fakes import load_plugin_module

    return load_plugin_module(
        "market_research_plugin_chat",
        Path(__file__).resolve().parents[2] / "plugins" / "market-research",
    )


class RecordingCtx:
    """A tool context that only collects the events a turn would have streamed."""

    def __init__(self) -> None:
        self.events: list[dict] = []

    def on_event(self, event: dict) -> None:
        self.events.append(event)


@pytest.fixture
def saved_brief(tmp_path, monkeypatch):
    """One brief on disk, and the store the chat will read it from."""
    monkeypatch.setenv("MARKET_RESEARCH_DIR", str(tmp_path))
    brief = sanitize_brief(good_brief()).brief
    assert brief is not None

    async def save() -> str:
        return await FileBriefStore(tmp_path).save(brief)

    return brief, save


# -- The profile ------------------------------------------------------------


def test_the_analyst_builds_the_brief_itself_with_no_escape_hatch(with_plugins) -> None:
    p = profile("research")
    # The job is the plugin's toolset, so a tool it gains reaches this chat.
    assert p.toolsets == ("market_research",)
    tools = p.enabled_tools([])
    # The collection primitives, the draft, at least one of each recording
    # shape, and the gate.
    assert {"research_fetch_page", "research_search", "research_classify", "research_queries"} <= set(tools)
    assert {"research_draft_open", "research_set_brand", "research_add_competitor"} <= set(tools)
    assert {"research_draft_check", "research_commit", "research_get_section", "research_list"} <= set(tools)
    # The one-call pipeline stays with Kay and the HTTP form. If the analyst
    # had it, it would be the step the model always takes.
    assert "market_research_run" not in tools
    # No other surface: no campaigns, no creators, no stores.
    assert not any(n.startswith(("edit_", "create_", "publish_", "bind_")) for n in tools)
    assert "skill_view" not in tools


def test_the_analysts_thread_is_a_brief() -> None:
    p = profile("research")
    assert p.thread_role == "brief"
    assert p.env == "research_brief"
    assert p.chat_type == "research"


def test_the_soul_makes_the_first_turn_a_sequence_and_edits_need_evidence() -> None:
    soul = " ".join(profile("research").soul.split())
    # A URL starts the work, without questions.
    assert "start immediately" in soul
    assert "Do not ask what they want researched" in soul
    # The sequence and its order rules: classify keys the queries, the
    # conclusion comes last, gaps after trying.
    assert "`research_draft_open`" in soul
    assert "`research_check_presence`" in soul
    assert "`research_commit`" in soul
    assert "`research_set_headline` after the evidence" in soul
    # Editing is row-level now, but never unsourced.
    assert "one row at a time" in soul
    assert "never without evidence" in soul
    assert "not legal advice" in soul


async def test_a_research_turn_offers_the_research_tools_and_nothing_else(with_plugins) -> None:
    llm = ScriptedLLM([AssistantMessage(content="ok")])
    await _turn(_session(), llm)
    offered = {t["function"]["name"] for t in llm.tool_sets[0]}
    assert {
        "research_fetch_page",
        "research_check_presence",
        "research_search",
        "research_draft_open",
        "research_add_competitor",
        "research_commit",
        "research_get_section",
    } <= offered
    # The one-call pipeline is registered (Kay uses it) but not offered here.
    assert "market_research_run" not in offered
    assert "create_store" not in offered
    assert "bind_campaign" not in offered
    # `plugins: none` — the analyst takes the market-research tools it names and
    # not the other plugins' tools that loaded beside them.
    assert "campaign_creator_update" not in offered


async def test_the_research_prompt_is_about_the_brief_not_the_skill_library() -> None:
    llm = ScriptedLLM([AssistantMessage(content="ok")])
    await _turn(_session(), llm)
    prompt = llm.calls[0][0]["content"]
    assert "market research analyst" in prompt
    assert "# Available skills" not in prompt
    assert "# Environment" in prompt


# -- The environment block --------------------------------------------------


async def test_an_empty_chat_is_told_a_url_is_what_starts_one(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("MARKET_RESEARCH_DIR", str(tmp_path))
    env = await build_env(profile("research"), _session(), FakeStore())
    assert "No brief in this chat yet" in env
    assert "research_draft_open" in env


async def test_an_open_draft_is_the_tools_job_not_the_env_block() -> None:
    """Draft state lives in plugin tools; the env only names the brief."""
    env = await build_env(profile("research"), _session(), FakeStore())
    assert "research_draft_open" in env or "research_commit" in env


async def test_a_chat_on_an_unmade_brief_names_it() -> None:
    env = await build_env(profile("research"), _session("never-made-abc123"), FakeStore())
    assert "never-made-abc123" in env


async def test_a_saved_brief_is_named_in_the_prompt(saved_brief) -> None:
    _brief, save = saved_brief
    brief_id = await save()
    env = await build_env(profile("research"), _session(brief_id), FakeStore())
    assert brief_id in env
    assert "research_get_section" in env


async def test_an_unreadable_brief_costs_context_not_the_turn(monkeypatch, tmp_path) -> None:
    monkeypatch.setenv("MARKET_RESEARCH_DIR", str(tmp_path))
    (tmp_path / "broken.json").write_text("{not json", encoding="utf-8")
    env = await build_env(profile("research"), _session("broken"), FakeStore())
    assert "broken" in env


# -- The first turn ---------------------------------------------------------


async def test_a_url_with_no_brief_makes_the_sequence_the_obvious_first_move(with_plugins) -> None:
    asked: list[str] = []

    def script(messages):
        asked.append(messages[0]["content"])
        return AssistantMessage(content="사이트를 읽어보겠습니다.")

    llm = ScriptedLLM(script)
    await _turn(_session(), llm)

    prompt = " ".join(asked[0].split())
    assert "start immediately" in prompt
    assert "Do not ask what they want researched" in prompt
    assert "No brief in this chat yet" in prompt
    offered = {t["function"]["name"] for t in llm.tool_sets[0]}
    assert "research_draft_open" in offered
    assert "market_research_run" not in offered


async def test_a_chat_that_already_has_a_brief_is_pointed_at_it_instead(saved_brief) -> None:
    _, save = saved_brief
    brief_id = await save()
    llm = ScriptedLLM([AssistantMessage(content="ok")])
    await _turn(_session(brief_id), llm)

    prompt = llm.calls[0][0]["content"]
    assert f"`{brief_id}`" in prompt
    assert "never restate" in prompt


# -- Progress, as the run happens ------------------------------------------


def test_the_plugin_turns_pipeline_steps_into_research_step_events(plugin) -> None:
    """What the panel prints while a minute-long run is in progress."""
    ctx = RecordingCtx()
    on_step = plugin._step_emitter(ctx)

    on_step("fetch", "started", SITE)
    on_step("synthesize", "done", "경쟁 6")
    on_step("save", "failed", "did not pass validation")

    assert [e["type"] for e in ctx.events] == ["research.step"] * 3
    assert [e["status"] for e in ctx.events] == ["started", "done", "failed"]
    # The line is already a sentence; the panel prints it as-is.
    assert ctx.events[0]["line"].endswith(SITE)
    assert "브리프 작성" in ctx.events[1]["line"]
    assert ctx.events[2]["line"].startswith("✗")


def test_a_step_with_no_context_to_report_to_is_not_an_error(plugin) -> None:
    """A run started outside a chat (HTTP, a script) has nowhere to print."""
    plugin._step_emitter(None)("fetch", "started", SITE)


async def test_a_finished_run_announces_the_brief_it_produced(plugin) -> None:
    """`research.brief` is what tells the screen its subject changed."""
    ctx = RecordingCtx()
    payload = json.loads(await plugin.handle_run({"url": SITE, "mode": "mock"}, ctx=ctx))

    announced = [e for e in ctx.events if e["type"] == "research.brief"]
    assert len(announced) == 1
    assert announced[0]["briefId"] == payload["brief_id"]
    assert announced[0]["saved"] is True
    assert announced[0]["url"] == SITE


# -- The route --------------------------------------------------------------


async def test_the_research_route_threads_on_the_brief_id() -> None:
    adapter = HttpAdapter(port=0)
    seen: list[MessageEvent] = []

    async def runner(event: MessageEvent) -> None:
        seen.append(event)
        await adapter.send(event.source, "ok")

    adapter.set_message_handler(runner)
    client = TestClient(TestServer(adapter.build_app()))
    await client.start_server()
    try:
        resp = await client.post(
            "/v1/research/chat/stream",
            json={"message": "뭐가 막혔어?", "briefId": "melixir-com-cd4c0b"},
            headers={"x-user-id": "u1"},
        )
        assert resp.status == 200
        body = await resp.text()
    finally:
        await client.close()

    assert len(seen) == 1
    assert seen[0].source.chat_type == "research"
    assert seen[0].source.thread_id == "melixir-com-cd4c0b"
    # NDJSON, and the reply is the last line — the panel reads it that way.
    events = [json.loads(line) for line in body.splitlines() if line.strip()]
    assert events[-1] == {"type": "reply", "reply": "ok"}


async def test_the_research_route_needs_a_user_and_a_message() -> None:
    adapter = HttpAdapter(port=0)
    client = TestClient(TestServer(adapter.build_app()))
    await client.start_server()
    try:
        anonymous = await client.post("/v1/research/chat/stream", json={"message": "hi"})
        empty = await client.post(
            "/v1/research/chat/stream", json={}, headers={"x-user-id": "u1"}
        )
    finally:
        await client.close()
    assert anonymous.status == 401
    assert empty.status == 400


async def test_every_loaded_profile_has_a_chat_route() -> None:
    from fakes import profiles

    paths = {r.resource.canonical for r in HttpAdapter(port=0).build_app().router.routes()}
    for p in profiles().all():
        assert f"/v1/{p.route}/chat/stream" in paths


async def test_a_profile_that_does_not_exist_has_no_route() -> None:
    adapter = HttpAdapter(port=0)
    client = TestClient(TestServer(adapter.build_app()))
    await client.start_server()
    try:
        resp = await client.post(
            "/v1/nobody/chat/stream", json={"message": "hi"}, headers={"x-user-id": "u1"}
        )
    finally:
        await client.close()
    assert resp.status == 404
