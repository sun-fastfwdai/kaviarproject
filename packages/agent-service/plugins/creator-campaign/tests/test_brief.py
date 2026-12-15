"""Standalone tests for the text-proposal → one-shot brief flow. Run from the repo:

    cd packages/agent-service && .venv/bin/python -m pytest plugins/creator-campaign -q

No LLM, no network — completeness, sources and the create/update gates are
pure code.
"""

from __future__ import annotations

import asyncio
import importlib.util
import json
import sys
from pathlib import Path

import pytest

PLUGIN_DIR = Path(__file__).resolve().parent.parent


def _load_plugin_package():
    name = "creator_campaign_under_test"
    if name in sys.modules:
        return sys.modules[name]
    spec = importlib.util.spec_from_file_location(name, PLUGIN_DIR / "__init__.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def plugin(tmp_path, monkeypatch):
    monkeypatch.setenv("HERMES_HOME", str(tmp_path / "hermes"))
    return _load_plugin_package()


def _call(handler, args, session_id="sess-abc123"):
    # Handlers are async (Ascent loop); standalone tests drive them with asyncio.run.
    return json.loads(asyncio.run(handler(args, session_id=session_id, task_id="t", user_task="")))


FACTS = {
    "brand": "Melixir",
    "product": "비건 립버터",
    "budget": "$3,000",
    "platforms": ["tiktok"],
    "deliverables": "틱톡 영상 1 + 후속 1",
    "timeline": "2026-11",
    "compensation": "제품 증정",
    # Written per campaign, not defaulted. The creators here post in Korean,
    # and the offer is product only, so it never says 유료 협업.
    "disclosure": "캡션 앞부분에 #ad를 넣고 플랫폼 브랜디드 콘텐츠 표시를 켜 주세요. 금전 지급 없이 제품만 제공됩니다.",
}


def _all_criteria(plugin):
    """Every criterion filled — a few real values, the rest explicit none."""
    crit = {name: {"none": True} for name in plugin.brief_mod.CRITERIA_FIELDS}
    crit.update(
        {
            "market": {"countries": ["South Korea"]},
            "language": {"languages": ["ko"]},
            "gender": {"gender": "any"},
            "creator_tier": {"tier": "micro"},
            "account_type": {"type": "creator", "exclude_private": True},
            "creator_profile": {"text": "vegan beauty creators in their 20s-30s"},
            "topics": {"hashtags": ["비건뷰티", "립케어"]},
            "content_keywords": {"keywords": ["립밤", "루틴"]},
            "bio_keywords": {"keywords": ["비건"]},
            "activity": {"posts_per_week": 1},
        }
    )
    return crit


def _create_args(plugin, **over):
    args = {"fields": dict(FACTS), "criteria": _all_criteria(plugin), "inferred": ["brand", "product"]}
    args.update(over)
    return args


# --- before creation: nothing exists, tools push the CM back to chat -------------


def test_get_before_creation_returns_catalog_and_text_guidance(plugin):
    out = _call(plugin.handle_brief_get, {})
    assert out["exists"] is False
    assert "status" not in out and "missing" not in out  # nothing to summarize yet
    assert {c["field"] for c in out["criteria_catalog"]} == set(plugin.brief_mod.CRITERIA_FIELDS)
    assert "research_list" in out["next_step"]
    assert "research_get_section" in out["next_step"]
    assert "campaign_brief_create" in out["next_step"]
    assert "campaign_proposal_save" in out["next_step"]
    assert "Do not call campaign_proposal_save" in out["next_step"]
    assert "campaign_brief_research" not in out["next_step"]


def test_update_before_creation_is_refused(plugin):
    out = _call(plugin.handle_brief_update, {"fields": {"budget": "$500"}})
    assert out["error"] == "no_brief"
    assert "campaign_brief_create" in out["next_step"]
    assert _call(plugin.handle_brief_get, {})["exists"] is False


def test_proposal_save_refuses_markdown_forms_and_accepts_prose(plugin):
    bullets = (
        "## 캠페인 정보\n- **브랜드**: FastFwd\n- **예산**: $1,000\n- **플랫폼**: Instagram"
    )
    out = _call(plugin.handle_proposal_save, {"text": bullets})
    assert out["error"] == "not_prose"
    assert "campaign_proposal_save" in out["next_step"]
    assert _call(plugin.handle_brief_get, {})["exists"] is False

    # Bold labels alone are also form-speak.
    assert _call(plugin.handle_proposal_save, {"text": "**브랜드**는 FastFwd예요."})["error"] == "not_prose"

    prose = (
        "사이트를 보니 FastFwd는 AI 기반 GTM 운영 시스템이에요.\n\n"
        "예산이 $1,000이라 나노 크리에이터 여러 명에게 시딩하는 편이 효율적이에요. "
        "미국의 영어 크리에이터를 인스타그램에서 찾는 걸 제안해요."
    )
    out = _call(plugin.handle_proposal_save, {"text": prose})
    assert out["ok"] is True and out["proposal_version"] == 1
    got = _call(plugin.handle_brief_get, {})
    assert got["proposal_text"] == prose


# --- create ------------------------------------------------------------------------


def test_create_refuses_when_facts_or_criteria_are_missing_and_saves_nothing(plugin):
    out = _call(plugin.handle_brief_create, {"fields": {"brand": "Nike"}, "criteria": {}})
    assert out["error"] == "brief_incomplete"
    # brand was given; the product-fixed fields fill themselves, so neither is
    # ever reported as a gap the user has to close.
    askable = [
        n
        for n in plugin.brief_mod.REQUIRED_FIELDS
        if n != "brand" and n not in plugin.brief_mod.FIXED_FIELDS
    ]
    assert out["missing"][: len(askable)] == askable
    assert set(out["missing"]) >= set(plugin.brief_mod.CRITERIA_FIELDS)
    assert len(out["questions"]) == len(askable)
    assert _call(plugin.handle_brief_get, {})["exists"] is False

    crit = _all_criteria(plugin)
    del crit["topics"]
    out = _call(plugin.handle_brief_create, _create_args(plugin, criteria=crit))
    assert out["error"] == "brief_incomplete" and out["missing"] == ["topics"]
    assert _call(plugin.handle_brief_get, {})["exists"] is False


def test_create_refuses_invalid_params_and_saves_nothing(plugin):
    crit = _all_criteria(plugin)
    crit["creator_tier"] = {"tier": "huge"}
    out = _call(plugin.handle_brief_create, _create_args(plugin, criteria=crit))
    assert out["error"] == "brief_incomplete"
    assert out["missing"] == ["creator_tier"]  # invalid → treated as absent
    assert out["invalid_criteria"][0]["field"] == "creator_tier"
    assert "huge" in out["invalid_criteria"][0]["error"] or "one of" in out["invalid_criteria"][0]["error"]
    assert _call(plugin.handle_brief_get, {})["exists"] is False


def test_create_writes_a_complete_final_brief_and_hands_off(plugin):
    out = _call(plugin.handle_brief_create, _create_args(plugin))
    assert out["created"] is True
    assert out["status"] == "final" and out["final"] is True
    assert out["version"] == 1 and out["finalized_version"] == 1
    assert out["fields"]["platforms"] == ["tiktok"]
    assert out["sources"] == {
        **{k: "user" for k in FACTS},
        "brand": "site",
        "product": "site",
        # Product-fixed, so it is not credited to the user.
        "platforms": "site",
        # This brief ships a product, so it has to say where. Nobody named a
        # region, so the platform answered with the one it can actually ship
        # to — `site`, not `user`.
        "shipping_regions": "site",
    }
    assert out["fields"]["shipping_regions"] == "US"
    assert "#ad" in out["fields"]["disclosure"]
    assert set(out["criteria"]) == set(plugin.brief_mod.CRITERIA_FIELDS)
    assert out["criteria"]["creator_tier"]["display"].startswith("마이크로")
    assert out["criteria"]["activity"]["display"] == "최근 90일 내 게시 · 주 1회 이상"
    assert out["criteria"]["reach"]["display"] == "평균 조회 1천+"
    assert out["criteria"]["growth"]["display"] == "최근 3개월 감소하지 않음"
    assert all(c["source"] == "user" for c in out["criteria"].values())
    # The first Okay writes the brief and stops; the user edits it next.
    assert out["next_step"] == plugin._AFTER_CREATE
    assert out["next_step"].startswith("Brief created and on the card. STOP")

    got = _call(plugin.handle_brief_get, {})
    assert got["exists"] is True and got["status"] == "final"
    assert "campaign_brief_update" in got["next_step"]


class _StagedStore:
    """The file store plus the campaign's stage, which only Postgres has."""

    def __init__(self, inner, stage):
        self._inner = inner
        self.stage = stage

    def __getattr__(self, name):
        return getattr(self._inner, name)

    async def campaign_stage(self, campaign_id):
        return self.stage


def test_brief_get_says_whether_the_user_confirmed_the_brief(plugin, monkeypatch):
    _call(plugin.handle_brief_create, _create_args(plugin))
    original = plugin._select_store
    staged = {"stage": "draft"}
    monkeypatch.setattr(
        plugin,
        "_select_store",
        lambda cid, kw: _StagedStore(original(cid, kw), staged["stage"]),
    )

    reviewing = _call(plugin.handle_brief_get, {})
    assert reviewing["confirmed"] is False
    assert reviewing["next_step"] == plugin._REVIEWING
    for step in ("signup_form_write", "campaign_brief_ready", "search_own_creators"):
        assert step in reviewing["next_step"]

    staged["stage"] = "recruiting"
    confirmed = _call(plugin.handle_brief_get, {})
    assert confirmed["confirmed"] is True
    assert confirmed["next_step"] == plugin._EXISTS


def _field(form, group_key, field_id):
    group = next(g for g in form["groups"] if g["key"] == group_key)
    return next(f for f in group["fields"] if f["id"] == field_id)


def test_create_publishes_readonly_form_and_update_refreshes_it(plugin):
    _call(plugin.handle_brief_create, _create_args(plugin))
    campaign_id = plugin.brief_mod.normalize_campaign_id(None, "sess-abc123")
    store = plugin._select_store(campaign_id, {})
    raw = asyncio.run(store.load(campaign_id))
    form = raw["form"]
    assert form["mode"] == "readonly" and form["revision"] == 1
    assert _field(form, "campaign", "budget")["value"] == "$3,000"
    assert _field(form, "creator", "creator_tier")["value"].startswith("마이크로")

    _call(plugin.handle_brief_update, {"fields": {"budget": "$2,000"}})
    raw = asyncio.run(store.load(campaign_id))
    form = raw["form"]
    assert form["revision"] == 2
    assert _field(form, "campaign", "budget")["value"] == "$2,000"


def test_create_twice_is_refused(plugin):
    _call(plugin.handle_brief_create, _create_args(plugin))
    again = _call(plugin.handle_brief_create, _create_args(plugin, fields={**FACTS, "budget": "$9"}))
    assert again["error"] == "brief_exists"
    assert _call(plugin.handle_brief_get, {})["fields"]["budget"] == "$3,000"


def test_create_accepts_comma_strings_and_unknown_fields(plugin):
    fields = {**FACTS, "creator_count": "5, 6", "hashtag_plan": "#run"}
    out = _call(plugin.handle_brief_create, _create_args(plugin, fields=fields))
    assert out["created"] is True
    assert out["fields"]["creator_count"] == "5, 6"
    assert out["unknown_fields"] == ["hashtag_plan"]
    assert out["fields"]["hashtag_plan"] == "#run"


def test_create_forces_the_product_fixed_platform(plugin):
    """Whatever the CM says, a brief runs on TikTok — sourcing has no other."""
    out = _call(
        plugin.handle_brief_create,
        _create_args(plugin, fields={**FACTS, "platforms": "Instagram, YouTube"}),
    )
    assert out["created"] is True
    assert out["fields"]["platforms"] == ["tiktok"]

    edited = _call(plugin.handle_brief_update, {"fields": {"platforms": ["instagram"]}})
    assert "platforms" in edited["refused"]
    assert _call(plugin.handle_brief_get, {})["fields"]["platforms"] == ["tiktok"]


def test_create_argument_shape_errors(plugin):
    assert "`fields` must be" in _call(plugin.handle_brief_create, {"fields": "x", "criteria": {}})["error"]
    assert "`criteria` must be" in _call(plugin.handle_brief_create, {"fields": {}, "criteria": []})["error"]


# --- update (after creation) ------------------------------------------------------------


def test_update_edits_bump_version_and_stay_final(plugin):
    _call(plugin.handle_brief_create, _create_args(plugin))
    out = _call(
        plugin.handle_brief_update,
        {"fields": {"budget": "$2,000"}, "criteria": {"topics": {"hashtags": ["클린뷰티"]}}},
    )
    assert out["changed"] == ["budget"] and out["criteria_changed"] == ["topics"]
    assert out["version"] == 2 and out["status"] == "final" and out["finalized_version"] == 1
    assert out["sources"]["budget"] == "user"
    assert out["criteria"]["topics"]["display"] == "#클린뷰티"
    assert "search_own_creators" in out["next_step"]


def test_update_echo_keeps_sources_and_version(plugin):
    _call(plugin.handle_brief_create, _create_args(plugin))
    out = _call(
        plugin.handle_brief_update,
        {"fields": dict(FACTS), "criteria": {"market": {"countries": ["South Korea"]}}},
    )
    assert out["changed"] == [] and out["criteria_changed"] == []
    assert out["version"] == 1
    assert out["sources"]["brand"] == "site"  # echo did not erase the site badge


def test_update_unset_resets_criteria_to_none_and_refuses_required_facts(plugin):
    _call(plugin.handle_brief_create, _create_args(plugin))
    _call(plugin.handle_brief_update, {"criteria": {"reach": {"views_min": 5000}}})
    # `topics` is an exploration axis and cannot be cleared; `reach` resets to
    # the tier's views floor rather than "제한 없음".
    out = _call(plugin.handle_brief_update, {"unset": ["reach", "topics", "budget", "notes"]})
    assert out["cleared"] == ["reach"]
    assert set(out["refused"]) == {"topics", "budget"}
    assert out["criteria"]["reach"]["params"] == {"views_min": 1000}
    assert out["criteria"]["reach"]["display"] == "평균 조회 1천+"
    assert out["criteria"]["topics"]["params"] == {"hashtags": ["비건뷰티", "립케어"]}
    assert out["fields"]["budget"] == "$3,000"
    assert "cannot be cleared" in out["next_step"]
    # blanking a required fact via fields is refused the same way
    blank = _call(plugin.handle_brief_update, {"fields": {"brand": ""}})
    assert blank["refused"] == ["brand"] and blank["fields"]["brand"] == "Melixir"


def test_update_reports_invalid_criteria_and_keeps_valid_ones(plugin):
    _call(plugin.handle_brief_create, _create_args(plugin))
    out = _call(
        plugin.handle_brief_update,
        {"criteria": {"creator_tier": {"tier": "huge"}, "reach": {"views_min": 5000}}},
    )
    assert out["invalid_criteria"][0]["field"] == "creator_tier"
    assert out["criteria_changed"] == ["reach"]
    assert out["criteria"]["creator_tier"]["params"] == {"tier": "micro"}
    assert "NOT saved" in out["next_step"]


def test_update_nothing_to_do(plugin):
    _call(plugin.handle_brief_create, _create_args(plugin))
    assert _call(plugin.handle_brief_update, {})["error"].startswith("Nothing to update")


# --- ids / storage ------------------------------------------------------------------------


def test_explicit_campaign_id_isolates_briefs(plugin):
    _call(plugin.handle_brief_create, _create_args(plugin, campaign_id="camp-a"))
    _call(plugin.handle_brief_create, _create_args(plugin, fields={**FACTS, "brand": "B"}, campaign_id="camp-b"))
    a = _call(plugin.handle_brief_get, {"campaign_id": "camp-a", "list_all": True})
    assert a["fields"]["brand"] == "Melixir"
    assert set(a["all_campaigns"]) == {"camp-a", "camp-b"}


def test_session_id_derives_stable_default_campaign(plugin):
    _call(plugin.handle_brief_create, _create_args(plugin), session_id="sess-xyz")
    same = _call(plugin.handle_brief_get, {}, session_id="sess-xyz")
    other = _call(plugin.handle_brief_get, {}, session_id="sess-other")
    assert same["fields"]["brand"] == "Melixir"
    assert other["exists"] is False


def test_legacy_draft_rows_count_as_no_brief(plugin):
    cid = plugin.brief_mod.normalize_campaign_id(None, "sess-abc123")
    plugin.brief_mod.save_brief({"campaign_id": cid, "status": "draft", "fields": {"brand": "Old"}, "criteria": {}})
    assert _call(plugin.handle_brief_get, {})["exists"] is False
    out = _call(plugin.handle_brief_create, _create_args(plugin))
    assert out["created"] is True  # create supersedes the stale draft


def test_project_columns_reads_criteria_display_and_ready(plugin):
    _call(plugin.handle_brief_create, _create_args(plugin))
    brief = plugin.brief_mod.load_brief(plugin.brief_mod.normalize_campaign_id(None, "sess-abc123"))
    cols = plugin.store_mod.project_columns(brief)
    assert cols["ready"] is True
    assert cols["target_audience"]["market"] == "South Korea"
    assert cols["platform_requirements"]["creator_tier"].startswith("마이크로")
    assert cols["budget"] == 3000.0
