"""Agent-loop tests: tool loop, clarify-ends-turn, interrupt, step limit, cache.

Runs with pytest (asyncio_mode=auto) or standalone: ``python tests/test_agent_loop.py``.
Uses ScriptedLLM + in-memory fakes — no Postgres, no network, no real provider.
"""

from __future__ import annotations

import asyncio
import inspect
import json
import os
import sys
from dataclasses import replace
from pathlib import Path

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
sys.path.insert(0, os.path.dirname(__file__))

from fakes import FakeStore, make_session, toolset  # noqa: E402

from ascent.agent.ai_agent import AgentManager  # noqa: E402
from ascent.agent.conversation import (  # noqa: E402
    BRIEF_INCOMPLETE_REPLY,
    DRAFT_NUDGE,
    INTERRUPTED_REPLY,
    STEP_LIMIT_REPLY,
    Interruptible,
    brief_incomplete_reply,
    draft_write_succeeded,
    run_conversation,
)
from ascent.agent.llm import AssistantMessage, ScriptedLLM, ToolCall  # noqa: E402
from ascent.config import Config  # noqa: E402
from ascent.tools import ToolContext, registry  # noqa: E402


def _ctx(store: FakeStore, campaign_id: str | None) -> ToolContext:
    return ToolContext(
        session_key="ascent:cm:slack:dm:U1",
        session_id="sess-1",
        campaign_id=campaign_id,
        store=store,
        skills_dir="/nonexistent-skills",
    )


def _tools() -> list[dict]:
    return registry.get_definitions(toolset("creator-campaign"))


async def test_tool_loop_calls_memory_then_final() -> None:
    store = FakeStore()
    ctx = _ctx(store, campaign_id="camp-1")
    script = [
        AssistantMessage(tool_calls=[ToolCall(id="t1", name="memory", arguments={"action": "list"})]),
        AssistantMessage(content="Nothing saved yet — ask me anything."),
    ]
    result = await run_conversation(
        llm=ScriptedLLM(script),
        tools=_tools(),
        registry=registry,
        system_prompt="sys",
        user_message="what do you remember?",
        conversation_history=[],
        ctx=ctx,
        max_iterations=8,
    )
    assert result["exit_reason"] == "final_text"
    assert "Nothing saved" in result["reply"]


async def test_bind_campaign_mutates_ctx() -> None:
    store = FakeStore()
    store.add_session(make_session(campaign_id=None))
    ctx = _ctx(store, campaign_id=None)
    script = [
        AssistantMessage(tool_calls=[ToolCall(id="b", name="bind_campaign", arguments={"campaign_id": "camp-1"})]),
        AssistantMessage(content="Bound to camp-1."),
    ]
    result = await run_conversation(
        llm=ScriptedLLM(script),
        tools=_tools(),
        registry=registry,
        system_prompt="sys",
        user_message="use campaign camp-1",
        conversation_history=[],
        ctx=ctx,
        max_iterations=8,
    )
    # bind_campaign mutated ctx so later tools this turn see the new binding.
    assert ctx.campaign_id == "camp-1"
    assert result["exit_reason"] == "final_text"


async def test_clarify_ends_turn() -> None:
    store = FakeStore()
    ctx = _ctx(store, campaign_id=None)
    script = [
        AssistantMessage(
            tool_calls=[
                ToolCall(id="c", name="clarify", arguments={"question": "Which campaign?", "choices": ["AXIS-Y", "Other"]})
            ]
        ),
    ]
    result = await run_conversation(
        llm=ScriptedLLM(script),
        tools=_tools(),
        registry=registry,
        system_prompt="sys",
        user_message="do the thing",
        conversation_history=[],
        ctx=ctx,
        max_iterations=8,
    )
    assert result["exit_reason"] == "clarify"
    assert "Which campaign?" in result["reply"]
    assert "1. AXIS-Y" in result["reply"]


