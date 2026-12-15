"""The draft: a brief built one tool call at a time, refused early, saved once.

Three layers, matching where a mistake would otherwise surface:

* ``DraftStore`` — the session-keyed file the recording tools write into.
* ``check_row`` — the commit gate's rules applied at write time, so the call
  that got it wrong is the call that hears about it.
* the plugin's recording tools end to end — the first-turn sequence reaches
  ``research_commit``, a refused commit names what is missing and the agent's
  corrective call fixes it, and every write streams a ``research.draft`` event
  for the section it changed.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from research.draft import DraftStore, NoDraft, progress
from research.sanitize import check_row
from research.store import FileBriefStore

from .conftest import SITE, good_brief

PLUGINS_DIR = Path(__file__).resolve().parents[2] / "plugins"

SESSION = "ascent:cm:http:research:u1"


@pytest.fixture
def store(tmp_path) -> DraftStore:
    return DraftStore(tmp_path / "drafts")


# ---------------------------------------------------------------------------
# DraftStore
# ---------------------------------------------------------------------------


async def test_a_draft_survives_the_round_trip(store) -> None:
    await store.open(SESSION, SITE)
    draft = await store.get(SESSION)
    assert draft is not None
    assert draft.url == SITE
    assert draft.brief == {}


async def test_writes_before_open_are_refused(store) -> None:
    with pytest.raises(NoDraft):
        await store.set_section(SESSION, "headline", "결론")
    with pytest.raises(NoDraft):
        await store.add_row(SESSION, "competitors", {"kind": "substitute", "name": "CeraVe"})


async def test_set_section_routes_compliance_children_into_compliance(store) -> None:
    await store.open(SESSION, SITE)
    await store.set_section(SESSION, "headline", "결론 한 줄")
    await store.set_section(SESSION, "product_class", {"product_class": "cosmetic", "why": "진정 표현뿐"})
    await store.set_section(SESSION, "prop65", {"status": "unknown", "note": "", "ingredients": [], "url": ""})

    draft = await store.get(SESSION)
    assert draft.brief["headline"] == "결론 한 줄"
    assert draft.brief["compliance"]["product_class"] == "cosmetic"
    assert draft.brief["compliance"]["product_class_why"] == "진정 표현뿐"
    assert draft.brief["compliance"]["prop65"]["status"] == "unknown"


async def test_add_row_with_the_same_key_replaces_not_duplicates(store) -> None:
    """Scenario D: fixing Anua's price is the same call as adding Anua."""
    await store.open(SESSION, SITE)
    await store.add_row(SESSION, "competitors", {"kind": "k_brand_in_us", "name": "Anua", "price": "$17"})
    draft, replaced = await store.add_row(
        SESSION, "competitors", {"kind": "k_brand_in_us", "name": "anua ", "price": "$19"}
    )
    assert replaced is True
    assert len(draft.brief["competitors"]) == 1
    assert draft.brief["competitors"][0]["price"] == "$19"

    # A different name is a second row, not a replacement.
    draft, replaced = await store.add_row(
        SESSION, "competitors", {"kind": "substitute", "name": "CeraVe", "price": "$16"}
    )
    assert replaced is False
    assert len(draft.brief["competitors"]) == 2


async def test_two_sessions_do_not_share_a_draft(store) -> None:
    await store.open(SESSION, SITE)
    await store.set_section(SESSION, "headline", "세션 1의 결론")
    await store.open("ascent:cm:http:research:u2", "https://other.example")

    one = await store.get(SESSION)
    two = await store.get("ascent:cm:http:research:u2")
    assert one.brief.get("headline") == "세션 1의 결론"
    assert two.brief == {}
    assert two.url == "https://other.example"


async def test_progress_counts_the_groups_sanitize_will_demand(store) -> None:
    await store.open(SESSION, SITE)
    draft = await store.get(SESSION)
    prog = progress(draft.brief)
    assert (prog.filled, prog.total) == (0, 9)
    assert "채널 활성도" in prog.missing
    assert "고객군 3장" in prog.missing and "경쟁 3종" in prog.missing

    await store.set_section(SESSION, "headline", "결론")
    draft = await store.get(SESSION)
    assert progress(draft.brief).filled == 1
    assert "한 줄 결론" not in progress(draft.brief).missing


async def test_check_reports_missing_and_failing_without_a_new_checker(store) -> None:
    await store.open(SESSION, SITE)
    prog, problems = await store.check(SESSION)
    assert prog.filled == 0
    assert problems, "an empty draft must not read as savable"


