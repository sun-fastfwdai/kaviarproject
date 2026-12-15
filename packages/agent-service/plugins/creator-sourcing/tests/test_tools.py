"""Unit tests for every creator-sourcing tool (plan §6), handlers called
directly against the in-memory store — no LLM, no network, no Postgres.

    cd packages/agent-service && .venv/bin/python -m pytest plugins/creator-sourcing -q
"""

from __future__ import annotations

import asyncio
import importlib.util
import io
import json
import sys
from pathlib import Path

import pytest

PLUGIN_DIR = Path(__file__).resolve().parent.parent


def _load_plugin():
    name = "creator_sourcing_under_test"
    if name in sys.modules:
        return sys.modules[name]
    spec = importlib.util.spec_from_file_location(name, PLUGIN_DIR / "__init__.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def final_brief(**over):
    """A finalized brief as the creator-campaign plugin stores it."""
    crit = {
        "market": {"countries": ["South Korea"]},
        "language": {"languages": ["ko"]},
        "gender": {"gender": "any"},
        "creator_tier": {"tier": "nano"},
        "account_type": {"type": "creator", "exclude_private": True},
        "creator_profile": {"text": "vegan beauty creators posting skincare routines"},
        "topics": {"hashtags": ["비건뷰티", "스킨케어"]},
        "activity": {"posts_per_week": 1},
        "excluded_accounts": {"handles": ["melixir_official"]},
    }
    crit.update(over.pop("criteria", {}))
    fields = {
        "brand": "Melixir",
        "product": "vegan serum",
        "budget": "$800",
        "platforms": ["instagram"],
        "deliverables": "1 reel",
        "timeline": "2026-11",
    }
    fields.update(over.pop("fields", {}))
    brief = {
        "campaign_id": "camp-1",
        "version": 1,
        "status": "final",
        "finalized_version": 1,
        "fields": fields,
        "criteria": {k: {"params": v, "display": str(v), "source": "user"} for k, v in crit.items()},
    }
    brief.update(over)
    return brief


@pytest.fixture(autouse=True)
def _isolated_hermes_home(tmp_path, monkeypatch):
    """Keep the brief fallback off the developer's real disk.

    With `brief_override` cleared these tools fall back to `load_brief`, which
    reads `$HERMES_HOME/campaigns`. Unset, that is the machine's own home, so
    a campaign left there by hand makes "no brief stored anywhere" find one.
    """
    monkeypatch.setenv("HERMES_HOME", str(tmp_path / "hermes"))


@pytest.fixture
def plugin():
    mod = _load_plugin()
    mod.store_mod.MemorySourcingStore.reset()
    mod.client_override = mod.ic_mod.MockSourcingClient()
    mod.extractor_override = None
    mod.fetch_opener = None
    mod.brief_override = final_brief()
    yield mod
    mod.client_override = None
    mod.extractor_override = None
    mod.fetch_opener = None
    mod.brief_override = None


def _call(plugin, handler, args, campaign_id="camp-1"):
    result = asyncio.run(handler(args, campaign_id=campaign_id, session_id="sess-1", ctx=None))
    return json.loads(result)


class _HtmlOpener:
    def __init__(self, html: bytes) -> None:
        self._html = html

    def __call__(self, request, timeout=None):
        class _Resp(io.BytesIO):
            status = 200

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        return _Resp(self._html)


SNAPSHOT = (
    b"<html><head><title>Melixir Vegan Skincare</title>"
    b"<meta name='description' content='Vegan skincare for sensitive skin'>"
    b"</head><body><p>Clean beauty, plant based serums for 20s.</p></body></html>"
)


def _store(plugin):
    return plugin.store_mod.MemorySourcingStore()


def seed(plugin, cid, specs):
    """specs: (handle, swipe, tags, followers, source?) tuples → pooled rows."""
    store = _store(plugin)

    async def run():
        for spec in specs:
            handle, swipe, tags, followers = spec[0], spec[1], spec[2], spec[3]
            source = spec[4] if len(spec) > 4 else "search:v1"
            lane = (
                plugin.store_mod.LANE_OUTREACH
                if str(source).startswith("lookalike:")
                else plugin.store_mod.LANE_SEED
            )
            row = plugin.store_mod.new_candidate(
                platform="instagram",
                handle=handle,
                source=source,
                lane=lane,
                status="pooled",
                followers=followers,
                engagement_rate=3.0,
                tags=list(tags),
            )
            await store.insert_candidates(cid, [row])
            if swipe in ("liked", "passed"):
                await store.set_swipe(cid, "instagram", handle, swipe)

    asyncio.run(run())
    return store


def set_session(plugin, cid, **patch):
    store = _store(plugin)

    async def run():
        session = await store.load_session(cid)
        if session is None:
            session = plugin._new_session(cid)
        session.update(patch)
        await store.save_session(cid, session)

    asyncio.run(run())


def get_session(plugin, cid):
    return asyncio.run(_store(plugin).load_session(cid))


def combos_of(plugin, cid="camp-1"):
    """The stored combinations of the latest filter version, keyed by combo key.

    Tool output deliberately never carries raw IC filters, so filter-level
    assertions read them back out of the session.
    """
    fv = get_session(plugin, cid)["filterHistory"][-1]
    return {c["key"]: c for c in fv["combos"]}


def combo_filters(plugin, key="c1", platform="instagram", cid="camp-1"):
    return combos_of(plugin, cid)[key]["filters"][platform]


# ---------------------------------------------------------------------------
# canonical handle / store invariants


def test_canonical_handle_variants(plugin):
    ch = plugin.store_mod.canonical_handle
    assert ch("@Jane.Doe ") == "jane.doe"
    assert ch("https://www.instagram.com/Jane.Doe/") == "jane.doe"
    assert ch("https://instagram.com/jane.doe?igsh=x") == "jane.doe"
    assert ch("JANE DOE") == "janedoe"


def test_insert_is_the_seen_set(plugin):
    store = _store(plugin)

    async def run():
        mk = plugin.store_mod.new_candidate
        first = await store.insert_candidates(
            "c", [mk(platform="instagram", handle="@Jane", source="s")]
        )
        second = await store.insert_candidates(
            "c",
            [
                mk(platform="instagram", handle="https://instagram.com/jane/", source="s2"),
                mk(platform="instagram", handle="other", source="s2"),
            ],
        )
        return first, second

    first, second = asyncio.run(run())
    assert len(first["added"]) == 1
    assert second["duplicates"] == 1 and len(second["added"]) == 1


# ---------------------------------------------------------------------------
# extract_brand_signals


def test_extract_brand_signals_from_snapshot(plugin):
    plugin.fetch_opener = _HtmlOpener(SNAPSHOT)

    async def stub(page):
        assert "plant based" in page["text"].lower() or page["hints"]["title"]
        return {
            "product": "vegan serum",
            "category": "beauty",
            "audience": "20s sensitive skin",
            "priceBand": "mid",
            "tone": "clean",
            "contentTypes": ["reels"],
            "assumptions": ["price band guessed from copy"],
        }

    plugin.extractor_override = stub
    out = _call(plugin, plugin.handle_extract_brand_signals, {"url": "https://melixir.com"})
    assert out["ok"] and out["signals"]["category"] == "beauty"
    assert out["assumptions"] == ["price band guessed from copy"]
    assert get_session(plugin, "camp-1")["brandSignals"]["product"] == "vegan serum"


def test_extract_brand_signals_heuristic_without_llm(plugin):
    plugin.fetch_opener = _HtmlOpener(SNAPSHOT)
    out = _call(plugin, plugin.handle_extract_brand_signals, {"url": "https://melixir.com"})
    assert out["ok"]
    assert out["signals"]["product"]  # taken from meta description
    assert out["assumptions"]  # everything flagged


def test_extract_brand_signals_fetch_failed(plugin):
    def dead_opener(request, timeout=None):
        raise OSError("connection refused")

    plugin.fetch_opener = dead_opener
    out = _call(plugin, plugin.handle_extract_brand_signals, {"url": "https://dead.example.com"})
    assert out["error"] == "fetch_failed" and "next_step" in out
    assert get_session(plugin, "camp-1") is None  # nothing saved


# ---------------------------------------------------------------------------
# generate_creator_filter


def test_generate_filter_refuses_until_brief_is_final(plugin):
    plugin.brief_override = final_brief(status="draft")
    out = _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 800})
    assert out["error"] == "brief_not_final" and out["brief_status"] == "draft"
    assert "campaign_brief_create" in out["next_step"]
    assert get_session(plugin, "camp-1") is None  # nothing saved

    plugin.brief_override = None  # no brief stored anywhere
    out = _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 800})
    assert out["error"] == "brief_not_final" and out["brief_status"] is None


