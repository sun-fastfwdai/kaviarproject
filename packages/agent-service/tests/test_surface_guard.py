"""What each chat surface gets, asserted from outside.

These tests were written before the profile refactor to pin the behaviour it had
to preserve: which tools a turn offers, which prompt it builds, how many
iterations it may take, and how a request's body becomes a session. They go
through ``AgentManager.run_turn`` and the real route table rather than the
surface-selection internals, so they say the same thing before and after.
"""

from __future__ import annotations

import os
import sys

from aiohttp.test_utils import TestClient, TestServer

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
sys.path.insert(0, os.path.dirname(__file__))

from fakes import FakeStore, profile  # noqa: E402

from ascent.agent.ai_agent import AgentManager  # noqa: E402
from ascent.agent.llm import AssistantMessage, ScriptedLLM  # noqa: E402
from ascent.config import Config  # noqa: E402
from ascent.platforms.base import MessageEvent  # noqa: E402
from ascent.platforms.http import HttpAdapter  # noqa: E402
from ascent.session_store import SessionRecord  # noqa: E402

_SKILLS_DIR = os.path.join(os.path.dirname(__file__), "..", "skills")


def _config() -> Config:
    return Config(database_url="postgres://unused", skills_dir=_SKILLS_DIR)


def _session(chat_type: str, thread_id: str | None, campaign_id: str | None = None) -> SessionRecord:
    return SessionRecord(
        session_key=f"ascent:cm:http:{chat_type}:u1" + (f":{thread_id}" if thread_id else ""),
        session_id="sess-1",
        campaign_id=campaign_id,
        chat_type=chat_type,
        chat_id="u1",
        thread_id=thread_id,
        user_id="u1",
    )


async def _turn(session: SessionRecord, caller: str = "human") -> tuple[ScriptedLLM, AgentManager]:
    """Run one turn that replies immediately; return the LLM it talked to."""
    llm = ScriptedLLM([AssistantMessage(content="done")])
    manager = AgentManager(_config(), FakeStore(), llm=llm)
    await manager.run_turn(session=session, user_message="hi", history=[], caller=caller)
    return llm, manager


def _brief_already_saved():
    """The intake handler owns a campaign until a brief exists. These tests
    want the model, so the brief is already there."""
    from contextlib import contextmanager

    from ascent.agent.turn_handlers import get_turn_handler

    @contextmanager
    def _patch():
        # Plugins register the handler when the first agent is built.
        AgentManager(_config(), FakeStore(), llm=ScriptedLLM([AssistantMessage(content="done")]))
        handler = get_turn_handler("campaign_intake")
        store_cls = handler.__globals__["brief_mod"].FileBriefStore
        original = store_cls.load

        async def load(self, campaign_id):  # noqa: ARG001
            return {"campaign_id": campaign_id}

        store_cls.load = load
        try:
            yield
        finally:
            store_cls.load = original

    return _patch()


def _offered(llm: ScriptedLLM) -> list[str]:
    return [t["function"]["name"] for t in llm.tool_sets[0]]


def _prompt(llm: ScriptedLLM) -> str:
    return llm.calls[0][0]["content"]


# -- Store surface ----------------------------------------------------------


async def test_a_store_chat_offers_the_store_tools_and_nothing_else() -> None:
    llm, _ = await _turn(_session("store", "acme"))
    offered = _offered(llm)

    assert "create_store" in offered
    assert "open_store_draft" in offered
    assert "patch_landing_section" in offered
    assert "set_product_price" in offered
    assert "set_inventory" in offered
    assert "get_store_stats" in offered
    # Replaced by the split tools, whose names carry the confirm boundary.
    assert "edit_landing" not in offered
    assert "edit_product" not in offered
    # A shop chat cannot reach campaign work, creator APIs or the skill library.
    assert "bind_campaign" not in offered
    assert "skill_view" not in offered
    assert not any(n.startswith("campaign_") for n in offered)
    assert not any(n.startswith("market_research_") for n in offered)