async def test_commit_refuses_an_incomplete_draft_and_keeps_it(store, tmp_path) -> None:
    briefs = FileBriefStore(tmp_path / "briefs")
    await store.open(SESSION, SITE)
    brief_id, problems = await store.commit(SESSION, briefs)
    assert brief_id == "" and problems
    assert await store.get(SESSION) is not None, "a refused commit must not eat the draft"
    assert await briefs.list_ids() == []


async def test_commit_promotes_a_complete_draft_and_discards_it(store, tmp_path) -> None:
    briefs = FileBriefStore(tmp_path / "briefs")
    full = good_brief()
    await store.open(SESSION, SITE)
    for section in ("headline", "brand", "us_position"):
        await store.set_section(SESSION, section, full[section])
    await store.set_section(
        SESSION,
        "product_class",
        {"product_class": full["compliance"]["product_class"], "why": full["compliance"]["product_class_why"]},
    )
    await store.set_section(SESSION, "prop65", full["compliance"]["prop65"])
    await store.set_section(SESSION, "ftc", full["compliance"]["ftc"])
    for section in ("presence", "competitors", "segments", "angles", "voc", "sources", "gaps"):
        for row in full[section]:
            await store.add_row(SESSION, section, row)
    for section in ("claims", "labeling", "blockers"):
        for row in full["compliance"][section]:
            await store.add_row(SESSION, section, row)

    brief_id, problems = await store.commit(SESSION, briefs)
    assert problems == []
    saved = await briefs.load(brief_id)
    assert saved is not None and saved.url == SITE
    assert saved.headline == full["headline"]
    assert await store.get(SESSION) is None, "a committed draft is done"


# ---------------------------------------------------------------------------
# check_row — the gate's rules at write time
# ---------------------------------------------------------------------------


def test_a_position_with_no_evidence_is_refused_at_the_write() -> None:
    result = check_row("us_position", {"category_slot": "masstige 진정 크림", "evidence": []})
    assert not result.ok
    assert any("근거 URL" in p for p in result.problems)


def test_a_banned_claim_without_the_rewrite_is_refused() -> None:
    result = check_row("claims", {"site_phrase": "미백 기능성", "verdict": "banned"})
    assert not result.ok
    assert any("safe_en" in p for p in result.problems)
    # The same phrase with the rewrite passes.
    assert check_row(
        "claims",
        {"site_phrase": "미백 기능성", "verdict": "banned", "safe_en": "evens skin tone look"},
    ).ok


def test_an_angle_pointing_at_a_segment_that_does_not_exist_is_refused() -> None:
    draft = {"segments": [{"name": "가을마다 볼이 붉어지는 사람", "situation": "찬바람"}]}
    result = check_row("angles", {"segment": "없는 고객군", "hook_en": "Hi"}, draft)
    assert not result.ok
    # And before any segment exists, the refusal says which tool comes first.
    empty = check_row("angles", {"segment": "누구든", "hook_en": "Hi"}, {})
    assert any("add_segment" in p for p in empty.problems)


def test_a_second_segment_with_the_same_situation_is_the_same_customer() -> None:
    draft = {
        "segments": [
            {"name": "가을마다 볼이 붉어지는 사람", "situation": "찬바람에 볼이 붉어진다"}
        ]
    }
    result = check_row(
        "segments",
        {
            "name": "민감성 피부인 사람",
            "situation": "찬바람에 볼이 붉어진다",
            "reasons_to_buy": ["병풀"],
            "reasons_not_to_buy": ["가격"],
        },
        draft,
    )
    assert not result.ok
    assert any("중복" in p for p in result.problems)
    # The same name is a replacement, not a duplicate.
    assert check_row(
        "segments",
        {
            "name": "가을마다 볼이 붉어지는 사람",
            "situation": "찬바람에 볼이 붉어진다",
            "reasons_to_buy": ["병풀"],
            "reasons_not_to_buy": ["가격"],
        },
        draft,
    ).ok


def test_a_voc_quote_with_a_relative_url_is_refused() -> None:
    result = check_row("voc", {"quote": "좋아요", "url": "/review/1"})
    assert not result.ok


def test_a_blocker_without_a_source_belongs_in_gaps() -> None:
    result = check_row("blockers", {"topic": "수입 금지", "severity": "blocker"})
    assert not result.ok
    assert any("gaps" in p for p in result.problems)