def test_generate_filter_parses_brief_budget_when_omitted(plugin):
    out = _call(plugin, plugin.handle_generate_creator_filter, {})
    assert out["ok"]
    assert get_session(plugin, "camp-1")["budgetUsd"] == 800.0
    assert plugin.budget_usd_from_brief("1,400,000원") == 1000.0
    assert plugin.budget_usd_from_brief("$3k-5k") is None
    plugin.brief_override = final_brief(fields={"budget": "flexible"})
    plugin.store_mod.MemorySourcingStore.reset()
    assert _call(plugin, plugin.handle_generate_creator_filter, {})["error"] == "budget_required"


def test_generate_filter_maps_criteria_and_sets_target(plugin):
    out = _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 800})
    assert out["ok"]
    # brief tier nano: $800 / $100 = 8 partners; ceil(8 / 0.10) = 80
    assert out["target"]["tier"] == "nano"
    assert out["target"]["partnersNeeded"] == 8 and out["target"]["targetCandidates"] == 80
    fv = out["filter"]
    assert fv["version"] == 1 and fv["briefVersion"] == 1 and fv["platforms"] == ["instagram"]
    # Two hashtags in the brief → one combination each, searched separately.
    assert out["comboCount"] == 2
    assert {c["label"] for c in out["combos"]} == {"#비건뷰티", "#스킨케어"}
    ig = combo_filters(plugin)
    plugin.filters_mod.validate_filters("instagram", ig)
    assert ig["location"] == ["South Korea"]
    assert ig["profile_language"] == ["ko"]
    assert "gender" not in ig  # any → no filter
    assert ig["number_of_followers"] == {"min": 1_000, "max": 10_000}
    assert ig["type"] == "creator" and ig["exclude_private_profile"] is True
    assert ig["ai_search"].startswith("vegan beauty")
    assert ig["hashtags"] == ["비건뷰티"]  # one per combo, not both ANDed
    assert combo_filters(plugin, "c2")["hashtags"] == ["스킨케어"]
    assert ig["last_post"] == "90" and ig["engagement_percent"] == {"min": 1.0}
    assert ig["follower_growth"] == {"growth_percentage": 0, "time_range_months": 3}
    assert ig["average_views_for_reels"] == {"min": 200.0}
    assert ig["exclude_handles"] == ["melixir_official"]
    assert ig["exclude_default_list"] is True  # internal hygiene
    # decisions explain every mapped criterion in user language, no internals
    crits = {d["criterion"] for d in out["decisions"]}
    assert {"market", "creator_tier", "excluded_accounts", "combo"} <= crits
    assert "internal" not in crits
    # no raw IC filters and no filter key names in what the CM sees
    assert "hashtags" not in json.dumps(out)
    assert "filter key" in out["next_step"]


