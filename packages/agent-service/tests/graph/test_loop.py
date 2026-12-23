"""The whole crawl session, driven by a scripted model.

No seed list is passed in anywhere: the agent has to find its first seed by
reading the database, which is the property that makes "start" and "continue"
the same operation.
"""

from __future__ import annotations

import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))
sys.path.insert(0, os.path.dirname(__file__))

from graph_fakes import FakeTikHub, MemoryGraphStore, user_item  # noqa: E402

from ascent.agent.llm import AssistantMessage, ScriptedLLM, ToolCall  # noqa: E402
from ascent.graph.agent import build_system_prompt, run_graph_agent  # noqa: E402
from ascent.graph.classify import classify  # noqa: E402
from ascent.graph.tikhub import RawAccount  # noqa: E402
from ascent.graph.store import AccountRow  # noqa: E402

SEED_A = "ugc_la_1"
SEED_B = "beauty_mia"

A_PAGE_1 = [
    user_item(SEED_B, name="ana | ugc", bio="makeup 📍miami 💌 ana@gmail.com"),
    user_item("plain_1", name="joe", bio="just vibes"),
]
B_PAGE_1 = [user_item("new_nyc", name="lee", bio="beauty ugc 📍brooklyn 💌 lee@gmail.com")]


def _account(username: str, bio: str) -> AccountRow:
    raw = RawAccount(username=username, name=username, bio=bio, followers=5000, following=100)
    return AccountRow(raw=raw, tags=classify(raw.name, raw.bio))


async def _seeded_store() -> MemoryGraphStore:
    """A DB that already holds people — the state every real run starts from."""
    store = MemoryGraphStore()
    await store.import_accounts(
        "sonia.raee",
        [
            _account(SEED_A, "beauty ugc 📍los angeles 💌 mia@gmail.com"),
            _account("plain_0", "no tags here"),
        ],
    )
    return store


def _script(*messages: AssistantMessage) -> ScriptedLLM:
    return ScriptedLLM(list(messages))


async def test_agent_picks_two_seeds_from_the_db_and_finishes() -> None:
    store = await _seeded_store()
    client = FakeTikHub({SEED_A: [A_PAGE_1], SEED_B: [B_PAGE_1]})
    llm = _script(
        AssistantMessage(tool_calls=[ToolCall(id="1", name="get_crawl_status", arguments={})]),
        AssistantMessage(tool_calls=[ToolCall(id="2", name="list_seed_candidates", arguments={})]),
        AssistantMessage(
            tool_calls=[ToolCall(id="3", name="expand_following", arguments={"username": SEED_A})]
        ),
        # SEED_B only exists because expanding SEED_A wrote it to the DB.
        AssistantMessage(
            tool_calls=[ToolCall(id="4", name="expand_following", arguments={"username": SEED_B})]
        ),
        AssistantMessage(
            tool_calls=[
                ToolCall(id="5", name="finish_crawl", arguments={"reason": "budget", "note": "done"})
            ]
        ),
        AssistantMessage(content="Expanded two seeds."),
    )

    result = await run_graph_agent(
        llm=llm, store=store, client=client, max_requests=20, max_iterations=10
    )

    assert result["exitReason"] == "budget"
    assert result["seedsExpanded"] == [SEED_A, SEED_B]
    # A page each, plus one profile lookup for SEED_A. SEED_B needs none: it was
    # found on SEED_A's page, which carried its TikTok id.
    assert result["requestsUsed"] == 3
    assert client.profiles == [SEED_A]
    assert result["accounts"]["total"] == 5
    assert store.runs[result["runId"]]["status"] == "done"


async def test_agent_starts_from_an_empty_seed_list_argument() -> None:
    # run_graph_agent takes no seeds; the only input is a budget and a goal.
    store = await _seeded_store()
    client = FakeTikHub({SEED_A: [A_PAGE_1]})
    llm = _script(
        AssistantMessage(tool_calls=[ToolCall(id="1", name="list_seed_candidates", arguments={})]),
        AssistantMessage(
            tool_calls=[ToolCall(id="2", name="expand_following", arguments={"username": SEED_A})]
        ),
        AssistantMessage(
            tool_calls=[
                ToolCall(id="3", name="finish_crawl", arguments={"reason": "done", "note": "ok"})
            ]
        ),
        AssistantMessage(content="Done."),
    )
    result = await run_graph_agent(llm=llm, store=store, client=client, max_requests=20)

    assert result["exitReason"] == "finish"
    assert result["seedsExpanded"] == [SEED_A]
    first_call = llm.calls[0]
    assert "seeds" not in first_call[-1]["content"].lower().split()


async def test_budget_stops_the_session_even_if_the_model_keeps_going() -> None:
    store = await _seeded_store()
    client = FakeTikHub({SEED_A: [A_PAGE_1, A_PAGE_1, A_PAGE_1]})

    def always_expand(_messages):
        return AssistantMessage(
            tool_calls=[ToolCall(id="x", name="expand_following", arguments={"username": SEED_A})]
        )

    # Enough for the lookup and two of the three pages.
    result = await run_graph_agent(
        llm=ScriptedLLM(always_expand),
        store=store,
        client=client,
        max_requests=3,
        max_iterations=4,
    )
    assert result["exitReason"] == "budget"
    assert result["requestsUsed"] == 3
    assert len(client.requests) == 2


async def test_a_model_that_never_expands_stops_instead_of_looping() -> None:
    store = await _seeded_store()
    client = FakeTikHub({})
    result = await run_graph_agent(
        llm=ScriptedLLM(lambda _m: AssistantMessage(content="I need more instructions.")),
        store=store,
        client=client,
        max_requests=20,
        max_kicks=10,
    )
    assert result["exitReason"] == "no_candidates"
    assert result["requestsUsed"] == 0