def test_an_angle_reusing_a_banned_phrase_is_refused() -> None:
    draft = {
        "segments": [{"name": "미백을 찾는 사람", "situation": "잡티"}],
        "compliance": {"claims": [{"site_phrase": "whitening", "verdict": "banned"}]},
    }
    result = check_row(
        "angles", {"segment": "미백을 찾는 사람", "hook_en": "Real whitening power"}, draft
    )
    assert not result.ok
    assert any("막은 문구" in p for p in result.problems)


# ---------------------------------------------------------------------------
# The recording tools, end to end
# ---------------------------------------------------------------------------


class ChatCtx:
    """What the tool executor hands a plugin handler, minus the machinery."""

    def __init__(self, session_key: str = SESSION) -> None:
        self.session_key = session_key
        self.events: list[dict] = []

    def on_event(self, event: dict) -> None:
        self.events.append(event)


@pytest.fixture
def tools(tmp_path, monkeypatch) -> dict[str, Any]:
    """Every plugin tool by name, with both stores pointed at a temp dir."""
    from fakes import load_plugin_module

    monkeypatch.setenv("MARKET_RESEARCH_DIR", str(tmp_path))
    module = load_plugin_module("market_research_plugin_draft", PLUGINS_DIR / "market-research")

    handlers: dict[str, Any] = {}

    class Ctx:
        def register_tool(self, *, name, handler, **_kw):
            handlers[name] = handler

    module.register(Ctx())
    return handlers


async def _call(tools, name: str, args: dict, ctx: ChatCtx) -> dict:
    return json.loads(await tools[name](args, ctx=ctx))


async def test_the_first_turn_sequence_reaches_commit(tools) -> None:
    """Scenario A, minus the network: open → record everything → check → commit."""
    ctx = ChatCtx()
    full = good_brief()
    compliance = full["compliance"]

    assert (await _call(tools, "research_draft_open", {"url": SITE}, ctx))["ok"]
    assert (await _call(tools, "research_set_brand", full["brand"], ctx))["ok"]
    assert (
        await _call(
            tools,
            "research_set_product_class",
            {"product_class": compliance["product_class"], "why": compliance["product_class_why"]},
            ctx,
        )
    )["ok"]
    assert (await _call(tools, "research_set_position", full["us_position"], ctx))["ok"]
    for row in full["presence"]:
        assert (await _call(tools, "research_add_presence", row, ctx))["ok"]
    for row in full["competitors"]:
        assert (await _call(tools, "research_add_competitor", row, ctx))["ok"]
    for row in full["segments"]:
        assert (await _call(tools, "research_add_segment", row, ctx))["ok"]
    for row in compliance["claims"]:
        assert (await _call(tools, "research_grade_claim", row, ctx))["ok"]
    for row in compliance["blockers"]:
        assert (await _call(tools, "research_add_blocker", row, ctx))["ok"]
    for row in compliance["labeling"]:
        assert (await _call(tools, "research_add_labeling_flag", row, ctx))["ok"]
    assert (await _call(tools, "research_set_prop65", compliance["prop65"], ctx))["ok"]
    assert (await _call(tools, "research_set_ftc", compliance["ftc"], ctx))["ok"]
    for row in full["angles"]:
        assert (await _call(tools, "research_add_angle", row, ctx))["ok"]
    for row in full["voc"]:
        assert (await _call(tools, "research_add_voc", row, ctx))["ok"]
    for row in full["sources"]:
        assert (await _call(tools, "research_add_source", row, ctx))["ok"]
    assert (await _call(tools, "research_set_headline", {"headline": full["headline"]}, ctx))["ok"]
    for gap in full["gaps"]:
        assert (await _call(tools, "research_add_gap", {"text": gap}, ctx))["ok"]

    check = await _call(tools, "research_draft_check", {}, ctx)
    assert check["ready"], check["problems"]
    assert check["filled"] == check["total"] == 9

    committed = await _call(tools, "research_commit", {}, ctx)
    assert committed["saved"] is True
    assert committed["summary"]["headline"] == full["headline"]

    # The saved brief is now readable by section, and the draft is gone.
    section = await _call(
        tools, "research_get_section", {"brief_id": committed["brief_id"], "section": "summary"}, ctx
    )
    assert section["value"]["brand"] == "Melixir"
    assert (await _call(tools, "research_draft_get", {}, ctx))["error"] == "no_draft"