async def test_clarify_choices_also_go_out_as_a_structured_event() -> None:
    """A UI surface draws the options as buttons, so it needs them unflattened.

    The numbered reply text stays for plain-text chats; the event is what lets
    the web panel offer a tap instead of making the user retype an option.
    """
    store = FakeStore()
    ctx = _ctx(store, campaign_id=None)
    events: list[dict] = []
    ctx.on_event = events.append
    script = [
        AssistantMessage(
            tool_calls=[
                ToolCall(id="c", name="clarify", arguments={"question": "게시는?", "choices": ["본인 계정", "파일 전달"]})
            ]
        ),
    ]
    await run_conversation(
        llm=ScriptedLLM(script),
        tools=_tools(),
        registry=registry,
        system_prompt="sys",
        user_message="시작",
        conversation_history=[],
        ctx=ctx,
        max_iterations=8,
    )
    asked = [e for e in events if e.get("type") == "clarify"]
    assert asked == [{"type": "clarify", "question": "게시는?", "choices": ["본인 계정", "파일 전달"], "depth": 0}]


async def test_open_ended_clarify_emits_no_choices_event() -> None:
    store = FakeStore()
    ctx = _ctx(store, campaign_id=None)
    events: list[dict] = []
    ctx.on_event = events.append
    script = [
        AssistantMessage(tool_calls=[ToolCall(id="c", name="clarify", arguments={"question": "예산은 얼마인가요?"})]),
    ]
    await run_conversation(
        llm=ScriptedLLM(script),
        tools=_tools(),
        registry=registry,
        system_prompt="sys",
        user_message="시작",
        conversation_history=[],
        ctx=ctx,
        max_iterations=8,
    )
    assert not [e for e in events if e.get("type") == "clarify"]


async def test_interrupt_breaks_before_next_iteration() -> None:
    store = FakeStore()
    ctx = _ctx(store, campaign_id="camp-1")
    interrupt = Interruptible()

    # First iteration returns a tool call; the on_tool hook fires the interrupt,
    # so the loop breaks at the top of the second iteration.
    script = [
        AssistantMessage(tool_calls=[ToolCall(id="m", name="memory", arguments={"action": "list"})]),
        AssistantMessage(content="should not be reached"),
    ]

    def on_tool(name: str, args: dict) -> None:
        interrupt.interrupt()

    result = await run_conversation(
        llm=ScriptedLLM(script),
        tools=_tools(),
        registry=registry,
        system_prompt="sys",
        user_message="status",
        conversation_history=[],
        ctx=ctx,
        max_iterations=8,
        interrupt=interrupt,
        on_tool=on_tool,
    )
    assert result["exit_reason"] == "interrupted"
    assert result["reply"] == INTERRUPTED_REPLY


class _StaticTools:
    """Registry stand-in that returns one fixed tool result."""

    def __init__(self, result: str) -> None:
        self.result = result
        self.calls = 0

    async def dispatch(self, name: str, args: dict | None, ctx: ToolContext) -> str:
        self.calls += 1
        return self.result


def _always_create(_messages: list[dict]) -> AssistantMessage:
    return AssistantMessage(
        tool_calls=[ToolCall(id="c", name="campaign_brief_create", arguments={"fields": {"budget": "$1,000"}})]
    )


async def test_repeated_brief_incomplete_stops_before_the_step_limit() -> None:
    store = FakeStore()
    ctx = _ctx(store, campaign_id="camp-1")
    tools = _StaticTools(
        json.dumps(
            {
                "error": "brief_incomplete",
                "missing": ["topics"],
                "invalid_criteria": [{"field": "market", "error": "bad"}],
                "questions": [],
                "refused": ["disclosure"],
                "next_step": "Resend ONE campaign_brief_create call THIS turn",
            }
        )
    )
    llm = ScriptedLLM(_always_create)
    result = await run_conversation(
        llm=llm,
        tools=[],
        registry=tools,
        system_prompt="sys",
        user_message="offers:gifted",
        conversation_history=[],
        ctx=ctx,
        max_iterations=50,
    )
    assert result["exit_reason"] == "brief_incomplete"
    assert result["reply"] == BRIEF_INCOMPLETE_REPLY
    assert tools.calls == 3
    assert len(llm.calls) == 3


