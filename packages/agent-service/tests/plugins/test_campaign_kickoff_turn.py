"""Kaya asks the budget and nothing else; the rest comes from research.

The first turn of an empty campaign is code, not the model: a model that sees
a type/timeline gap offers it as chips, and prompts alone did not stop that.
Everything after the budget is still the model's, so the other half of this
file pins the guidance it reads — tool results, schema text and the
Environment block must never send it back to asking.
"""

from __future__ import annotations

import json
import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from fakes import FakeStore, make_session, profile  # noqa: E402

from ascent.agent.ai_agent import AgentManager  # noqa: E402
from ascent.agent.llm import AssistantMessage  # noqa: E402
from ascent.config import Config  # noqa: E402
from ascent.plugins.loader import loaded_plugins  # noqa: E402
from ascent.profiles import ProfileRegistry  # noqa: E402

CAMPAIGN = "camp-kickoff-1"


def _plugin():
    return next(p for p in loaded_plugins() if p.key == "creator-campaign").module


class RecordingLLM:
    provider_info = "test/recording"

    def __init__(self) -> None:
        self.calls = 0

    async def complete(self, messages, tools, *, options=None):  # type: ignore[no-untyped-def]
        self.calls += 1
        return AssistantMessage(content="loop answered")


@pytest.fixture(autouse=True)
def _hermes_home(tmp_path, monkeypatch):
    # FakeStore has no pool, so the brief is read from the file store.
    monkeypatch.setenv("HERMES_HOME", str(tmp_path / "hermes"))


async def _turn(message: str, campaign_id: str | None = CAMPAIGN, history: list | None = None):
    llm = RecordingLLM()
    manager = AgentManager(
        config=Config(slack_bot_token="", slack_app_token="", database_url=""),
        store=FakeStore(),
        llm=llm,
        profiles=ProfileRegistry([profile("creator-campaign")]),
    )
    events: list[dict] = []
    result = await manager.run_turn(
        session=make_session(campaign_id=campaign_id),
        user_message=message,
        history=history or [],
        on_event=events.append,
    )
    return result, llm, events


def _save_proposal() -> None:
    brief_mod = _plugin().brief_mod
    brief_mod.save_brief(
        {
            "campaign_id": brief_mod.normalize_campaign_id(CAMPAIGN),
            "status": "proposal",
            "proposal_text": "예산 500만원이면 나노 크리에이터 규모가 맞아요.",
            "proposal_version": 1,
            "fields": {},
            "criteria": {},
        }
    )


# --- the kickoff turn ---------------------------------------------------------


def test_the_creator_campaign_profile_names_the_intake_handler():
    plugin = _plugin()
    assert profile("creator-campaign").turn_handler == plugin.TURN_HANDLER
    # The signup form is written when the brief is confirmed, not when created.
    assert "signup_form_write" in plugin._REVIEWING
    assert "STOP" in plugin._AFTER_CREATE


async def test_empty_campaign_kickoff_asks_only_the_budget_without_a_model():
    result, llm, events = await _turn(profile("creator-campaign").kickoff)
    assert result.reply == _plugin().BUDGET_QUESTION
    assert result.reply == "What's the budget for this campaign?"
    assert result.exit_reason == "turn_handler:campaign_intake"
    assert llm.calls == 0
    assert not [e for e in events if e.get("type") == "clarify"]


async def test_kickoff_with_a_proposal_goes_to_the_model():
    _save_proposal()
    result, llm, _ = await _turn(profile("creator-campaign").kickoff)
    assert llm.calls == 1
    assert result.reply == "loop answered"


async def test_the_budget_reply_asks_the_offer_without_a_model():
    result, llm, events = await _turn("예산은 500만원이에요")
    assert result.reply == _plugin().OFFER_QUESTION
    assert result.exit_reason == "turn_handler:campaign_intake"
    assert llm.calls == 0
    clarify = [e for e in events if e.get("type") == "clarify"]
    assert clarify and clarify[0]["multiple"] is True
    assert clarify[0]["exclusive"] == ["gifted"]
    assert clarify[0]["choiceIds"] == ["gifted", "paid", "affiliate", "ad_creative"]
    assert clarify[0]["files"] == ["ad_creative"]


async def test_an_offer_token_with_a_budget_in_history_goes_to_the_model():
    from ascent.session_store import TranscriptMessage

    result, llm, _ = await _turn(
        "offers:paid+affiliate",
        history=[TranscriptMessage(role="user", content="The budget is $1,000")],
    )
    assert llm.calls == 1
    assert result.reply == "loop answered"