class _DictionaryClient(_load_plugin().ic_mod.MockSourcingClient):
    """Mock search, but locations come from a small fixed dictionary like IC's."""

    ENTRIES = [
        "Los Angeles, California, United States",
        "New York, New York, United States",
        "New York, United States",
        "United States",
    ]

    async def locations(self, platform, search):
        self.calls.append({"op": "locations", "platform": platform, "search": search})
        needle = search.split(",")[0].strip().lower()
        return [e for e in self.ENTRIES if e.lower().startswith(needle)]


def test_generate_filter_resolves_market_places_and_ors_them(plugin):
    plugin.client_override = _DictionaryClient()
    plugin.brief_override = final_brief(
        criteria={"market": {"locations": ["Los Angeles", "New York", "Atlantis"]}}
    )
    out = _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 800})
    assert out["ok"]
    assert combo_filters(plugin)["location"] == [
        "Los Angeles, California, United States",
        "New York, United States",
    ]
    assert out["adjustments"] == ["지역 'Atlantis'은(는) 검색 지역 목록에 없어 제외"]


def test_generate_filter_keeps_brief_places_when_none_resolve(plugin):
    plugin.client_override = _DictionaryClient()
    plugin.brief_override = final_brief(criteria={"market": {"locations": ["Atlantis"]}})
    out = _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 800})
    assert combo_filters(plugin)["location"] == ["Atlantis"]
    assert out["adjustments"] == ["지역 Atlantis을(를) 검색 지역 목록에서 찾지 못함"]


def test_an_old_brief_with_an_open_axis_is_sent_back_for_keywords(plugin):
    # Briefs written before the axes were required can carry 제한 없음 there.
    # Searching on them would drop combinations, so re-validation refuses.
    plugin.brief_override = final_brief(criteria={"bio_keywords": {"none": True}})
    out = _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 800})
    assert out["error"] == "invalid_criteria"
    assert "제한 없음" in out["invalid"]["bio_keywords"]
    assert "campaign_brief_update" in out["next_step"]
    assert get_session(plugin, "camp-1") is None  # nothing saved


def test_generate_filter_tiktok_gets_platform_specific_keys(plugin):
    plugin.brief_override = final_brief(
        fields={"platforms": ["instagram", "tiktok"]},
        criteria={"content_keywords": {"keywords": ["루틴"]}, "reach": {"views_min": 5000}},
    )
    _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 800})
    ig, tt = combo_filters(plugin, "c1", "instagram"), combo_filters(plugin, "c1", "tiktok")
    assert ig["keywords_in_captions"] == ["루틴"] and tt["video_description"] == ["루틴"]
    assert "average_views_for_reels" in ig and "average_views" in tt
    for combo in combos_of(plugin).values():
        for platform, filters in combo["filters"].items():
            plugin.filters_mod.validate_filters(platform, filters)


def test_generate_filter_identical_is_refused_until_something_changes(plugin):
    first = _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 800})
    assert first["ok"] and first["filter"]["version"] == 1
    again = _call(plugin, plugin.handle_generate_creator_filter, {})
    assert again["error"] == "identical_filter" and again["filter_version"] == 1
    assert again["searches_remaining"] == 2 and "search_creators" in again["next_step"]

    # both pages used → the hint switches to "swipe or edit the brief"
    _call(plugin, plugin.handle_search_creators, {"limit": 5})
    _call(plugin, plugin.handle_search_creators, {"limit": 5})
    spent = _call(plugin, plugin.handle_generate_creator_filter, {})
    assert spent["error"] == "identical_filter" and spent["searches_remaining"] == 0
    assert "campaign_brief_update" in spent["next_step"]

    # brief edit → new version
    plugin.brief_override = final_brief(version=2, criteria={"topics": {"hashtags": ["클린뷰티"]}})
    edited = _call(plugin, plugin.handle_generate_creator_filter, {})
    assert edited["ok"] and edited["filter"]["version"] == 2 and edited["filter"]["briefVersion"] == 2
    assert combo_filters(plugin)["hashtags"] == ["클린뷰티"]