async def test_brief_incomplete_asks_the_one_fact_only_the_user_knows() -> None:
    assert (
        brief_incomplete_reply(
            {
                "questions": [{"field": "budget", "question": "What's the budget for this campaign?"}],
                "missing": ["budget", "topics"],
            }
        )
        == "What's the budget for this campaign?"
    )
    assert brief_incomplete_reply({"questions": [], "missing": ["topics"]}) == BRIEF_INCOMPLETE_REPLY


async def test_two_brief_refusals_still_let_the_model_finish() -> None:
    store = FakeStore()
    ctx = _ctx(store, campaign_id="camp-1")
    tools = _StaticTools(json.dumps({"error": "brief_incomplete", "missing": ["topics"], "questions": []}))
    script = [
        AssistantMessage(
            tool_calls=[ToolCall(id="c1", name="campaign_brief_create", arguments={})]
        ),
        AssistantMessage(
            tool_calls=[ToolCall(id="c2", name="campaign_brief_create", arguments={})]
        ),
        AssistantMessage(content="The brief is on the card now."),
    ]
    result = await run_conversation(
        llm=ScriptedLLM(script),
        tools=[],
        registry=tools,
        system_prompt="sys",
        user_message="offers:gifted",
        conversation_history=[],
        ctx=ctx,
        max_iterations=50,
    )
    assert result["exit_reason"] == "final_text"
    assert result["reply"] == "The brief is on the card now."
    assert tools.calls == 2


async def test_step_limit_exhausted() -> None:
    store = FakeStore()
    ctx = _ctx(store, campaign_id="camp-1")

    # Always ask for a tool → never terminates on its own.
    def always_tool(_messages: list[dict]) -> AssistantMessage:
        return AssistantMessage(tool_calls=[ToolCall(id="x", name="memory", arguments={"action": "list"})])

    result = await run_conversation(
        llm=ScriptedLLM(always_tool),
        tools=_tools(),
        registry=registry,
        system_prompt="sys",
        user_message="loop forever",
        conversation_history=[],
        ctx=ctx,
        max_iterations=3,
    )
    assert result["exit_reason"] == "step_limit"
    assert result["reply"] == STEP_LIMIT_REPLY


async def test_memory_roundtrip_through_tools() -> None:
    store = FakeStore()
    ctx = _ctx(store, campaign_id="camp-1")
    set_res = await registry.dispatch("memory", {"action": "set", "key": "tone", "value": "playful"}, ctx)
    assert json.loads(set_res)["status"] == "saved"
    get_res = await registry.dispatch("memory", {"action": "get", "key": "tone"}, ctx)
    assert json.loads(get_res)["value"] == "playful"


async def test_bind_campaign_requires_id() -> None:
    store = FakeStore()
    store.add_session(make_session(campaign_id=None))
    ctx = _ctx(store, campaign_id=None)
    res = await registry.dispatch("bind_campaign", {"campaign_id": ""}, ctx)
    assert "error" in json.loads(res)
    assert ctx.campaign_id is None


async def test_bind_campaign_writes_store() -> None:
    store = FakeStore()
    store.add_session(make_session(campaign_id=None))
    ctx = _ctx(store, campaign_id=None)
    res = await registry.dispatch("bind_campaign", {"campaign_id": "camp-9"}, ctx)
    assert json.loads(res)["campaign_id"] == "camp-9"
    assert store.sessions[ctx.session_key].campaign_id == "camp-9"


async def test_manager_caches_agent_and_invalidates() -> None:
    store = FakeStore()
    # ``dm`` falls back to creator-campaign, whose turn handler would take the
    # turn before the loop — this test is about cache signatures, not intake.
    session = replace(make_session(campaign_id="camp-1"), chat_type="kay")
    store.add_session(session)
    config = Config(
        slack_bot_token="x", slack_app_token="x", database_url="x", skills_dir="/nonexistent", max_iterations=4
    )
    llm = ScriptedLLM(lambda _m: AssistantMessage(content="done"))
    manager = AgentManager(config=config, store=store, llm=llm)

    r1 = await manager.run_turn(session=session, user_message="hi", history=[])
    a1 = manager._cache[session.session_key]
    r2 = await manager.run_turn(session=session, user_message="again", history=[])
    a2 = manager._cache[session.session_key]
    assert a1 is a2, "same-signature turns should reuse the cached agent"
    assert r1.reply == "done" and r2.reply == "done"

    manager.invalidate(session.session_key)
    assert session.session_key not in manager._cache

    # A campaign-binding change produces a different signature → new agent.
    await manager.run_turn(session=session, user_message="x", history=[])
    a3 = manager._cache[session.session_key]
    rebound = replace(make_session(campaign_id="camp-2"), chat_type="kay")
    await manager.run_turn(session=rebound, user_message="y", history=[])
    a4 = manager._cache[rebound.session_key]
    assert a3 is not a4, "binding change should invalidate the cached agent"