async def test_a_refused_commit_names_the_fix_and_the_fix_lands(tools) -> None:
    """Scenario E: the gate refuses, the agent adds the missing kind, commits again."""
    ctx = ChatCtx()
    full = good_brief()
    compliance = full["compliance"]

    await _call(tools, "research_draft_open", {"url": SITE}, ctx)
    await _call(tools, "research_set_brand", full["brand"], ctx)
    await _call(
        tools,
        "research_set_product_class",
        {"product_class": compliance["product_class"], "why": compliance["product_class_why"]},
        ctx,
    )
    await _call(tools, "research_set_position", full["us_position"], ctx)
    for row in full["presence"]:
        await _call(tools, "research_add_presence", row, ctx)
    # Two kinds only — the substitute column is the one that always goes missing.
    for row in full["competitors"][:2]:
        await _call(tools, "research_add_competitor", row, ctx)
    for row in full["segments"]:
        await _call(tools, "research_add_segment", row, ctx)
    for row in compliance["claims"]:
        await _call(tools, "research_grade_claim", row, ctx)
    for row in compliance["blockers"]:
        await _call(tools, "research_add_blocker", row, ctx)
    await _call(tools, "research_set_ftc", compliance["ftc"], ctx)
    for row in full["angles"]:
        await _call(tools, "research_add_angle", row, ctx)
    for row in full["voc"]:
        await _call(tools, "research_add_voc", row, ctx)
    await _call(tools, "research_set_headline", {"headline": full["headline"]}, ctx)

    refused = await _call(tools, "research_commit", {}, ctx)
    assert refused["error"] == "rejected"
    assert any("대체재" in p for p in refused["problems"])

    await _call(tools, "research_add_competitor", full["competitors"][2], ctx)
    committed = await _call(tools, "research_commit", {}, ctx)
    assert committed["saved"] is True


async def test_a_rejected_row_returns_the_state_the_agent_needs(tools) -> None:
    """Scenario E: add_angle names a segment that does not exist and hears which do."""
    ctx = ChatCtx()
    await _call(tools, "research_draft_open", {"url": SITE}, ctx)
    for row in good_brief()["segments"]:
        await _call(tools, "research_add_segment", row, ctx)

    refused = await _call(
        tools, "research_add_angle", {"segment": "겨울마다 손이 트는 사람", "hook_en": "Hi"}, ctx
    )
    assert refused["error"] == "rejected"
    names = [s["name"] for s in refused["segments"]]
    assert "가을마다 볼이 붉어지는 사람" in names


async def test_writes_without_an_open_draft_point_at_draft_open(tools) -> None:
    ctx = ChatCtx()
    refused = await _call(tools, "research_set_headline", {"headline": "결론"}, ctx)
    assert refused["error"] == "no_draft"
    assert "research_draft_open" in refused["next_step"]


async def test_every_write_streams_the_section_it_changed(tools) -> None:
    """The /research screen fills in section by section — one draft event per write."""
    ctx = ChatCtx()
    full = good_brief()

    await _call(tools, "research_draft_open", {"url": SITE}, ctx)
    await _call(tools, "research_set_brand", full["brand"], ctx)
    await _call(tools, "research_add_competitor", full["competitors"][0], ctx)
    await _call(tools, "research_add_competitor", full["competitors"][1], ctx)

    drafts = [e for e in ctx.events if e["type"] == "research.draft"]
    assert [e["section"] for e in drafts] == ["open", "brand", "competitors", "competitors"]
    assert drafts[1]["value"]["name"] == "Melixir"
    # The event carries the section's current rows, not the whole draft.
    assert [c["name"] for c in drafts[3]["value"]] == ["Beauty of Joseon", "Glow Recipe"]
    assert "brand" not in drafts[3]
    assert drafts[3]["total"] == 9