def test_generate_filter_applies_feedback(plugin):
    set_session(
        plugin,
        "camp-1",
        budgetUsd=800.0,
        tier="nano",
        partnersNeeded=8,
        targetCandidates=80,
        lastFeedback={
            "likedTags": ["beauty"],
            "passedTags": ["dance"],
            "likedFollowerBand": [3_000, 9_000],
        },
        filterHistory=[{"version": 1, "briefVersion": 1, "platforms": ["instagram"], "combos": [], "mapped": {}, "searches": 2}],
    )
    out = _call(plugin, plugin.handle_generate_creator_filter, {})
    ig = combo_filters(plugin)
    assert ig["number_of_followers"] == {"min": 3_000, "max": 9_000}
    assert "dance" in ig["exclude_keywords_in_bio"]
    # The liked tag becomes its own bio axis value: 1 liked tag × 2 hashtags = 2
    # combos, each pinning "beauty" — never ANDed onto every combo at once.
    assert {c["axes"].get("bio_keywords") for c in combos_of(plugin).values()} == {"beauty"}
    assert ig["keywords_in_bio"] == ["beauty"]
    assert out["filter"]["version"] == 2
    assert any(d["source"] == "feedback" for d in out["decisions"])


def test_generate_filter_brief_tier_wins_over_budget_tier(plugin):
    # $100k would pick a bigger tier from budget alone; the brief says nano.
    out = _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 100_000})
    assert out["target"]["tier"] == "nano"
    assert combo_filters(plugin)["number_of_followers"] == {"min": 1_000, "max": 10_000}
    # explicit override still works for the target math
    plugin.store_mod.MemorySourcingStore.reset()
    forced = _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 100_000, "tier": "micro"})
    assert forced["target"]["tier"] == "micro"


def test_empty_combos_are_dropped_and_the_rest_still_ship(plugin):
    # First hashtag finds nobody, second finds plenty → search only the second.
    plugin.client_override = plugin.ic_mod.MockSourcingClient(counts=[0, 400])
    out = _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 800})
    assert out["ok"] and out["comboCount"] == 1
    assert out["combos"][0]["label"] == "#스킨케어"
    assert combo_filters(plugin, "c2")["hashtags"] == ["스킨케어"]
    assert "c1" not in combos_of(plugin)


def test_all_combos_empty_drops_the_axis_before_giving_up(plugin):
    # Both hashtag combos are empty; dropping the hashtag axis leaves the base,
    # which does have creators — so we search that instead of failing.
    plugin.client_override = plugin.ic_mod.MockSourcingClient(counts=[0, 0, 900])
    out = _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 800})
    assert out["ok"] and out["comboCount"] == 1
    assert out["combos"][0]["label"] == "기본 필터"
    assert "주제 · 해시태그 조건 해제" in out["adjustments"]
    ig = combo_filters(plugin)
    assert "hashtags" not in ig
    # Locked floors and the market survive the whole exploration.
    assert ig["location"] == ["South Korea"] and ig["type"] == "creator"
    assert ig["engagement_percent"] == {"min": 1.0} and ig["last_post"] == "90"
    assert ig["audience"]["credibility"] == "normal"


def test_a_combo_below_the_floor_is_not_worth_searching(plugin):
    plugin.client_override = plugin.ic_mod.MockSourcingClient(
        counts=[plugin.criteria_mod.MIN_COMBO_POOL - 1, 400]
    )
    out = _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 800})
    assert [c["label"] for c in out["combos"]] == ["#스킨케어"]


def test_legacy_brief_with_invalid_criteria_is_refused(plugin):
    # A brief created before current rules (Korean ai_search, placeholder
    # handle) must be fixed via campaign_brief_update before any search.
    plugin.brief_override = final_brief(
        criteria={
            "creator_profile": {"text": "AI와 창업 관련 주제를 다루는 크리에이터"},
            "excluded_accounts": {"handles": ["브랜드의 공식 계정"]},
        }
    )
    out = _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 800})
    assert out["error"] == "invalid_criteria"
    assert set(out["invalid"]) == {"creator_profile", "excluded_accounts"}
    assert "campaign_brief_update" in out["next_step"]
    session = get_session(plugin, "camp-1")
    assert session is None or session["filterHistory"] == []  # nothing stored


def test_small_pool_ships_with_a_warning(plugin):
    # Everything survives the floor but nothing reaches MIN_POOL → the filter
    # ships and the CM is told to expect a thin batch.
    plugin.client_override = plugin.ic_mod.MockSourcingClient(counts=[20, 30])
    out = _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 800})
    assert out["ok"] and out["warning"] == "pool_small"
    assert "campaign_brief_update" in out["next_step"]
    ig = combo_filters(plugin)
    assert ig["engagement_percent"] == {"min": 1.0}
    assert ig["audience"]["credibility"] == "normal"


def test_probe_all_zero_refuses_with_empty_pool(plugin):
    # Nothing anywhere, even after dropping the axis (e.g. a bad text
    # criterion) → refuse instead of storing a version and burning a search.
    plugin.client_override = plugin.ic_mod.MockSourcingClient(counts=[0] * 40)
    out = _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 800})
    assert out["error"] == "empty_pool"
    assert "campaign_brief_update" in out["next_step"]
    assert get_session(plugin, "camp-1")["filterHistory"] == []  # nothing stored
    # and search still refuses because no filter version exists
    assert _call(plugin, plugin.handle_search_creators, {})["error"] == "no_filter_yet"


def test_probe_unavailable_keeps_every_combo(plugin):
    # A count outage must not be read as "empty" — search all combos anyway.
    plugin.client_override = plugin.ic_mod.MockSourcingClient(
        counts=[plugin.ic_mod.ICError(500, "down")] * 4
    )
    out = _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 800})
    assert out["ok"] and out["adjustments"] == []
    assert out["comboCount"] == 2 and all(c["pool"] is None for c in out["combos"])
    assert combo_filters(plugin)["hashtags"] == ["비건뷰티"]