_SKILLS_DIR = os.path.join(os.path.dirname(__file__), "..", "skills")


async def test_system_prompt_advertises_skills() -> None:
    from fakes import profile

    from ascent.agent.system_prompt import build_system_prompt

    prompt = build_system_prompt(profile("creator-campaign"), skills_dir=_SKILLS_DIR)
    assert "Kaya" in prompt
    assert "campaign manager" in prompt.lower()
    assert "# Available skills" in prompt
    # Non-primary skills are advertised for progressive disclosure...
    assert "`creator-ops-status`" in prompt
    assert "`creator-sourcing`" in prompt
    assert "`creator-campaign`" in prompt


async def test_skill_view_reads_skill_doc() -> None:
    store = FakeStore()
    ctx = ToolContext(
        session_key="k", session_id="s", campaign_id=None,
        store=store, skills_dir=_SKILLS_DIR,
    )
    listed = json.loads(await registry.dispatch("skills_list", {}, ctx))
    assert {"creator-campaign", "creator-sourcing"} <= {s["name"] for s in listed["skills"]}
    viewed = json.loads(await registry.dispatch("skill_view", {"name": "creator-campaign"}, ctx))
    assert len(viewed["content"]) > 0
    assert "files" in viewed
    # Smaller skill is not truncated.
    sourcing = json.loads(await registry.dispatch("skill_view", {"name": "creator-sourcing"}, ctx))
    assert len(sourcing["content"]) > 0 and sourcing["truncated"] is False
    # Path traversal is rejected.
    bad = json.loads(await registry.dispatch("skill_view", {"name": "../creator-campaign"}, ctx))
    assert "error" in bad


async def test_skill_view_reads_bundled_file() -> None:
    import tempfile

    store = FakeStore()
    with tempfile.TemporaryDirectory() as tmp:
        skill = Path(tmp) / "fixture-skill"
        skill.mkdir()
        (skill / "SKILL.md").write_text("# Fixture\n\nBody.\n", encoding="utf-8")
        (skill / "guidelines.md").write_text("# Guidelines\n\nBe brief.\n", encoding="utf-8")
        ctx = ToolContext(
            session_key="k", session_id="s", campaign_id=None,
            store=store, skills_dir=tmp,
        )
        # Read a bundled resource file (not SKILL.md).
        got = json.loads(
            await registry.dispatch("skill_view", {"name": "fixture-skill", "file": "guidelines.md"}, ctx)
        )
        assert got["file"] == "guidelines.md" and "Be brief" in got["content"]
        # Bundled-file path is sandboxed to the skill dir — traversal is rejected.
        esc = json.loads(
            await registry.dispatch(
                "skill_view", {"name": "fixture-skill", "file": "../other/SKILL.md"}, ctx
            )
        )
        assert "error" in esc
        # SKILL.md is not readable via the `file` arg (use the default view).
        blocked = json.loads(
            await registry.dispatch("skill_view", {"name": "fixture-skill", "file": "SKILL.md"}, ctx)
        )
        assert "error" in blocked


async def test_manager_interrupt_targets_running_agent() -> None:
    store = FakeStore()
    session = make_session(campaign_id="camp-1")
    config = Config(slack_bot_token="x", slack_app_token="x", database_url="x", skills_dir="/nonexistent")
    manager = AgentManager(config=config, store=store, llm=ScriptedLLM([]))
    assert manager.interrupt(session.session_key) is False  # nothing cached yet
    manager._get_or_create_agent(session.session_key, "camp-1")
    assert manager.interrupt(session.session_key) is True