async def test_a_store_prompt_is_about_one_shop_with_no_skills_to_scan() -> None:
    llm, _ = await _turn(_session("store", "acme"))
    prompt = _prompt(llm)

    assert "running one online store" in prompt
    assert "`acme`" in prompt
    assert "# Available skills" not in prompt
    # Rebuild may name a campaign only to refuse one. Any other mention is the
    # campaign chat leaking into this surface.
    lowered = prompt.lower()
    for refusal in (
        "do not ask for a campaign, a campaign id",
        "no new campaign.",
    ):
        assert refusal in lowered
        lowered = lowered.replace(refusal, "", 1)
    assert "campaign" not in lowered


async def test_a_fresh_store_chat_says_there_is_no_store_yet() -> None:
    llm, _ = await _turn(_session("store", None))
    assert "No store yet" in _prompt(llm)


async def test_a_store_build_uses_its_own_iteration_budget() -> None:
    """A store build keeps checking gaps on its own budget."""
    session = _session("store", "acme")
    _, manager = await _turn(session)
    assert manager._cache[session.session_key].max_iterations == profile("store").max_iterations  # noqa: SLF001


async def test_an_agent_caller_is_answered_with_facts_only() -> None:
    llm, _ = await _turn(_session("store", "acme"), caller="agent")
    assert "# Caller" in _prompt(llm)

    llm, _ = await _turn(_session("store", "acme"), caller="human")
    assert "# Caller" not in _prompt(llm)


# -- CM surface -------------------------------------------------------------


async def test_a_campaign_chat_offers_the_campaign_tools_and_no_store_tools() -> None:
    # A campaign with no brief is answered by the intake handler, not the model.
    with _brief_already_saved():
        llm, _ = await _turn(_session("user", "camp-1", campaign_id="camp-1"))
    offered = _offered(llm)

    assert "bind_campaign" in offered
    assert "skill_view" in offered
    assert "clarify" in offered
    assert "create_store" not in offered
    assert "set_product_price" not in offered


async def test_a_campaign_prompt_carries_the_playbook_skills_and_binding() -> None:
    with _brief_already_saved():
        llm, _ = await _turn(_session("user", "camp-1", campaign_id="camp-1"))
    prompt = _prompt(llm)

    assert "# Identity & Playbook" in prompt
    assert "# Available skills" in prompt
    assert "Bound campaign id: camp-1" in prompt


async def test_an_unbound_campaign_chat_says_so() -> None:
    llm, _ = await _turn(_session("user", None))
    assert "No campaign is bound" in _prompt(llm)


async def test_a_campaign_turn_uses_the_campaign_iteration_budget() -> None:
    """The profile's own budget when it names one; the config default otherwise."""
    session = _session("user", None)
    _, manager = await _turn(session)
    declared = profile("creator-campaign").max_iterations
    expected = declared if declared is not None else _config().max_iterations
    assert manager._cache[session.session_key].max_iterations == expected  # noqa: SLF001


# -- Routes -> sessions -----------------------------------------------------


async def _capture(path: str, body: dict) -> MessageEvent:
    """POST to the real route table; return the event the runner would see."""
    adapter = HttpAdapter(port=0)
    seen: list[MessageEvent] = []

    async def runner(event: MessageEvent) -> None:
        seen.append(event)
        await adapter.send(event.source, "ok")

    adapter.set_message_handler(runner)
    client = TestClient(TestServer(adapter.build_app()))
    await client.start_server()
    try:
        resp = await client.post(path, json=body, headers={"x-user-id": "u1"})
        assert resp.status == 200
        await resp.text()
    finally:
        await client.close()
    assert len(seen) == 1
    return seen[0]


async def test_the_store_route_threads_on_the_slug() -> None:
    event = await _capture("/v1/store/chat/stream", {"message": "build it", "slug": "acme"})
    assert event.source.chat_type == "store"
    assert event.source.thread_id == "acme"
    assert event.source.caller == "human"


async def test_the_cm_route_threads_on_the_campaign() -> None:
    event = await _capture("/v1/creator-campaign/chat/stream", {"message": "status?", "campaignId": "camp-1"})
    assert event.source.chat_type == "user"
    assert event.source.thread_id == "camp-1"