# ---------------------------------------------------------------------------
# search_creators


def _fixture_creators(n, prefix="cr", followers=5_000):
    return [
        {
            "handle": f"{prefix}_{i:02d}",
            "full_name": f"Creator {i}",
            "followers": followers + i,
            "engagement_rate": 3.5,
            "tags": ["beauty"],
        }
        for i in range(n)
    ]


def test_search_refuses_without_filter(plugin):
    out = _call(plugin, plugin.handle_search_creators, {})
    assert out["error"] == "no_filter_yet"


def test_search_covers_every_combo_and_tags_the_source(plugin):
    # 3 of combo c1's results are already seen; the batch spans both combos so
    # the user's likes say which hashtag works.
    seed(plugin, "camp-1", [(f"a_{i:02d}", "pending", ["beauty"], 5_000) for i in range(3)])
    plugin.client_override = plugin.ic_mod.MockSourcingClient(
        script=[_fixture_creators(4, prefix="a"), _fixture_creators(4, prefix="b")]
    )
    _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 800})
    out = _call(plugin, plugin.handle_search_creators, {})
    assert out["added"] == 5 and out["duplicates"] == 3
    assert [c["fetched"] for c in out["perCombo"]] == [4, 4]
    assert {c["key"] for c in out["perCombo"]} == {"c1", "c2"}
    rows = asyncio.run(_store(plugin).fetch_candidates("camp-1", lane=plugin.store_mod.LANE_SEED))
    sources = {r["source"] for r in rows if r["handle"].startswith("b_")}
    assert sources == {"search:v1:c2"}
    # summary has no raw payload
    assert all(set(c) == {"handle", "platform", "followers", "er", "tags"} for c in out["candidates"])
    assert "payload" not in json.dumps(out)
    session = get_session(plugin, "camp-1")
    assert session["filterHistory"][-1]["searches"] == 1
    assert session["creditsUsed"] == pytest.approx(0.08)


def test_search_asks_each_combo_for_its_own_next_page(plugin):
    _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 800})
    _call(plugin, plugin.handle_search_creators, {})
    _call(plugin, plugin.handle_search_creators, {})
    pages = [c["page"] for c in plugin.client_override.calls if c["op"] == "search"]
    assert pages == [0, 0, 1, 1]  # two combos, page 0 then page 1
    assert all(c["searches"] == 2 for c in combos_of(plugin).values())


def test_search_capped_per_filter_version(plugin):
    _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 800})
    _call(plugin, plugin.handle_search_creators, {"limit": 5})
    _call(plugin, plugin.handle_search_creators, {"limit": 5})
    out = _call(plugin, plugin.handle_search_creators, {"limit": 5})
    assert out["error"] == "search_limit_reached"


def test_a_combo_nobody_likes_is_dropped_from_the_next_batch(plugin):
    _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 800})
    _call(plugin, plugin.handle_search_creators, {})
    rows = asyncio.run(_store(plugin).fetch_candidates("camp-1", lane=plugin.store_mod.LANE_SEED))
    store = _store(plugin)
    for row in rows:
        combo = row["source"].rsplit(":", 1)[-1]
        asyncio.run(store.set_swipe("camp-1", "instagram", row["handle"], "passed" if combo == "c1" else "liked"))
    _call(plugin, plugin.handle_process_swipe_feedback, {})
    combos = combos_of(plugin)
    assert combos["c1"]["likeRate"] == 0.0 and combos["c2"]["likeRate"] == 1.0
    assert [c["key"] for c in plugin._active_combos(get_session(plugin, "camp-1")["filterHistory"][-1])] == ["c2"]


def test_search_surfaces_ic_error(plugin):
    plugin.client_override = plugin.ic_mod.MockSourcingClient(
        script=[plugin.ic_mod.ICError(422, "bad filter shape")]
    )
    _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 800})
    out = _call(plugin, plugin.handle_search_creators, {})
    assert out["error"] == "ic_error 422" and "bad filter shape" in out["reason"]


def test_search_empty_results(plugin):
    plugin.client_override = plugin.ic_mod.MockSourcingClient(script=[[], []])
    _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 800})
    out = _call(plugin, plugin.handle_search_creators, {})
    assert out["ok"] and out["added"] == 0 and out["candidates"] == []


def test_hitting_the_seed_target_does_not_block_more_swiping(plugin):
    # 5 likes is "deep enough", not "stop" — the cap is 20.
    seed(plugin, "camp-1", [(h, "liked", [], 5_000) for h in ("a", "b", "c", "d", "e")])
    _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 800})
    out = _call(plugin, plugin.handle_search_creators, {})
    assert out["ok"] and out["pool"]["seedTargetMet"] is True and out["pool"]["seedFull"] is False


def test_search_refuses_at_the_seed_cap(plugin):
    seed(plugin, "camp-1", [(f"s{i}", "liked", [], 5_000) for i in range(plugin.funnel_mod.SEED_POOL_MAX)])
    _call(plugin, plugin.handle_generate_creator_filter, {"budget_usd": 800})
    out = _call(plugin, plugin.handle_search_creators, {})
    assert out["error"] == "seed_pool_full"
    assert out["pool"]["seedFull"] is True and out["pool"]["seedMax"] == 20
    assert "generate_lookalikes" in out["next_step"]


