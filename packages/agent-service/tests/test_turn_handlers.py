"""Turn handlers: a profile whose turn is code, and the ways back to the loop.

The registry is the one place the core lets something other than the LLM answer
a turn, so these tests pin both directions — a handler that takes the turn, and
every case that must fall through to ``run_conversation`` instead. The
fall-through cases matter more than the happy path: each of them is a way a
chat could silently go dead if the branch were wrong.
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
sys.path.insert(0, os.path.dirname(__file__))

import pytest  # noqa: E402

from fakes import FakeStore, make_session, profile  # noqa: E402

from ascent.agent.ai_agent import AgentManager  # noqa: E402
from ascent.agent.turn_handlers import (  # noqa: E402
    TurnHandlerResult,
    get_turn_handler,
    register_turn_handler,
    result_of,
    turn_handler_names,
    unregister_turn_handler,
)
from ascent.config import Config  # noqa: E402
from ascent.profiles import Profile, ProfileRegistry, parse_profile  # noqa: E402


class RecordingLLM:
    """Fails the test if the loop runs: these turns must not reach a model."""

    provider_info = "test/recording"

    def __init__(self) -> None:
        self.calls = 0

    async def complete(self, messages, tools, *, options=None):  # type: ignore[no-untyped-def]
        self.calls += 1
        from ascent.agent.llm import AssistantMessage

        return AssistantMessage(content="loop answered")


def _profile(name: str, turn_handler: str = "") -> Profile:
    data = {
        "name": name,
        "chat_type": name,
        "tools": ["memory"],
        "env": "none",
    }
    if turn_handler:
        data["turn_handler"] = turn_handler
    return parse_profile(data, soul="# Test\n")


def _manager(prof: Profile, llm: RecordingLLM) -> AgentManager:
    return AgentManager(
        config=Config(slack_bot_token="", slack_app_token="", database_url=""),
        store=FakeStore(),
        llm=llm,
        profiles=ProfileRegistry([prof]),
    )


@pytest.fixture(autouse=True)
def _clean_registry():
    """Handlers are process-global; leave the registry as we found it."""
    before = set(turn_handler_names())
    yield
    for name in set(turn_handler_names()) - before:
        unregister_turn_handler(name)


# --- registry -------------------------------------------------------------


def test_register_and_lookup_round_trips():
    async def handler(ctx, message, *, profile, session):  # type: ignore[no-untyped-def]
        return TurnHandlerResult(handled=True, reply="hi")

    register_turn_handler("demo_intake", handler)
    assert get_turn_handler("demo_intake") is handler
    assert "demo_intake" in turn_handler_names()

    assert unregister_turn_handler("demo_intake") is True
    assert get_turn_handler("demo_intake") is None


def test_lookup_of_an_unknown_name_is_none_not_an_error():
    assert get_turn_handler("nobody_registered_this") is None
    assert get_turn_handler("") is None


def test_register_refuses_a_nameless_or_uncallable_handler():
    async def handler(ctx, message, *, profile, session):  # type: ignore[no-untyped-def]
        return None

    with pytest.raises(ValueError):
        register_turn_handler("  ", handler)
    with pytest.raises(TypeError):
        register_turn_handler("not_callable", "nope")  # type: ignore[arg-type]


def test_result_of_reads_any_object_with_handled_and_reply():
    """A plugin returns its own richer result type; the core reads two fields."""

    class IntakeResult:
        handled = True
        reply = "다음 질문"
        revision = 7  # the core neither needs nor touches this

    out = result_of(IntakeResult())
    assert (out.handled, out.reply) == (True, "다음 질문")

    assert result_of(None).handled is False


def test_result_of_accepts_a_plain_dict():
    """Plugins return JSON-ish dicts everywhere else; a handler may too."""
    out = result_of({"handled": True, "reply": "다음 질문", "revision": 7})
    assert (out.handled, out.reply) == (True, "다음 질문")

    assert result_of({"handled": False}).handled is False
    assert result_of({}).handled is False


def test_result_of_treats_a_silent_claim_as_unhandled():
    """Claiming the turn without a reply would send an empty message."""

    class Silent:
        handled = True
        reply = "   "

    assert result_of(Silent()).handled is False


# --- run_turn branching ---------------------------------------------------


@pytest.mark.asyncio
async def test_handler_takes_the_turn_and_the_llm_is_never_called():
    async def handler(ctx, message, *, profile, session):  # type: ignore[no-untyped-def]
        return TurnHandlerResult(handled=True, reply=f"asked about {message}")

    register_turn_handler("demo_intake", handler)
    llm = RecordingLLM()
    prof = _profile("demo", turn_handler="demo_intake")

    result = await _manager(prof, llm).run_turn(
        session=make_session(campaign_id=None), user_message="UGC", history=[]
    )

    assert result.reply == "asked about UGC"
    assert result.exit_reason == "turn_handler:demo_intake"
    assert llm.calls == 0


@pytest.mark.asyncio
async def test_a_dict_returning_handler_takes_the_turn_too():
    async def handler(ctx, message, *, profile, session):  # type: ignore[no-untyped-def]
        return {"handled": True, "reply": "카드에 정리했어요"}

    register_turn_handler("demo_intake", handler)
    llm = RecordingLLM()
    prof = _profile("demo", turn_handler="demo_intake")

    result = await _manager(prof, llm).run_turn(
        session=make_session(), user_message="예산 300", history=[]
    )

    assert result.reply == "카드에 정리했어요"
    assert llm.calls == 0


@pytest.mark.asyncio
async def test_a_profile_without_a_handler_runs_the_loop():
    llm = RecordingLLM()
    prof = _profile("demo")

    result = await _manager(prof, llm).run_turn(
        session=make_session(), user_message="hello", history=[]
    )

    assert result.reply == "loop answered"
    assert llm.calls == 1


@pytest.mark.asyncio
async def test_an_unregistered_handler_name_falls_back_to_the_loop(caplog):
    """A plugin that failed to load must not take the chat down with it."""
    llm = RecordingLLM()
    prof = _profile("demo", turn_handler="never_registered")

    with caplog.at_level("WARNING"):
        result = await _manager(prof, llm).run_turn(
            session=make_session(), user_message="hello", history=[]
        )

    assert result.reply == "loop answered"
    assert llm.calls == 1
    assert "never_registered" in caplog.text


@pytest.mark.asyncio
async def test_a_declining_handler_falls_through_to_the_loop():
    """How "the brief is final, now go source" reaches the sourcing agent."""
    seen: list[str] = []

    async def handler(ctx, message, *, profile, session):  # type: ignore[no-untyped-def]
        seen.append(message)
        return TurnHandlerResult(handled=False)

    register_turn_handler("demo_intake", handler)
    llm = RecordingLLM()
    prof = _profile("demo", turn_handler="demo_intake")

    result = await _manager(prof, llm).run_turn(
        session=make_session(), user_message="find creators", history=[]
    )

    assert seen == ["find creators"]
    assert result.reply == "loop answered"
    assert llm.calls == 1


@pytest.mark.asyncio
async def test_handler_receives_the_tool_context_and_turn_facts():
    captured: dict = {}

    async def handler(ctx, message, *, profile, session):  # type: ignore[no-untyped-def]
        captured["campaign_id"] = ctx.campaign_id
        captured["session_key"] = ctx.session_key
        captured["profile"] = profile.name
        captured["session_user"] = session.user_id
        captured["has_llm"] = ctx.llm is not None
        return TurnHandlerResult(handled=True, reply="ok")

    register_turn_handler("demo_intake", handler)
    prof = _profile("demo", turn_handler="demo_intake")

    await _manager(prof, RecordingLLM()).run_turn(
        session=make_session(campaign_id="camp-1"), user_message="hi", history=[]
    )

    assert captured == {
        "campaign_id": "camp-1",
        "session_key": "ascent:cm:slack:dm:U1",
        "profile": "demo",
        "session_user": "U1",
        "has_llm": True,
    }


@pytest.mark.asyncio
async def test_a_raising_handler_surfaces_rather_than_retrying_on_the_llm():
    """The handler owns this turn's state; the loop does not know about it."""

    async def handler(ctx, message, *, profile, session):  # type: ignore[no-untyped-def]
        raise RuntimeError("store unreachable")

    register_turn_handler("demo_intake", handler)
    llm = RecordingLLM()
    prof = _profile("demo", turn_handler="demo_intake")

    with pytest.raises(RuntimeError, match="store unreachable"):
        await _manager(prof, llm).run_turn(
            session=make_session(), user_message="hi", history=[]
        )
    assert llm.calls == 0


# --- the shipped profiles stay on the loop --------------------------------


@pytest.mark.parametrize(
    "name", ["kay", "store", "logistics", "inbox", "marketing", "research", "ads"]
)
def test_other_profiles_name_no_turn_handler(name):
    """Phase 1 adds the mechanism; only creator-campaign may opt in later."""
    assert profile(name).turn_handler == ""