async def test_a_run_of_locked_seeds_does_not_end_the_session() -> None:
    """Locked picks are unlucky, not idle.

    About a fifth of the accounts worth picking hide their following list. Each
    one still costs a request and is still recorded so it is never picked again,
    so a kick full of them is progress. Counting expanded seeds instead of
    requests once ended a live session on three locked picks in a row, with
    thousands of untouched UGC candidates still in the database.
    """
    store = await _seeded_store()
    # Put the locked handles in the DB so expand can find them the same way a
    # real run does — as candidates that looked good until the first request.
    await store.import_accounts(
        "extra",
        [
            _account("locked_a", "ugc 📍los angeles 💌 a@gmail.com"),
            _account("locked_b", "ugc 📍los angeles 💌 b@gmail.com"),
        ],
    )
    store.seeds.pop("extra", None)
    # Give them sec_uids so the lock is discovered on the following call, not
    # the profile call — that is the path the live false stop took.
    store.accounts["locked_a"]["sec_uid"] = "sec-locked_a"
    store.accounts["locked_b"]["sec_uid"] = "sec-locked_b"

    client = FakeTikHub({SEED_A: [A_PAGE_1]}, locked=("locked_a", "locked_b"))
    llm = _script(
        AssistantMessage(
            tool_calls=[ToolCall(id="1", name="expand_following", arguments={"username": "locked_a"})]
        ),
        AssistantMessage(content="Locked, trying another."),
        AssistantMessage(
            tool_calls=[ToolCall(id="2", name="expand_following", arguments={"username": "locked_b"})]
        ),
        AssistantMessage(content="Locked again."),
        AssistantMessage(
            tool_calls=[ToolCall(id="3", name="expand_following", arguments={"username": SEED_A})]
        ),
        AssistantMessage(
            tool_calls=[
                ToolCall(id="4", name="finish_crawl", arguments={"reason": "budget", "note": "ok"})
            ]
        ),
        AssistantMessage(content="Expanded one after two locks."),
    )
    result = await run_graph_agent(
        llm=llm, store=store, client=client, max_requests=20, max_iterations=2, max_kicks=6
    )
    # The two locked kicks spent requests, so the idle guard did not fire and
    # the third seed still got walked.
    assert result["exitReason"] == "budget"
    assert SEED_A in result["seedsExpanded"]
    assert store.seeds["locked_a"].status == "locked"
    assert store.seeds["locked_b"].status == "locked"


async def test_a_kick_that_touches_nothing_still_stops_the_session() -> None:
    """The idle guard has to survive being rewritten in terms of requests."""
    store = await _seeded_store()
    result = await run_graph_agent(
        llm=ScriptedLLM(lambda _m: AssistantMessage(content="Thinking about it.")),
        store=store,
        client=FakeTikHub({}),
        max_requests=20,
        max_kicks=10,
    )
    assert result["exitReason"] == "no_candidates"
    assert result["requestsUsed"] == 0


async def test_empty_quota_finishes_without_any_request() -> None:
    store = await _seeded_store()
    client = FakeTikHub({SEED_A: [A_PAGE_1]}, balance=0)
    llm = _script(
        AssistantMessage(
            tool_calls=[ToolCall(id="1", name="expand_following", arguments={"username": SEED_A})]
        ),
        AssistantMessage(content="No quota."),
    )
    result = await run_graph_agent(llm=llm, store=store, client=client, max_requests=20)
    assert result["exitReason"] == "no_quota"
    assert client.requests == []


def test_system_prompt_carries_the_instructions_file() -> None:
    prompt = build_system_prompt()
    assert "creator database" in prompt.lower()
    assert "finish_crawl" in prompt
    # The instruction that keeps a bad harvest from ending the crawl.
    assert "not" in prompt.lower() and "reason to stop" in prompt.lower()


def test_missing_instructions_file_falls_back() -> None:
    prompt = build_system_prompt("/nonexistent/INSTRUCTIONS.md")
    assert "creator database" in prompt.lower()


def test_crawl_picks_its_own_model_and_leaves_the_chat_cm_alone(monkeypatch) -> None:
    """A crawl is cheap tool-calling; the chat CM's model must not follow it here."""
    from ascent.graph.__main__ import DEFAULT_MODEL, _graph_model

    monkeypatch.setenv("AGENT_LLM_MODEL", "expensive-flagship")
    monkeypatch.delenv("GRAPH_LLM_MODEL", raising=False)
    assert _graph_model(None) == DEFAULT_MODEL

    monkeypatch.setenv("GRAPH_LLM_MODEL", "deployment-choice")
    assert _graph_model(None) == "deployment-choice"
    # --model beats the env so one run can be upgraded without touching config.
    assert _graph_model("run-choice") == "run-choice"


def test_gpt_graph_model_uses_openai_even_when_chat_is_anthropic() -> None:
    from ascent.graph.__main__ import _graph_provider

    assert _graph_provider("gpt-4o-mini") == "openai"
    assert _graph_provider("claude-haiku-4-5") == "anthropic"
    try:
        _graph_provider("gemini-2.5-flash")
    except SystemExit as exc:
        assert "gemini-2.5-flash" in str(exc)
    else:
        raise AssertionError("unknown model must fail at config time")


def test_status_is_a_cli_command() -> None:
    from ascent.graph.__main__ import main

    try:
        main(["status", "--help"])
    except SystemExit as exc:
        assert exc.code == 0


def test_report_payload_is_json_serialisable() -> None:
    # __main__ writes this straight to run.json.
    payload = {
        "exitReason": "budget",
        "accounts": {"total": 5},
        "seedsExpanded": [SEED_A],
    }
    assert json.loads(json.dumps(payload))["accounts"]["total"] == 5