def test_feedback_at_the_cap_points_to_lookalike(plugin):
    seed(plugin, "camp-1", [(f"s{i}", "liked", [], 5_000) for i in range(plugin.funnel_mod.SEED_POOL_MAX)])
    out = _call(plugin, plugin.handle_process_swipe_feedback, {})
    assert out["pool"]["seedFull"] is True
    assert "generate_lookalikes" in out["next_step"]
    assert "Do NOT call generate_creator_filter" in out["next_step"]


# ---------------------------------------------------------------------------
# process_swipe_feedback


def test_feedback_aggregates_and_marks_processed(plugin):
    seed(
        plugin,
        "camp-1",
        [
            ("like_a", "liked", ["beauty", "review"], 5_000),
            ("like_b", "liked", ["beauty"], 8_000),
            ("pass_a", "passed", ["dance"], 50_000),
            ("pass_b", "passed", ["dance", "music"], 60_000),
            ("pass_c", "passed", ["fitness"], 70_000),
            ("still_pending", "pending", ["beauty"], 6_000),
        ],
    )
    set_session(plugin, "camp-1", filterHistory=[{"version": 1, "platforms": ["instagram"], "combos": [], "searches": 1, "likeRate": None}])
    out = _call(plugin, plugin.handle_process_swipe_feedback, {})
    assert out["newLikes"] == 2 and out["newPasses"] == 3
    assert "tag:beauty" in out["likedTraits"] and "tag:dance" in out["passedTraits"]
    assert out["filterLikeRate"] == {"v1": 0.4}
    session = get_session(plugin, "camp-1")
    assert session["lastFeedback"]["likedTags"][0] == "beauty"
    assert session["lastFeedback"]["likedFollowerBand"] == [5_000, 8_001]
    assert session["filterHistory"][0]["likeRate"] == 0.4

    # second call: everything processed, duplicate like not double counted
    out2 = _call(plugin, plugin.handle_process_swipe_feedback, {})
    assert out2["newLikes"] == 0 and out2["newPasses"] == 0
    assert out2["pool"]["liked"] == 2  # seeds accumulated once


def test_feedback_no_swipes_yet(plugin):
    out = _call(plugin, plugin.handle_process_swipe_feedback, {})
    assert out["ok"] and out["newLikes"] == 0 and "next_step" in out


# ---------------------------------------------------------------------------
# generate_lookalikes


def test_lookalikes_refuse_an_empty_seed_pool(plugin):
    out = _call(plugin, plugin.handle_generate_lookalikes, {})
    assert out["error"] == "seed_pool_too_small" and out["liked"] == 0
    assert out["minimum"] == plugin.funnel_mod.MIN_SEED_POOL


def test_lookalike_batch_is_twenty_split_across_every_liked_seed(plugin):
    seed(plugin, "camp-1", [(h, "liked", [], 5_000) for h in ("a", "b", "c")])
    set_session(plugin, "camp-1", budgetUsd=800.0, tier="nano", partnersNeeded=8, targetCandidates=80)
    out = _call(plugin, plugin.handle_generate_lookalikes, {})
    assert out["ok"]
    # 20 across 3 seeds → 7/7/6, and every seed is used.
    requested = {s["seed"]: s["requested"] for s in out["perSeed"]}
    assert requested == {"a": 7, "b": 7, "c": 6}
    assert sum(requested.values()) == plugin.funnel_mod.LOOKALIKE_BATCH
    # They land in the final table straight away — no promote step.
    rows = asyncio.run(_store(plugin).fetch_candidates("camp-1", lane=plugin.store_mod.LANE_OUTREACH))
    assert rows and all(r["status"] == "pooled" for r in rows)
    assert out["pool"]["candidates"] == len(rows)
    assert get_session(plugin, "camp-1")["lookalikeRounds"] == 1


def test_a_single_seed_takes_the_whole_batch(plugin):
    seed(plugin, "camp-1", [("a", "liked", [], 5_000)])
    set_session(plugin, "camp-1", targetCandidates=80)
    out = _call(plugin, plugin.handle_generate_lookalikes, {})
    assert [s["requested"] for s in out["perSeed"]] == [plugin.funnel_mod.LOOKALIKE_BATCH]


def test_more_seeds_than_the_batch_rotate_across_rounds(plugin):
    handles = [f"s{i:02d}" for i in range(25)]
    seed(plugin, "camp-1", [(h, "liked", [], 5_000 + i) for i, h in enumerate(handles)])
    set_session(plugin, "camp-1", targetCandidates=80)
    first = _call(plugin, plugin.handle_generate_lookalikes, {})
    second = _call(plugin, plugin.handle_generate_lookalikes, {})
    used_first = [s["seed"] for s in first["perSeed"]]
    used_second = [s["seed"] for s in second["perSeed"]]
    assert len(used_first) == len(used_second) == plugin.funnel_mod.LOOKALIKE_BATCH
    assert used_first == handles[:20] and used_second == handles[1:21]
    # every seed gets exactly one creator when there are more seeds than slots
    assert all(s["requested"] == 1 for s in first["perSeed"])