async def test_opening_on_a_saved_brief_loads_it_for_row_edits(tools) -> None:
    """Scenario D: draft_open on a researched URL is the entry point for a fix."""
    ctx = ChatCtx()
    full = good_brief()
    compliance = full["compliance"]

    # Build and commit once.
    await _call(tools, "research_draft_open", {"url": SITE}, ctx)
    for section, value in (("brand", full["brand"]), ("us_position", full["us_position"])):
        await _call(tools, f"research_set_{'position' if section == 'us_position' else section}", value, ctx)
    await _call(
        tools,
        "research_set_product_class",
        {"product_class": compliance["product_class"], "why": compliance["product_class_why"]},
        ctx,
    )
    for row in full["presence"]:
        await _call(tools, "research_add_presence", row, ctx)
    for row in full["competitors"]:
        await _call(tools, "research_add_competitor", row, ctx)
    for row in full["segments"]:
        await _call(tools, "research_add_segment", row, ctx)
    for row in compliance["claims"]:
        await _call(tools, "research_grade_claim", row, ctx)
    for row in compliance["blockers"]:
        await _call(tools, "research_add_blocker", row, ctx)
    await _call(tools, "research_set_ftc", compliance["ftc"], ctx)
    for row in full["angles"]:
        await _call(tools, "research_add_angle", row, ctx)
    for row in full["voc"]:
        await _call(tools, "research_add_voc", row, ctx)
    await _call(tools, "research_set_headline", {"headline": full["headline"]}, ctx)
    first = await _call(tools, "research_commit", {}, ctx)
    assert first["saved"] is True

    # Reopen: the saved brief is the draft, so one row can change and the rest stays.
    reopened = await _call(tools, "research_draft_open", {"url": SITE}, ctx)
    assert reopened["loaded_existing"] is True
    fixed = await _call(
        tools,
        "research_add_competitor",
        {**full["competitors"][0], "price": "$19"},
        ctx,
    )
    assert fixed["ok"] and fixed["replaced"] is True

    second = await _call(tools, "research_commit", {}, ctx)
    assert second["saved"] is True
    assert second["brief_id"] == first["brief_id"]

    section = await _call(
        tools,
        "research_get_section",
        {"brief_id": second["brief_id"], "section": "competitors", "kind": "k_brand_in_us"},
        ctx,
    )
    assert section["value"][0]["price"] == "$19"
    assert len(section["value"]) == 1, "the fix replaced the row, it did not duplicate it"


async def test_a_second_presence_row_for_the_same_platform_replaces(store) -> None:
    await store.open(SESSION, SITE)
    row = good_brief()["presence"][0]
    await store.add_row(SESSION, "presence", row)
    await store.add_row(SESSION, "presence", {**row, "followers": "50K"})

    draft = await store.get(SESSION)
    assert draft is not None
    assert len(draft.brief["presence"]) == 1
    assert draft.brief["presence"][0]["followers"] == "50K"


def test_an_active_channel_without_a_url_is_refused_at_the_write() -> None:
    refused = check_row("presence", {"platform": "instagram", "status": "active"})
    assert not refused.ok
    assert any("url" in p for p in refused.problems)
    # A page that would not load is unknown, and that does not need a count.
    assert check_row("presence", {"platform": "instagram", "status": "unknown"}).ok


async def test_a_fresh_draft_cannot_commit_without_every_channel(store, tmp_path) -> None:
    briefs = FileBriefStore(tmp_path / "briefs")
    full = good_brief()
    full["presence"] = [p for p in full["presence"] if p["platform"] != "amazon"]
    await store.open(SESSION, SITE)
    for section in ("headline", "brand", "us_position"):
        await store.set_section(SESSION, section, full[section])
    await store.set_section(
        SESSION,
        "product_class",
        {"product_class": full["compliance"]["product_class"], "why": full["compliance"]["product_class_why"]},
    )
    await store.set_section(SESSION, "prop65", full["compliance"]["prop65"])
    await store.set_section(SESSION, "ftc", full["compliance"]["ftc"])
    for section in ("presence", "competitors", "segments", "angles", "voc", "sources", "gaps"):
        for row in full[section]:
            await store.add_row(SESSION, section, row)
    for section in ("claims", "labeling", "blockers"):
        for row in full["compliance"][section]:
            await store.add_row(SESSION, section, row)

    brief_id, problems = await store.commit(SESSION, briefs)
    assert brief_id == ""
    assert any("amazon" in p for p in problems)


async def test_editing_a_saved_brief_does_not_owe_channels_it_never_had(store, tmp_path) -> None:
    """A brief saved before presence existed can still be edited one row at a time."""
    from research.schema import MarketResearchBrief

    briefs = FileBriefStore(tmp_path / "briefs")
    old = good_brief()
    del old["presence"]
    saved = MarketResearchBrief.model_validate(old)
    assert saved.presence == []
    await briefs.save(saved)

    await store.open(SESSION, SITE, base=saved)
    draft = await store.get(SESSION)
    assert draft is not None and draft.from_saved is True
    await store.set_section(SESSION, "headline", "고친 결론")

    brief_id, problems = await store.commit(SESSION, briefs)
    assert problems == []
    loaded = await briefs.load(brief_id)
    assert loaded is not None and loaded.headline == "고친 결론"
    assert loaded.presence == []