async def test_a_declared_agent_caller_survives_into_the_turn() -> None:
    event = await _capture(
        "/v1/store/chat/stream", {"message": "stats", "slug": "acme", "caller": "agent"}
    )
    assert event.source.caller == "agent"


async def test_the_route_table_has_both_chat_surfaces() -> None:
    paths = {r.resource.canonical for r in HttpAdapter(port=0).build_app().router.routes()}
    assert {
        "/v1/creator-campaign/chat",
        "/v1/creator-campaign/chat/stream",
        "/v1/creator-campaign/stop",
        "/v1/store/chat/stream",
        "/v1/store/probe",
        "/v1/store/scrape",
        "/v1/store/price",
        "/v1/creator-campaign/market-research",
        "/v1/creator-campaign/market-research/{brief_id}",
        "/v1/creator-campaign/brief",
    } <= paths
    assert "/healthz" in paths


# -- Campaign binding ------------------------------------------------------


async def test_a_store_slug_is_never_bound_as_a_campaign() -> None:
    """The runner binds an HTTP thread_id to the campaign — except for a store."""
    from ascent.platforms.base import BasePlatformAdapter
    from ascent.runner import AscentRunner
    from ascent.session_keys import SessionSource

    bound: list[tuple[str, str]] = []

    class RecordingStore(FakeStore):
        async def get_or_create(self, source):  # type: ignore[no-untyped-def]
            return _session(source.chat_type, source.thread_id)

        async def bind_campaign(self, session_key: str, campaign_id: str) -> bool:
            bound.append((session_key, campaign_id))
            return True

    class SilentAdapter(BasePlatformAdapter):
        async def connect(self) -> None: ...
        async def disconnect(self) -> None: ...
        async def send(self, source, text: str) -> None: ...
        async def typing(self, source, on: bool) -> None: ...

    store = RecordingStore()
    manager = AgentManager(_config(), store, llm=ScriptedLLM([AssistantMessage(content="ok")]))
    runner = AscentRunner(_config(), SilentAdapter(), store, manager, require_allowlist=False)

    def source(chat_type: str, thread_id: str) -> SessionSource:
        return SessionSource(
            platform="http", chat_type=chat_type, chat_id="u1", thread_id=thread_id, user_id="u1"
        )

    await runner.handle(MessageEvent(text="hi", source=source("store", "acme"), message_id=None))
    assert bound == []

    await runner.handle(MessageEvent(text="hi", source=source("user", "camp-1"), message_id=None))
    assert bound == [(_session("user", "camp-1").session_key, "camp-1")]


async def test_a_campaign_that_is_gone_ends_the_turn_with_a_sentence() -> None:
    """A screen left on a deleted campaign answered with the foreign key's own
    error. Running the turn unbound is no better — the agent would start a
    brief that is written nowhere — so the turn stops before the LLM."""
    from ascent.platforms.base import BasePlatformAdapter
    from ascent.runner import AscentRunner
    from ascent.session_keys import SessionSource

    sent: list[str] = []

    class SessionForThread(FakeStore):
        async def get_or_create(self, source):  # type: ignore[no-untyped-def]
            return _session(source.chat_type, source.thread_id)

    class CapturingAdapter(BasePlatformAdapter):
        async def connect(self) -> None: ...
        async def disconnect(self) -> None: ...
        async def send(self, source, text: str) -> None:
            sent.append(text)

        async def typing(self, source, on: bool) -> None: ...

    store = SessionForThread()
    store.campaigns = set()  # the campaign the screen is on was deleted
    llm = ScriptedLLM([AssistantMessage(content="never reached")])
    manager = AgentManager(_config(), store, llm=llm)
    runner = AscentRunner(_config(), CapturingAdapter(), store, manager, require_allowlist=False)

    await runner.handle(
        MessageEvent(
            text="hi",
            source=SessionSource(
                platform="http",
                chat_type="user",
                chat_id="u1",
                thread_id="9c1f4187-0140-4fb4-8f03-0a69298c0181",
                user_id="u1",
            ),
            message_id=None,
        )
    )

    assert llm.calls == []
    assert sent == ["이 캠페인을 찾을 수 없습니다. 캠페인 목록에서 다시 열어 주세요."]