def test_lookalikes_survive_one_seed_failing(plugin):
    seed(plugin, "camp-1", [("a", "liked", [], 5_000), ("b", "liked", [], 6_000)])
    set_session(plugin, "camp-1", targetCandidates=80)
    plugin.client_override = plugin.ic_mod.MockSourcingClient(
        script=[_fixture_creators(10, prefix="a_alike"), plugin.ic_mod.ICError(500, "similar blew up")]
    )
    out = _call(plugin, plugin.handle_generate_lookalikes, {})
    by_seed = {s["seed"]: s for s in out["perSeed"]}
    assert out["ok"] and out["added"] == 10
    assert by_seed["a"]["staged"] == 10
    assert "ic_error 500" in by_seed["b"]["error"]
    rows = asyncio.run(_store(plugin).fetch_candidates("camp-1", lane=plugin.store_mod.LANE_OUTREACH))
    assert {r["source"] for r in rows} == {"lookalike:a"}


def test_repeat_rounds_never_resurface_the_same_creator(plugin):
    seed(plugin, "camp-1", [("jane.doe", "liked", [], 5_000)])
    store = _store(plugin)

    async def stage(handle):
        mk = plugin.store_mod.new_candidate
        return await store.insert_candidates(
            "camp-1",
            [mk(platform="instagram", handle=handle, source="lookalike:jane.doe", lane=plugin.store_mod.LANE_OUTREACH)],
        )

    # spelling variants of an already-seen handle are duplicates at insert
    assert asyncio.run(stage("@Jane.Doe"))["duplicates"] == 1
    assert asyncio.run(stage("https://instagram.com/JANE.DOE/"))["duplicates"] == 1
    assert len(asyncio.run(stage("fresh_face"))["added"]) == 1
    assert asyncio.run(stage("Fresh_Face"))["duplicates"] == 1

    set_session(plugin, "camp-1", targetCandidates=10)
    first = _call(plugin, plugin.handle_generate_lookalikes, {})
    second = _call(plugin, plugin.handle_generate_lookalikes, {})
    # IC Similar is a fixed ranking, so round 2 asks the same seed for its next
    # page — otherwise it would only refetch what round 1 already pooled.
    assert [s["page"] for s in first["perSeed"]] == [0]
    assert [s["page"] for s in second["perSeed"]] == [1]
    assert first["added"] > 0 and second["added"] > 0
    rows = asyncio.run(store.fetch_candidates("camp-1", lane=plugin.store_mod.LANE_OUTREACH))
    handles = [r["canonical_handle"] for r in rows]
    assert len(handles) == len(set(handles))


# ---------------------------------------------------------------------------
# enrich_creator_emails


def test_enrich_classifies_and_retries_failed_once(plugin):
    seed(
        plugin,
        "camp-1",
        [
            ("found_1", "pending", [], 5_000, "lookalike:seed"),
            ("missing_1", "pending", [], 6_000, "lookalike:seed"),
            ("fail_1", "pending", [], 7_000, "lookalike:seed"),
        ],
    )
    set_session(plugin, "camp-1", targetCandidates=10)
    plugin.client_override = plugin.ic_mod.MockSourcingClient(
        script=[
            {"email": "found_1@x.com"},
            {"email": None},
            plugin.ic_mod.ICError(500, "enrich down"),
        ]
    )
    out = _call(plugin, plugin.handle_enrich_creator_emails, {})
    assert (out["found"], out["missing"], out["failed"]) == (1, 1, 1)
    assert out["observedEmailRate"] == 0.5
    # Email is reported but never counts towards the target.
    assert out["pool"]["withEmail"] == 1
    assert out["pool"]["selected"] == 0 and out["pool"]["shortfall"] == 10

    # retry round: the failed row is retried exactly once, then never again
    plugin.client_override = plugin.ic_mod.MockSourcingClient(
        script=[plugin.ic_mod.ICError(500, "still down")]
    )
    out2 = _call(plugin, plugin.handle_enrich_creator_emails, {})
    assert out2["missing"] == 1  # second failure → missing, retries stop
    plugin.client_override = plugin.ic_mod.MockSourcingClient()
    out3 = _call(plugin, plugin.handle_enrich_creator_emails, {})
    assert (out3["found"], out3["missing"], out3["failed"]) == (0, 0, 0)


def test_enrich_skips_passed_creators(plugin):
    seed(plugin, "camp-1", [("rejected", "passed", [], 5_000, "lookalike:seed")])
    set_session(plugin, "camp-1", targetCandidates=10)
    out = _call(plugin, plugin.handle_enrich_creator_emails, {})
    assert (out["found"], out["missing"], out["failed"]) == (0, 0, 0)


def test_require_email_passes_a_lookalike_with_no_email(plugin, monkeypatch):
    """A lookalike enriched to no email cannot be contacted, so require_email
    drops it from selection instead of leaving it on the board."""
    monkeypatch.setenv("SOURCING_REQUIRE_EMAIL", "1")
    seed(
        plugin,
        "camp-1",
        [
            ("has_email", "pending", [], 5_000, "lookalike:seed"),
            ("no_email", "pending", [], 6_000, "lookalike:seed"),
        ],
    )
    set_session(plugin, "camp-1", targetCandidates=10)
    plugin.client_override = plugin.ic_mod.MockSourcingClient(
        script=[{"email": "has_email@x.com"}, {"email": None}]
    )
    out = _call(plugin, plugin.handle_enrich_creator_emails, {})
    assert (out["found"], out["missing"]) == (1, 1)
    rows = {
        r["handle"]: r
        for r in asyncio.run(_store(plugin).fetch_candidates("camp-1", lane=plugin.store_mod.LANE_OUTREACH))
    }
    assert rows["no_email"]["swipe"] == "passed"
    assert rows["has_email"]["swipe"] == "pending"
    # Only the emailable creator is still a candidate.
    assert out["pool"]["candidates"] == 1
    assert out["pool"]["withEmail"] == 1