async def test_an_offer_without_a_budget_asks_the_budget_again():
    result, llm, _ = await _turn("offers:paid")
    assert result.reply == _plugin().BUDGET_QUESTION
    assert llm.calls == 0


async def test_gifted_with_another_offer_asks_again():
    result, llm, events = await _turn("offers:gifted+paid")
    assert result.reply == _plugin().OFFER_QUESTION
    assert llm.calls == 0
    assert [e for e in events if e.get("type") == "clarify"]


async def test_a_budget_and_an_offer_in_one_sentence_goes_to_the_model():
    result, llm, _ = await _turn("$1,000 for a paid partnership with affiliate codes")
    assert llm.calls == 1
    assert result.reply == "loop answered"


async def test_kickoff_without_a_bound_campaign_goes_to_the_model():
    _, llm, _ = await _turn(profile("creator-campaign").kickoff, campaign_id=None)
    assert llm.calls == 1


# --- what the model reads after the budget ---------------------------------------

_ASKING = ("ask the next unanswered", "유형", "when it is a pick", "the user picked")


async def test_brief_get_without_a_brief_sends_the_model_to_research_not_questions():
    plugin = _plugin()
    out = json.loads(await plugin.handle_brief_get({}, session_id="sess-kick"))
    assert out["exists"] is False
    step = out["next_step"]
    assert "research_list" in step and "research_get_section" in step
    assert "campaign_brief_create" in step
    assert "Do not call campaign_proposal_save" in step
    assert "campaign_brief_research" not in step
    for phrase in _ASKING:
        assert phrase not in step


async def test_proposal_guidance_never_points_back_at_an_ask_list():
    plugin = _plugin()
    out = json.loads(await plugin.handle_brief_get({}, session_id="sess-kick"))
    for phrase in _ASKING:
        assert phrase not in out["next_step"]
    assert "Do not call campaign_proposal_save" in out["next_step"]


def test_campaign_type_is_derived_from_offers_not_asked():
    desc = _plugin().brief_mod.OPTIONAL_FIELDS["offers"]["description"]
    assert "gifted" in desc and "not a guess" in desc
    assert "the user picked" not in _plugin().brief_mod.OPTIONAL_FIELDS["campaign_type"]["description"]


def _bundle(**over):
    base = dict(campaign_id="camp-1", brand_name="Melixir")
    base.update(over)
    return _plugin().context_mod.CampaignContextBundle(**base)


def test_env_names_the_market_brief_url_before_a_proposal():
    block = _bundle(brand_website="https://melixir.com").env_block()
    assert "시장 조사 brief 조회 URL: https://melixir.com" in block
    assert "research_list" in block and "research_get_section" in block
    assert "링크를 묻지 않는다" in block


def test_env_prefers_the_product_page_over_the_brand_site():
    block = _bundle(
        brand_website="https://melixir.com", product_url="https://melixir.com/lip"
    ).env_block()
    assert "시장 조사 brief 조회 URL: https://melixir.com/lip" in block


def test_env_without_a_site_still_forbids_asking_for_one():
    block = _bundle().env_block()
    assert "시장 조사 brief: URL 없음" in block
    assert "링크를 묻지 않는다" in block


def test_env_drops_the_research_line_once_a_proposal_exists():
    block = _bundle(brand_website="https://melixir.com", brief_status="proposal").env_block()
    assert "시장 조사 brief" not in block


def test_env_says_which_campaign_is_bound_so_the_model_never_asks_for_an_id():
    block = _bundle(campaign_name="Spring seeding", brief_status="final").env_block()
    first = block.splitlines()[0]
    assert "camp-1" in first and "Spring seeding" in first
    assert "캠페인 ID를 묻지 않는다" in first


async def test_the_profile_env_carries_the_bound_campaign(monkeypatch):
    plugin = _plugin()

    async def fake_load(_pool, campaign_id):
        return plugin.context_mod.CampaignContextBundle(campaign_id=campaign_id, brand_name="Melixir")

    monkeypatch.setattr(plugin, "_load_context", fake_load)
    from ascent.agent.profile_env import build_env

    env = await build_env(profile("creator-campaign"), make_session(campaign_id="141dff65"), FakeStore())
    assert "141dff65 — 이 채팅에 연결됨" in env