async def test_attached_file_turn_asks_once_to_stage_the_draft() -> None:
    """Narrating 'it's in Emails to review' does not attach the file. Ask once."""
    store = FakeStore()
    ctx = _ctx(store, campaign_id="camp-1")
    note = (
        "write a draft for ugcmom.olga to include this creator brief\n\n"
        "[Attached files: RAUME_Creator_Brief2.pdf. They are placed on the draft "
        "you create or update in this turn. Do not say you cannot attach them.]"
    )
    script = [
        AssistantMessage(content="This draft is now in the Emails to review."),
        AssistantMessage(content="Staged after the reminder."),
    ]
    result = await run_conversation(
        llm=ScriptedLLM(script),
        tools=_tools(),
        registry=registry,
        system_prompt="sys",
        user_message=note,
        conversation_history=[],
        ctx=ctx,
        max_iterations=8,
    )
    assert result["exit_reason"] == "final_text"
    assert result["reply"] == "Staged after the reminder."
    nudges = [m for m in result["messages"] if m.get("content") == DRAFT_NUDGE]
    assert len(nudges) == 1
    assert "creator brief" in DRAFT_NUDGE
    assert "tracking" in DRAFT_NUDGE


def _attached(text: str) -> str:
    return (
        f"{text}\n\n"
        "[Attached files: RAUME_Creator_Brief2.pdf. They are placed on the draft "
        "you create or update in this turn. Do not say you cannot attach them.]"
    )


async def test_a_plain_request_does_not_ask_for_a_draft() -> None:
    store = FakeStore()
    ctx = _ctx(store, campaign_id="camp-1")
    result = await run_conversation(
        llm=ScriptedLLM([AssistantMessage(content="Here is the campaign overview.")]),
        tools=_tools(),
        registry=registry,
        system_prompt="sys",
        user_message="what's going on with ugcmom.olga",
        conversation_history=[],
        ctx=ctx,
        max_iterations=4,
    )
    assert result["reply"] == "Here is the campaign overview."
    assert not any(m.get("content") == DRAFT_NUDGE for m in result["messages"])


async def test_a_staged_draft_ends_the_attached_turn() -> None:
    """create_draft returning an id is enough. Do not ask again."""
    store = FakeStore()
    ctx = _ctx(store, campaign_id="camp-1")

    async def fake_execute(assistant, _ctx, _registry, on_tool=None):
        results = []
        for call in assistant.tool_calls:
            if on_tool is not None:
                on_tool(call.name, call.arguments)
            results.append({
                "role": "tool",
                "tool_call_id": call.id,
                "content": json.dumps({"ok": True, "action": "created", "draft": {"id": "d-olga"}}),
            })
        return results

    import ascent.agent.conversation as conversation

    original = conversation.execute_tool_calls
    conversation.execute_tool_calls = fake_execute
    try:
        result = await run_conversation(
            llm=ScriptedLLM([
                AssistantMessage(tool_calls=[ToolCall(id="c1", name="create_draft", arguments={
                    "creator": "ugcmom.olga",
                    "subject": "Your creator brief",
                    "body": "The creator brief is attached.",
                })]),
                AssistantMessage(content="The draft is in Emails to review. The brief is on it."),
            ]),
            tools=_tools(),
            registry=registry,
            system_prompt="sys",
            user_message=_attached("write a draft for ugcmom.olga to include this creator brief"),
            conversation_history=[],
            ctx=ctx,
            max_iterations=6,
        )
    finally:
        conversation.execute_tool_calls = original

    assert result["reply"] == "The draft is in Emails to review. The brief is on it."
    assert not any(m.get("content") == DRAFT_NUDGE for m in result["messages"])


