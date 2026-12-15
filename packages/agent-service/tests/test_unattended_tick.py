"""The unattended turn: a scheduler, not a person, drives the campaign chat.

Three things have to hold. The profile carries its own rules for it
(``TICK.md``), the turn loses the tools that need a person present, and the
HTTP route records the turn on the same session the person uses — so what Kaya
did while nobody was looking is in the transcript they open later.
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


def _session() -> SessionRecord:
    return SessionRecord(
        session_key="ascent:cm:http:user:u1:camp-1",
        session_id="sess-1",
        campaign_id="camp-1",
        chat_type="user",
        chat_id="u1",
        thread_id="camp-1",
        user_id="u1",
    )


async def _turn(caller: str) -> ScriptedLLM:
    llm = ScriptedLLM([AssistantMessage(content="done")])
    manager = AgentManager(_config(), FakeStore(), llm=llm)
    # A campaign with no brief is answered by the intake handler. A tick is
    # the model's turn, so the brief is already saved.
    from ascent.agent.turn_handlers import get_turn_handler

    handler = get_turn_handler("campaign_intake")
    store_cls = handler.__globals__["brief_mod"].FileBriefStore
    original = store_cls.load

    async def load(self, campaign_id):  # noqa: ARG001
        return {"campaign_id": campaign_id}

    store_cls.load = load
    try:
        await manager.run_turn(session=_session(), user_message="[tick:schedule]", history=[], caller=caller)
    finally:
        store_cls.load = original
    return llm


def _offered(llm: ScriptedLLM) -> list[str]:
    return [t["function"]["name"] for t in llm.tool_sets[0]]


def _prompt(llm: ScriptedLLM) -> str:
    return llm.calls[0][0]["content"]


# -- Profile ---------------------------------------------------------------


def test_the_campaign_profile_ships_unattended_rules() -> None:
    teo = profile("creator-campaign")
    assert teo.tick, "creator-campaign has no TICK.md"
    # The rules name what the pass does and what it never does.
    for must in ("campaign_board_get", "reminder_list", "create_draft"):
        assert must in teo.tick, must
    assert "outreach_sync" not in teo.tick
    assert "clarify" in teo.tick  # named as forbidden


def test_only_the_campaign_profile_has_an_unattended_mode() -> None:
    from fakes import profiles

    for name in ("store", "research", "marketing", "inbox", "logistics", "ads", "kay"):
        assert profiles().get(name).tick == "", name


# -- Turn ------------------------------------------------------------------


async def test_a_scheduler_turn_loses_clarify_and_carries_the_tick_rules() -> None:
    llm = await _turn(caller="scheduler")
    offered = _offered(llm)
    assert "clarify" not in offered
    # The rest of the job is intact: the board, drafting, reminders.
    assert {"campaign_board_get", "create_draft", "reminder_schedule"} <= set(offered)
    assert "outreach_sync" not in offered

    prompt = _prompt(llm)
    assert "# Caller" in prompt
    assert "scheduler" in prompt
    assert "## Do, in this order" in prompt  # TICK.md body


async def test_a_human_turn_on_the_same_session_keeps_clarify() -> None:
    llm = await _turn(caller="human")
    assert "clarify" in _offered(llm)
    assert "## Do, in this order" not in _prompt(llm)


# -- Route -----------------------------------------------------------------


async def _client() -> tuple[TestClient, list[MessageEvent], HttpAdapter]:
    adapter = HttpAdapter(port=0)
    seen: list[MessageEvent] = []

    async def runner(event: MessageEvent) -> None:
        seen.append(event)
        await adapter.send(event.source, "초안 1 · 내 차례 2")

    adapter.set_message_handler(runner)
    client = TestClient(TestServer(adapter.build_app()))
    await client.start_server()
    return client, seen, adapter


async def test_the_tick_route_runs_a_scheduler_turn_on_the_campaign_session() -> None:
    client, seen, _ = await _client()
    try:
        resp = await client.post(
            "/v1/creator-campaign/tick",
            json={"campaignId": "camp-1", "trigger": "reply"},
            headers={"x-user-id": "owner-1"},
        )
        body = await resp.json()
        assert resp.status == 200, body
        assert body == {"ok": True, "campaignId": "camp-1", "trigger": "reply", "reply": "초안 1 · 내 차례 2"}
    finally:
        await client.close()

    assert len(seen) == 1
    event = seen[0]
    assert event.text == "[tick:reply]"
    assert event.source.caller == "scheduler"
    # Same session the person's own chat uses: chat_type + owner + campaign.
    assert event.source.chat_type == "user"
    assert event.source.chat_id == "owner-1"
    assert event.source.thread_id == "camp-1"


async def test_the_same_trigger_twice_in_a_row_is_one_event() -> None:
    client, seen, _ = await _client()
    try:
        first = await client.post(
            "/v1/creator-campaign/tick",
            json={"campaignId": "camp-2", "trigger": "schedule"},
            headers={"x-user-id": "owner-1"},
        )
        assert first.status == 200
        second = await client.post(
            "/v1/creator-campaign/tick",
            json={"campaignId": "camp-2", "trigger": "schedule"},
            headers={"x-user-id": "owner-1"},
        )
        assert (await second.json()) == {"skipped": "dedupe", "campaignId": "camp-2", "trigger": "schedule"}
        # A different trigger on the same campaign is a different event.
        third = await client.post(
            "/v1/creator-campaign/tick",
            json={"campaignId": "camp-2", "trigger": "delivered"},
            headers={"x-user-id": "owner-1"},
        )
        assert third.status == 200
        # `force` is the manual override for the dev route.
        forced = await client.post(
            "/v1/creator-campaign/tick",
            json={"campaignId": "camp-2", "trigger": "schedule", "force": True},
            headers={"x-user-id": "owner-1"},
        )
        assert forced.status == 200
    finally:
        await client.close()
    assert len(seen) == 3


async def test_a_completed_signup_form_is_a_trigger_of_its_own() -> None:
    """The web app publishes this one when a creator submits the form.

    Its own trigger, not `reply`: the dedupe window is per (campaign, trigger),
    and a creator who submits right after writing back would otherwise be
    swallowed by the tick their email already caused. A rename on either side
    is a 400 here and a silently skipped step in production.
    """
    client, seen, _ = await _client()
    try:
        reply = await client.post(
            "/v1/creator-campaign/tick",
            json={"campaignId": "camp-3", "trigger": "reply"},
            headers={"x-user-id": "owner-1"},
        )
        assert reply.status == 200
        submitted = await client.post(
            "/v1/creator-campaign/tick",
            json={"campaignId": "camp-3", "trigger": "form_submitted"},
            headers={"x-user-id": "owner-1"},
        )
        assert submitted.status == 200
    finally:
        await client.close()
    assert len(seen) == 2


async def test_the_tick_route_refuses_what_it_cannot_run() -> None:
    client, seen, _ = await _client()
    try:
        no_user = await client.post("/v1/creator-campaign/tick", json={"campaignId": "c"})
        assert no_user.status == 401
        no_campaign = await client.post(
            "/v1/creator-campaign/tick", json={}, headers={"x-user-id": "u"}
        )
        assert no_campaign.status == 400
        bad_trigger = await client.post(
            "/v1/creator-campaign/tick",
            json={"campaignId": "c", "trigger": "whenever"},
            headers={"x-user-id": "u"},
        )
        assert bad_trigger.status == 400
    finally:
        await client.close()
    assert seen == []
