"""How a stored session becomes one profile's turn.

`test_surface_guard.py` pins what the CM and the store chats get, from outside.
This file is about the mechanism underneath: which profile a `chat_type` picks,
what the prompt is assembled from, and when the cached agent has to be thrown
away. A profile invented in the test keeps those answers from being a restatement
of the ones the shipped profiles happen to give.
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
sys.path.insert(0, os.path.dirname(__file__))

from fakes import FakeStore, profile  # noqa: E402

from ascent.agent.ai_agent import AgentManager  # noqa: E402
from ascent.agent.llm import AssistantMessage, ScriptedLLM  # noqa: E402
from ascent.agent.profile_env import build_env  # noqa: E402
from ascent.agent.system_prompt import build_system_prompt  # noqa: E402
from ascent.config import Config  # noqa: E402
from ascent.profiles import ProfileRegistry, parse_profile  # noqa: E402
from ascent.session_store import SessionRecord  # noqa: E402

_SKILLS_DIR = os.path.join(os.path.dirname(__file__), "..", "skills")

SOUL = "# Demo\n\nYou run the demo. Keep it short.\n- Use `memory` to remember.\n- Use `todo` to plan.\n"


def _config() -> Config:
    return Config(database_url="postgres://unused", skills_dir=_SKILLS_DIR)


def _profile(soul: str = SOUL, **overrides):
    data = {"name": "demo", "chat_type": "demo", "tools": ["memory", "todo"], **overrides}
    return parse_profile(data, soul=soul)


def _session(chat_type: str, thread_id: str | None = None, campaign_id: str | None = None):
    return SessionRecord(
        session_key=f"ascent:cm:http:{chat_type}:u1" + (f":{thread_id}" if thread_id else ""),
        session_id="sess-1",
        campaign_id=campaign_id,
        chat_type=chat_type,
        chat_id="u1",
        thread_id=thread_id,
        user_id="u1",
    )


async def _turn(session: SessionRecord, registry: ProfileRegistry | None = None, **kw):
    llm = ScriptedLLM([AssistantMessage(content="done")])
    manager = AgentManager(_config(), FakeStore(), llm=llm, profiles=registry)
    await manager.run_turn(session=session, user_message="hi", history=[], **kw)
    return llm, manager


# -- chat_type -> profile ---------------------------------------------------


async def test_the_chat_type_on_the_session_picks_the_profile() -> None:
    demo = _profile()
    registry = ProfileRegistry([demo])
    _, manager = await _turn(_session("demo"), registry)
    assert manager.profile_for(_session("demo")) is demo


async def test_a_chat_type_no_profile_claims_falls_back_to_the_default() -> None:
    """Slack arrives as `dm` / `channel`. Those are the CM reached another way."""
    _, manager = await _turn(_session("dm"))
    assert manager.profile_for(_session("dm")).name == "creator-campaign"
    assert manager.profile_for(_session("channel")).name == "creator-campaign"


async def test_only_the_profiles_tools_are_offered() -> None:
    llm, _ = await _turn(_session("demo"), ProfileRegistry([_profile()]))
    assert [t["function"]["name"] for t in llm.tool_sets[0]] == ["memory", "todo"]


async def test_a_profile_may_raise_its_own_iteration_budget() -> None:
    session = _session("demo")
    _, manager = await _turn(session, ProfileRegistry([_profile(max_iterations=31)]))
    assert manager._cache[session.session_key].max_iterations == 31  # noqa: SLF001


# -- The cached agent -------------------------------------------------------


async def test_the_same_chat_reuses_its_agent() -> None:
    llm = ScriptedLLM([AssistantMessage(content="a"), AssistantMessage(content="b")])
    manager = AgentManager(_config(), FakeStore(), llm=llm, profiles=ProfileRegistry([_profile()]))
    session = _session("demo")
    await manager.run_turn(session=session, user_message="one", history=[])
    first = manager._cache[session.session_key]  # noqa: SLF001
    await manager.run_turn(session=session, user_message="two", history=[])
    assert manager._cache[session.session_key] is first  # noqa: SLF001


async def test_binding_a_campaign_gets_a_fresh_agent() -> None:
    """The prompt carried the old binding; the cached agent must not outlive it."""
    llm = ScriptedLLM([AssistantMessage(content="a"), AssistantMessage(content="b")])
    manager = AgentManager(_config(), FakeStore(), llm=llm)
    unbound = _session("user")
    await manager.run_turn(session=unbound, user_message="one", history=[])
    first = manager._cache[unbound.session_key]  # noqa: SLF001

    bound = _session("user", campaign_id="camp-1")
    bound = SessionRecord(
        session_key=unbound.session_key,
        session_id=bound.session_id,
        campaign_id="camp-1",
        chat_type="user",
        chat_id="u1",
        thread_id=None,
        user_id="u1",
    )
    await manager.run_turn(session=bound, user_message="two", history=[])
    assert manager._cache[unbound.session_key] is not first  # noqa: SLF001


async def test_invalidate_drops_the_cached_agent() -> None:
    session = _session("demo")
    _, manager = await _turn(session, ProfileRegistry([_profile()]))
    assert session.session_key in manager._cache  # noqa: SLF001
    manager.invalidate(session.session_key)
    assert session.session_key not in manager._cache  # noqa: SLF001


# -- The prompt -------------------------------------------------------------


def test_the_soul_is_the_prompt() -> None:
    prompt = build_system_prompt(_profile(), skills_dir=_SKILLS_DIR)
    assert "# Identity & Playbook" in prompt
    assert "You run the demo." in prompt


def test_a_profile_with_skills_off_is_not_shown_the_library() -> None:
    off = build_system_prompt(_profile(skills="none"), skills_dir=_SKILLS_DIR)
    on = build_system_prompt(_profile(skills="all"), skills_dir=_SKILLS_DIR)
    assert "# Available skills" not in off
    assert "# Available skills" in on


def test_a_disabled_tool_takes_its_guidance_line_with_it() -> None:
    """A prompt that still recommends a tool the turn cannot call invites a loop."""
    prompt = build_system_prompt(_profile(), skills_dir=_SKILLS_DIR, disabled_tools=["todo"])
    assert "`todo`" not in prompt
    assert "`memory`" in prompt


def test_an_agent_caller_is_told_to_drop_the_pleasantries() -> None:
    assert "# Caller" in build_system_prompt(_profile(), caller="agent")
    assert "# Caller" not in build_system_prompt(_profile(), caller="human")


# -- The environment block --------------------------------------------------


async def test_no_env_builder_means_no_environment_block() -> None:
    assert await build_env(_profile(env="none"), _session("demo"), FakeStore()) == ""
    assert "# Environment" not in build_system_prompt(_profile(env="none"))


async def test_the_campaign_env_says_what_is_bound() -> None:
    p = _profile(env="campaign_macro")
    bound = await build_env(p, _session("user", campaign_id="camp-1"), FakeStore())
    assert "Bound campaign id: camp-1" in bound
    assert "No campaign is bound" in await build_env(p, _session("user"), FakeStore())


async def test_the_store_env_is_the_slug_this_chat_is_about() -> None:
    p = _profile(env="store_slug")
    assert "`acme`" in await build_env(p, _session("store", "acme"), FakeStore())
    assert "No store yet" in await build_env(p, _session("store"), FakeStore())


async def test_the_store_env_names_the_signed_in_brand() -> None:
    from ascent.agent.session_env import reset_turn_brand, set_turn_brand

    p = _profile(env="store_slug")
    token = set_turn_brand("brand-1")
    try:
        text = await build_env(p, _session("store", "acme"), FakeStore())
    finally:
        reset_turn_brand(token)
    assert "`brand-1`" in text
    assert "brandId" in text


async def test_an_unknown_env_name_is_survivable() -> None:
    """A profile with a bad `env` starts with less context, not a failed turn."""
    p = parse_profile({"name": "x", "chat_type": "x", "tools": ["memory"]}, soul=SOUL)
    object.__setattr__(p, "env", "not_a_builder")
    assert await build_env(p, _session("x"), FakeStore()) == ""


# -- Plugins ---------------------------------------------------------------


async def test_a_profile_with_plugins_off_is_offered_none_of_their_tools() -> None:
    """Asserted through the manager, so it covers the allowlist the turn uses."""
    manager = AgentManager(
        _config(),
        FakeStore(),
        llm=ScriptedLLM([AssistantMessage(content="ok")]),
        profiles=ProfileRegistry([_profile(plugins="none")]),
    )
    assert manager._enabled_tools(_profile(plugins="none")) == ["memory", "todo"]  # noqa: SLF001
    assert profile("store").plugins is False
    assert profile("research").plugins is False