async def test_a_failed_draft_tool_still_asks_once() -> None:
    store = FakeStore()
    ctx = _ctx(store, campaign_id="camp-1")

    async def fake_execute(assistant, _ctx, _registry, on_tool=None):
        return [{
            "role": "tool",
            "tool_call_id": assistant.tool_calls[0].id,
            "content": json.dumps({"ok": False, "error": "Not on this campaign."}),
        }]

    import ascent.agent.conversation as conversation

    original = conversation.execute_tool_calls
    conversation.execute_tool_calls = fake_execute
    try:
        result = await run_conversation(
            llm=ScriptedLLM([
                AssistantMessage(tool_calls=[ToolCall(id="c1", name="create_draft", arguments={
                    "creator": "missing",
                    "subject": "Hi",
                    "body": "The creator brief is attached.",
                })]),
                AssistantMessage(content="This draft is now in the Emails to review."),
                AssistantMessage(content="ugcmom.olga is not on this campaign."),
            ]),
            tools=_tools(),
            registry=registry,
            system_prompt="sys",
            user_message=_attached("write a draft for missing"),
            conversation_history=[],
            ctx=ctx,
            max_iterations=6,
        )
    finally:
        conversation.execute_tool_calls = original

    assert result["reply"] == "ugcmom.olga is not on this campaign."
    assert sum(1 for m in result["messages"] if m.get("content") == DRAFT_NUDGE) == 1


async def test_the_nudge_then_a_real_draft_does_not_ask_twice() -> None:
    store = FakeStore()
    ctx = _ctx(store, campaign_id="camp-1")
    calls = {"n": 0}

    async def fake_execute(assistant, _ctx, _registry, on_tool=None):
        calls["n"] += 1
        return [{
            "role": "tool",
            "tool_call_id": assistant.tool_calls[0].id,
            "content": json.dumps({"ok": True, "draft": {"id": "d-olga"}}),
        }]

    import ascent.agent.conversation as conversation

    original = conversation.execute_tool_calls
    conversation.execute_tool_calls = fake_execute
    try:
        result = await run_conversation(
            llm=ScriptedLLM([
                AssistantMessage(content="This draft is now in the Emails to review."),
                AssistantMessage(tool_calls=[ToolCall(id="c1", name="create_draft", arguments={
                    "creator": "ugcmom.olga",
                    "subject": "Your creator brief",
                    "body": "The creator brief is attached.",
                })]),
                AssistantMessage(content="Staged. The brief is attached."),
            ]),
            tools=_tools(),
            registry=registry,
            system_prompt="sys",
            user_message=_attached("write a draft for ugcmom.olga"),
            conversation_history=[],
            ctx=ctx,
            max_iterations=6,
        )
    finally:
        conversation.execute_tool_calls = original

    assert calls["n"] == 1
    assert result["reply"] == "Staged. The brief is attached."
    assert sum(1 for m in result["messages"] if m.get("content") == DRAFT_NUDGE) == 1


async def test_draft_write_succeeded_requires_an_id() -> None:
    assert draft_write_succeeded("create_draft", json.dumps({"ok": True, "draft": {"id": "d1"}}))
    assert draft_write_succeeded("create_drafts", json.dumps({"ok": True, "staged": [{"draftId": "d2"}]}))
    assert not draft_write_succeeded("create_draft", json.dumps({"ok": False}))
    assert not draft_write_succeeded("memory", json.dumps({"ok": True, "draft": {"id": "d1"}}))
    assert not draft_write_succeeded("create_draft", "not json")


_TESTS = [v for k, v in sorted(globals().items()) if k.startswith("test_") and inspect.iscoroutinefunction(v)]


async def _main() -> None:
    for test in _TESTS:
        await test()
        print(f"PASS {test.__name__}")
    print(f"\n{len(_TESTS)} passed")


if __name__ == "__main__":
    asyncio.run(_main())


async def test_campaign_chat_does_not_offer_the_deleted_planning_pipeline() -> None:
    """Planner / matchmaker / review tools were core custom logic; they are gone."""
    offered = {d["function"]["name"] for d in _tools()}
    assert not registry.has("planner_optimize_portfolio")
    assert "planner_optimize_portfolio" not in offered
    assert not any(
        name.startswith(("planner_", "matchmaker_", "review_", "campaign_workflow"))
        for name in offered
    )


async def test_campaign_toolset_keeps_its_existing_capabilities() -> None:
    """Removing one tool must not disturb the rest of the chat surface."""
    offered = {d["function"]["name"] for d in _tools()}
    assert {
        "clarify", "memory", "session_search", "todo",
        "skills_list", "skill_view", "bind_campaign",
    } <= offered
    assert not any(name.startswith("delegate_") for name in offered)