def test_require_email_off_keeps_an_email_less_lookalike(plugin, monkeypatch):
    monkeypatch.setenv("SOURCING_REQUIRE_EMAIL", "0")
    seed(plugin, "camp-1", [("no_email", "pending", [], 6_000, "lookalike:seed")])
    set_session(plugin, "camp-1", targetCandidates=10)
    plugin.client_override = plugin.ic_mod.MockSourcingClient(script=[{"email": None}])
    out = _call(plugin, plugin.handle_enrich_creator_emails, {})
    assert out["missing"] == 1
    rows = asyncio.run(_store(plugin).fetch_candidates("camp-1", lane=plugin.store_mod.LANE_OUTREACH))
    assert rows[0]["swipe"] == "pending"
    assert out["pool"]["candidates"] == 1


# ---------------------------------------------------------------------------
# calculate_top_up


def test_top_up_counts_selected_candidates_not_emails(plugin):
    seed(
        plugin,
        "camp-1",
        [
            ("a", "liked", [], 5_000),
            ("picked", "liked", [], 5_000, "lookalike:a"),
            ("rejected", "passed", [], 6_000, "lookalike:a"),
            ("unreviewed", "pending", [], 7_000, "lookalike:a"),
        ],
    )
    set_session(plugin, "camp-1", budgetUsd=800.0, tier="nano", partnersNeeded=8, targetCandidates=10)
    out = _call(plugin, plugin.handle_calculate_top_up, {})
    assert out["done"] is False
    # 1 selected of 10 — no email anywhere, and it does not matter.
    assert out["pool"]["selected"] == 1 and out["pool"]["shortfall"] == 9
    assert out["pool"]["candidates"] == 2  # passed rows leave the table
    assert out["pool"]["withEmail"] == 0
    assert "unreviewed" in out["next_step"]
    assert get_session(plugin, "camp-1")["status"] == "expanding"


def test_top_up_asks_for_another_batch_once_the_table_is_reviewed(plugin):
    seed(
        plugin,
        "camp-1",
        [("a", "liked", [], 5_000), ("picked", "liked", [], 5_000, "lookalike:a")],
    )
    set_session(plugin, "camp-1", targetCandidates=41)
    out = _call(plugin, plugin.handle_calculate_top_up, {})
    assert out["roundsNeeded"] == 2  # ceil(40 / 20)
    assert "generate_lookalikes" in out["next_step"]


def test_top_up_done_transition(plugin):
    seed(
        plugin,
        "camp-1",
        [
            ("a", "liked", [], 5_000),
            ("out_a", "liked", [], 5_000, "lookalike:a"),
            ("out_b", "liked", [], 6_000, "lookalike:a"),
        ],
    )
    set_session(plugin, "camp-1", budgetUsd=100.0, tier="nano", partnersNeeded=1, targetCandidates=2)
    out = _call(plugin, plugin.handle_calculate_top_up, {})
    assert out["done"] is True and out["pool"]["shortfall"] == 0
    assert get_session(plugin, "camp-1")["status"] == "done"


def test_top_up_requires_target(plugin):
    out = _call(plugin, plugin.handle_calculate_top_up, {})
    assert out["error"] == "no_target_yet"


# ---------------------------------------------------------------------------
# funnel_model_get / funnel_model_update


def test_model_get_seeds_defaults(plugin):
    out = _call(plugin, plugin.handle_funnel_model_get, {})
    assert out["ok"]
    assert out["model"]["tiers"]["nano"]["collabRate"] == 0.10
    assert out["model"]["tiers"]["mega"]["collabRate"] == 0.0015
    assert out["model"]["uniqueRate"] == 0.7


def test_model_update_validates_and_retargets(plugin):
    assert _call(plugin, plugin.handle_funnel_model_update, {"tier": "nano", "rates": {"collabRate": 0.2}})[
        "error"
    ].startswith("note is required")
    assert "collabRate" in _call(
        plugin,
        plugin.handle_funnel_model_update,
        {"tier": "nano", "rates": {"collabRate": 1.5}, "note": "x"},
    )["error"]
    assert "unknown tier" in _call(
        plugin,
        plugin.handle_funnel_model_update,
        {"tier": "giga", "rates": {"collabRate": 0.1}, "note": "x"},
    )["error"]

    set_session(plugin, "camp-1", budgetUsd=800.0, tier="nano", partnersNeeded=8, targetCandidates=80)
    out = _call(
        plugin,
        plugin.handle_funnel_model_update,
        {"tier": "nano", "rates": {"collabRate": 0.2}, "note": "user says replies run hot"},
    )
    assert out["ok"] and out["model"]["tiers"]["nano"]["collabRate"] == 0.2
    assert out["model"]["note"] == "user says replies run hot"
    # target recomputed: ceil(8 / 0.2) = 40
    assert out["retargeted"]["targetCandidates"] == 40
    assert get_session(plugin, "camp-1")["targetCandidates"] == 40
