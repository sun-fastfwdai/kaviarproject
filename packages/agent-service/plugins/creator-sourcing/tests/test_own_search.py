"""search_own_creators: candidates from the data we collected ourselves.

No API, no credits — the numbers come out of `tiktok_accounts`. What is pinned
here is mostly about honesty: a keyword that found nobody stays in the report,
the axis we cannot search says so, the board holds as many people as the plan
emails (and a re-run tops it back up rather than repeating itself), and a paid
tier that found nobody auto-relaxes (widen tier → soften UGC) so a bad keyword
never leaves the board empty.
"""

from __future__ import annotations

import asyncio
import importlib.util
import json
import sys
from pathlib import Path

import pytest

PLUGIN_DIR = Path(__file__).resolve().parent.parent


def _load_plugin():
    name = "creator_sourcing_own_test"
    if name in sys.modules:
        return sys.modules[name]
    spec = importlib.util.spec_from_file_location(name, PLUGIN_DIR / "__init__.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def final_brief(**over):
    brief = {
        "status": "final",
        "version": 1,
        "fields": {"budget": "$1,000", "platforms": ["tiktok"]},
        "criteria": {
            "creator_tier": {"params": {"tier": "nano"}},
            "market": {"params": {"countries": ["United States"]}},
            "bio_keywords": {"params": {"keywords": ["beauty", "nope"]}},
            "topics": {"params": {"hashtags": ["#ugc"]}},
            "content_keywords": {"params": {"keywords": ["review", "routine"]}},
        },
    }
    brief.update(over)
    return brief


class FakeGraph:
    """Stands in for the collected-creator tables.

    Returns rows for every keyword except "nope", so one combination is always
    empty — that is the case the report must not hide. Empty-keyword queries
    (the auto-relax fill) return a separate pool so the ladder can complete
    the target without inventing handles.

    ``limit`` and ``exclude`` are honoured, because the board is sized by the
    plan and a second run is supposed to skip whoever is already listed. A
    fake that ignored them would hide both.
    """

    def __init__(
        self,
        per_keyword: int = 60,
        with_email: bool = True,
        *,
        miss_all_keywords: bool = False,
        empty_pool: int = 200,
        ugc_only: bool = True,
    ):
        self.per_keyword = per_keyword
        self.with_email = with_email
        self.miss_all_keywords = miss_all_keywords
        self.empty_pool = empty_pool
        self.ugc_only = ugc_only
        self.calls: list[dict] = []

    async def campaign_candidates(self, **kw):
        self.calls.append(kw)
        words = list(kw.get("keywords") or [])
        require_ugc = kw.get("require_ugc", True)
        if words:
            if self.miss_all_keywords or any(w == "nope" for w in words):
                return []
            tag = words[0]
            n = self.per_keyword
        else:
            tag = "any" if require_ugc else "nonugc"
            n = self.empty_pool
            if require_ugc is False and self.ugc_only:
                # Last-resort pool: only when the graph has non-UGC left.
                n = max(0, self.empty_pool // 2)
        skip = set(kw.get("exclude") or ())
        rows = [
            {
                "username": f"{tag}{i}",
                "name": f"Creator {tag}{i}",
                "followers": 5_000 + i,
                "engagement_rate": 3.0,
                "email": f"{tag}{i}@example.com" if self.with_email else None,
                "city": "Los Angeles",
                "metro": "la",
                "topics": ["beauty"],
                "avatar_url": None,
                "bio_link": None,
            }
            for i in range(n)
            if f"{tag}{i}" not in skip
        ]
        return rows[: int(kw.get("limit") or len(rows))]


@pytest.fixture
def plugin(tmp_path, monkeypatch):
    monkeypatch.setenv("HERMES_HOME", str(tmp_path / "hermes"))
    mod = _load_plugin()
    mod.store_mod.MemorySourcingStore.reset()
    mod.brief_override = final_brief()
    graph = FakeGraph()
    monkeypatch.setattr(mod, "_graph_store", lambda ctx: graph)
    mod._test_graph = graph
    yield mod
    mod.brief_override = None


def _run(plugin, args=None, campaign_id="camp-1"):
    raw = asyncio.run(
        plugin.handle_search_own_creators(
            args or {}, campaign_id=campaign_id, session_id="sess-1", ctx=None
        )
    )
    return json.loads(raw)


# ---------------------------------------------------------------------------


def test_it_refuses_until_the_brief_is_confirmed(plugin):
    plugin.brief_override = final_brief(status="draft")
    out = _run(plugin)
    assert out["error"] == "brief_not_final"
    assert "candidates" not in out


def test_a_final_brief_still_waits_for_the_users_okay(plugin, monkeypatch):
    """The first Okay writes the brief; the campaign stays draft while the user
    edits it, and nothing is searched until they confirm it."""

    async def draft(store, campaign_id):
        return "draft"

    monkeypatch.setattr(plugin.store_mod, "campaign_stage", draft)
    out = _run(plugin)
    assert out["error"] == "brief_not_confirmed"
    assert plugin._test_graph.calls == []

    async def recruiting(store, campaign_id):
        return "recruiting"

    monkeypatch.setattr(plugin.store_mod, "campaign_stage", recruiting)
    assert _run(plugin).get("ok") is True


def test_the_target_comes_from_the_budget(plugin):
    out = _run(plugin)
    # $1,000 / $100 per nano partner = 10 partners; 10% collab → 100 candidates.
    assert out["target"]["tier"] == "nano"
    assert out["target"]["partnersNeeded"] == 10
    assert out["target"]["targetCandidates"] == 100
    assert "100 candidates" in out["target"]["rationale"]
    assert "realisticPlan" not in out["target"]


def test_seeding_sizes_the_goal_from_the_gift_cost_not_a_paid_tier_fee(plugin):
    """A gift is priced at the seeding unit cost, so $1,000 seeds 33 — not the
    10 a $100 nano fee would buy, and not the 100 the brief asked for."""
    plugin.brief_override = final_brief(
        fields={
            "budget": "$1,000 USD excluding product cost and shipping",
            "platforms": ["tiktok"],
            "playbook": "product_seeding",
            "creator_count": "Up to 100 creators seeded",
            "compensation": "Gifted product only; no cash fee included in this campaign budget",
            "timeline": "Rolling",
        }
    )
    out = _run(plugin, campaign_id="camp-seed")
    assert out["target"]["partnersNeeded"] == 33
    assert out["target"]["targetCandidates"] == 464
    plan = out["target"]["realisticPlan"]
    assert plan["goalBasis"] == "budget"
    assert plan["recommended"]["goal"] == 33
    assert plan["insisted"]["emailsNeeded"] == 1404
    assert "100 candidates" not in (out["target"]["rationale"] or "")


def test_seeding_searches_every_follower_count_smallest_first(plugin):
    """Gifting works best on small accounts but has no ceiling. A hard 0–10k
    band capped the board at whoever happened to be under it, so the
    preference lives in the ordering and the whole pool stays available."""
    plugin.brief_override = final_brief(
        fields={
            "budget": "$1,000 USD excluding product cost and shipping",
            "platforms": ["tiktok"],
            "playbook": "product_seeding",
            "compensation": "Gifted product only; no cash fee",
            "timeline": "Rolling",
        }
    )
    out = _run(plugin, campaign_id="camp-seed-band")
    assert out["target"]["tier"] == "nano"
    assert out["preferSmallest"] is True
    assert plugin._test_graph.calls
    assert all(c["prefer_smallest"] is True for c in plugin._test_graph.calls)
    assert all(c["max_followers"] == 0 for c in plugin._test_graph.calls)
    rows = asyncio.run(plugin.store_mod.select_store(None).fetch_candidates("camp-seed-band"))
    followers = [r["followers"] for r in rows]
    assert followers == sorted(followers)


def test_a_keyword_that_found_nobody_is_still_reported(plugin):
    """The empty combination is the most useful line in the report."""
    out = _run(plugin)
    labels = {c["label"]: c["found"] for c in out["perCombo"]}
    assert labels["nope"] == 0
    assert labels["beauty"] > 0
    assert "ugc" in labels  # the hashtag axis contributes its own combination


def test_each_keyword_is_its_own_query(plugin):
    """Combining them into one OR would lose which word worked."""
    _run(plugin)
    asked = [tuple(c["keywords"]) for c in plugin._test_graph.calls]
    assert ("beauty",) in asked
    assert ("nope",) in asked
    assert all(len(k) <= 1 for k in asked)


def test_the_unsearchable_axis_is_declared(plugin):
    """Account-level data has no captions; silence would make the counts lie."""
    out = _run(plugin)
    assert "content_keywords" in out["notSearched"]


def test_candidates_arrive_pending(plugin):
    """The person reviews the list — the query does not select for them."""
    out = _run(plugin)
    found = out["pool"]["candidates"]
    assert found > 0
    assert out["pool"]["selected"] == 0
    assert out["pool"]["pendingOutreach"] == found
    assert out["withEmail"] == found
    assert "선정 대기" in out["next_step"]


def test_the_board_is_sized_by_the_plan_not_by_the_pool(plugin):
    """A campaign that sends N emails lists 2N people: enough to cut from,
    and no more. The pool is far bigger, and everyone past the long list is
    review work with no outcome, because the list is ordered best first."""
    out = _run(plugin)
    target = out["target"]["targetCandidates"]
    long_list = out["target"]["longList"]
    assert long_list == target * 2
    assert out["pool"]["candidates"] == long_list
    assert sum(c["found"] for c in out["perCombo"]) > long_list


def test_no_single_combination_is_asked_for_more_than_the_board_holds(plugin):
    """The old ceiling was a flat 2,000 regardless of the plan."""
    _run(plugin)
    long_list = 200  # $1,000 nano → 100 emails, listed two deep
    assert plugin._test_graph.calls
    assert all(c["limit"] <= long_list for c in plugin._test_graph.calls)


def test_the_beauty_tag_is_the_pool_and_ugc_is_not_required(plugin):
    """`is_ugc` is a second guess read off the bio text, and most beauty
    creators never write "UGC" there. ANDing it with the beauty tag is what
    turned a pool of hundreds into a list of fifty."""
    out = _run(plugin)
    assert out["beautyOnly"] is True
    assert plugin._test_graph.calls
    assert all(c["require_ugc"] is False for c in plugin._test_graph.calls)


def test_running_twice_on_a_full_board_searches_nothing(plugin):
    first = _run(plugin)
    before = len(plugin._test_graph.calls)
    second = _run(plugin)
    assert first["added"] == first["target"]["longList"]
    assert second["added"] == 0
    assert second["pool"]["candidates"] == first["added"]
    assert len(plugin._test_graph.calls) == before, "a full board should not query"


def test_running_again_after_passes_brings_the_next_people_down(plugin, monkeypatch):
    """There is no cursor on the graph query, so without an exclusion list a
    re-run returns the same best-first page and the board can never recover
    from the user cutting it."""
    # Deep enough that the board can top back up after the cut. What is under
    # test is which people come back, not how far the fake's pool goes.
    graph = FakeGraph(per_keyword=200, empty_pool=600)
    monkeypatch.setattr(plugin, "_graph_store", lambda ctx: graph)
    first = _run(plugin)
    store = plugin.store_mod.select_store(None)
    rows = asyncio.run(store.fetch_candidates("camp-1"))
    dropped = [r["handle"] for r in rows[:30]]
    for handle in dropped:
        assert asyncio.run(store.set_swipe("camp-1", "tiktok", handle, "passed"))

    second = _run(plugin)
    assert second["added"] == 30
    assert second["pool"]["candidates"] == first["target"]["longList"]
    after = {r["handle"] for r in asyncio.run(store.fetch_candidates("camp-1"))}
    assert after > {r["handle"] for r in rows}, "expected new handles, not repeats"


def test_a_short_keyword_haul_is_carried_by_the_bare_pool(plugin, monkeypatch):
    """Keywords alone were short. The unkeyworded query runs in every batch,
    so there is nothing to relax — the board fills from the pool anyway."""
    graph = FakeGraph(per_keyword=5)
    monkeypatch.setattr(plugin, "_graph_store", lambda ctx: graph)
    out = _run(plugin)
    assert "shortfall" not in out  # handler shortfall vs target candidates
    # Keywords gave 5 apiece; the unkeyworded pool carried the rest past the
    # number of emails the plan sends, so no relax step was needed.
    assert out["pool"]["candidates"] > out["target"]["targetCandidates"]
    assert out["relaxed"] == []
    assert any(not c.get("keywords") for c in graph.calls)


def test_dead_keywords_still_return_candidates(plugin, monkeypatch):
    """Korean bio words on English US accounts — the common 0-result failure."""
    graph = FakeGraph(miss_all_keywords=True, empty_pool=120)
    monkeypatch.setattr(plugin, "_graph_store", lambda ctx: graph)
    plugin.brief_override = final_brief(
        criteria={
            "creator_tier": {"params": {"tier": "micro"}},
            "market": {"params": {"countries": ["United States"]}},
            "bio_keywords": {"params": {"keywords": ["리뷰", "일상"]}},
            "topics": {"params": {"hashtags": ["#언박싱"]}},
        }
    )
    out = _run(plugin)
    assert out["pool"]["candidates"] > 0
    assert "shortfall" not in out
    assert out["pool"]["candidates"] >= out["target"]["targetCandidates"]
    assert all(c["found"] == 0 for c in out["perCombo"] if c["label"] in ("리뷰", "일상", "언박싱"))


def test_widens_tier_when_keyword_drop_is_not_enough(plugin, monkeypatch):
    """Empty-keyword same-tier also empty → expand the follower band."""
    graph = FakeGraph(miss_all_keywords=True, empty_pool=0)

    original = graph.campaign_candidates

    async def widen_aware(**kw):
        rows = await original(**kw)
        # Only the widened band (nano floor) yields people.
        if not kw.get("keywords") and int(kw.get("min_followers") or 0) <= 1_000:
            return [
                {
                    "username": f"wide{i}",
                    "name": f"Wide {i}",
                    "followers": 2_000 + i,
                    "engagement_rate": 2.0,
                    "email": f"wide{i}@example.com",
                    "city": "Austin",
                    "metro": "other",
                    "topics": [],
                    "avatar_url": None,
                    "bio_link": None,
                }
                for i in range(100)
            ]
        return rows

    graph.campaign_candidates = widen_aware
    monkeypatch.setattr(plugin, "_graph_store", lambda ctx: graph)
    plugin.brief_override = final_brief(
        criteria={
            "creator_tier": {"params": {"tier": "micro"}},
            "market": {"params": {"countries": ["United States"]}},
            "bio_keywords": {"params": {"keywords": ["nope"]}},
        }
    )
    out = _run(plugin)
    assert out["pool"]["candidates"] == out["target"]["longList"]
    assert "shortfall" not in out
    assert any("팔로워 범위 확대" in r for r in out["relaxed"])


def test_engagement_is_stored_as_the_fraction_readers_expect(plugin):
    """The graph keeps a percent; every candidate reader multiplies by 100."""
    _run(plugin)
    rows = asyncio.run(plugin.store_mod.select_store(None).fetch_candidates("camp-1"))
    assert rows, "expected candidates to have been filed"
    # FakeGraph reports 3.0 percent.
    assert rows[0]["engagement_rate"] == pytest.approx(0.03)


@pytest.mark.parametrize("topics", [["agency", "collab"], '["agency", "collab"]', "agency, collab"])
def test_topics_are_stored_as_words_not_characters(plugin, monkeypatch, topics):
    """The graph sends topics as a JSON string as often as a list."""
    graph = FakeGraph()
    original = graph.campaign_candidates

    async def with_topics(**kw):
        return [{**row, "topics": topics} for row in await original(**kw)]

    graph.campaign_candidates = with_topics
    monkeypatch.setattr(plugin, "_graph_store", lambda ctx: graph)
    _run(plugin)
    rows = asyncio.run(plugin.store_mod.select_store(None).fetch_candidates("camp-1"))
    assert rows[0]["tags"] == ["agency", "collab"]


def test_combination_counts_are_saved_for_the_plan_card(plugin):
    """Including the empty one — the card shows which keyword found nobody."""
    _run(plugin)
    session = asyncio.run(plugin.store_mod.select_store(None).load_session("camp-1"))
    combos = session["filterHistory"][-1]["combos"]
    by_label = {c["label"]: c["total"] for c in combos}
    assert by_label["nope"] == 0
    assert by_label["beauty"] > 0


def test_no_credits_are_spent(plugin):
    """The whole point of using our own data."""
    out = _run(plugin)
    assert "creditsUsed" not in out
    assert out["pool"]["candidates"] > 0


def test_widened_band_covers_neighbours():
    mod = _load_plugin()
    assert mod._widened_band("micro", 0) == (10_000, 100_000)
    assert mod._widened_band("micro", 1) == (1_000, 500_000)
    assert mod._widened_band("nano", 1) == (1_000, 100_000)


def test_suncare_is_beauty_and_a_lifestyle_sun_mention_is_not():
    mod = _load_plugin()
    assert mod.product_is_beauty({"product": "Avocool-2.6 Sun"}, {})
    assert mod.product_is_beauty({"product": "데일리 선크림 SPF50"}, {})
    assert not mod.product_is_beauty(
        {"product": "daily greens powder"},
        {"creator_profile": {"params": {"text": "creators who post fun in the sun"}}},
    )


def test_a_beauty_product_does_not_search_wellness_keywords(plugin):
    """Wellness and nutrition keywords are a different category. Drop them."""
    plugin.brief_override = final_brief(
        fields={"platforms": ["tiktok"], "product": "Avocool-2.6 Sun"},
        criteria={
            "creator_tier": {"params": {"tier": "nano"}},
            "bio_keywords": {"params": {"keywords": ["wellness", "nutrition", "skincare"]}},
            "topics": {"params": {"hashtags": ["#health", "#coach"]}},
        },
    )
    out = _run(plugin, campaign_id="camp-sun")
    assert out["beautyOnly"] is True
    queried = [tuple(c.get("keywords") or []) for c in plugin._test_graph.calls]
    assert ("wellness",) not in queried
    assert ("nutrition",) not in queried
    assert ("health",) not in queried
    assert ("coach",) not in queried
    assert ("skincare",) in queried
    assert all(c["require_beauty"] is True for c in plugin._test_graph.calls)


def test_a_wellness_brief_still_sources_from_the_beauty_pool(plugin):
    """Our data is beauty-tagged: a wellness brief searches beauty accounts (with
    email), not an empty wellness pool. Non-beauty keywords are dropped."""
    plugin.brief_override = final_brief(
        fields={
            "budget": "$1,000",
            "platforms": ["tiktok"],
            "product": "the brand's hero wellness product from Percentscience",
        },
        criteria={
            "creator_tier": {"params": {"tier": "nano"}},
            "bio_keywords": {
                "params": {"keywords": ["wellness", "nutrition", "health", "coach", "educator"]}
            },
            "topics": {"params": {"hashtags": ["#wellness", "#nutrition", "#routine"]}},
        },
    )
    out = _run(plugin, campaign_id="camp-wellness")
    assert out["beautyOnly"] is True
    queried = [tuple(c.get("keywords") or []) for c in plugin._test_graph.calls]
    # Non-beauty niche words are dropped before the search.
    assert ("wellness",) not in queried
    assert ("nutrition",) not in queried
    assert ("health",) not in queried
    assert ("coach",) not in queried
    assert all(c["require_beauty"] is True for c in plugin._test_graph.calls)
    assert all(c["require_email"] is True for c in plugin._test_graph.calls)


def test_beauty_is_the_product_not_a_search_keyword():
    """A bio keyword of 'beauty' on a nutrition product must not flip the category."""
    mod = _load_plugin()
    nutrition = {"product": "daily greens powder"}
    assert mod.product_is_beauty({"product": "vegan skincare balm"}, {})
    assert mod.product_is_beauty({"product": "비건 스킨케어"}, {})
    assert mod.product_is_beauty(
        {"product": "Melixir"},
        {"creator_profile": {"params": {"text": "beauty creators posting routines"}}},
    )
    assert not mod.product_is_beauty(nutrition, {})
    assert not mod.product_is_beauty(nutrition, {"bio_keywords": {"params": {"keywords": ["beauty"]}}})


def test_kalodata_source_keeps_email_and_skips_the_beauty_tag(plugin):
    """GMV rows have no beauty tag and no video count. A missing email stays."""
    plugin.brief_override = final_brief(
        fields={
            "budget": "$1,000",
            "platforms": ["tiktok"],
            "product": "vegan skincare balm",
            "creator_source": "kalodata",
            "kalodata_gmv_min": "25000",
            "kalodata_gmv_max": "1000",
            "kalodata_levels": "3,1",
        }
    )
    out = _run(plugin, campaign_id="camp-kalodata")
    assert "error" not in out
    assert plugin._test_graph.calls
    assert all(c["require_kalodata"] is True for c in plugin._test_graph.calls)
    assert all(c["kalodata_gmv_min"] == 1000 for c in plugin._test_graph.calls)
    assert all(c["kalodata_gmv_max"] == 25000 for c in plugin._test_graph.calls)
    assert all(c["kalodata_levels"] == [1, 3] for c in plugin._test_graph.calls)
    assert all(c["require_email"] is False for c in plugin._test_graph.calls)
    assert all(c["require_beauty"] is False for c in plugin._test_graph.calls)
    assert all(c["require_ugc"] is False for c in plugin._test_graph.calls)


def test_a_beauty_product_is_searched_only_among_beauty_accounts(plugin):
    plugin.brief_override = final_brief(
        fields={"budget": "$1,000", "platforms": ["tiktok"], "product": "vegan skincare balm"}
    )
    out = _run(plugin, campaign_id="camp-beauty")
    assert out["beautyOnly"] is True
    assert out["preferSmallest"] is False
    assert plugin._test_graph.calls
    assert all(c["require_beauty"] is True for c in plugin._test_graph.calls)
    assert all(c["require_email"] is True for c in plugin._test_graph.calls)
    assert all(c["prefer_smallest"] is False for c in plugin._test_graph.calls)
    assert "beauty-tagged" in out["next_step"]


def test_the_bare_pool_query_is_still_beauty_only(plugin, monkeypatch):
    """The unkeyworded query is the beauty pool, not the whole graph."""
    graph = FakeGraph(miss_all_keywords=True, empty_pool=30)
    monkeypatch.setattr(plugin, "_graph_store", lambda ctx: graph)
    plugin.brief_override = final_brief(
        fields={"budget": "$1,000", "platforms": ["tiktok"], "product": "makeup palette"},
        criteria={
            "creator_tier": {"params": {"tier": "nano"}},
            "bio_keywords": {"params": {"keywords": ["skincare"]}},
        },
    )
    out = _run(plugin, campaign_id="camp-beauty-relax")
    assert out["pool"]["candidates"] > 0
    assert any(not c.get("keywords") for c in graph.calls)
    assert all(c["require_beauty"] is True for c in graph.calls)


def test_no_budget_takes_the_smallest_accounts_first(plugin):
    plugin.brief_override = final_brief(
        fields={"platforms": ["tiktok"], "product": "daily greens powder", "creator_count": "8"}
    )
    out = _run(plugin, campaign_id="camp-nobudget")
    assert "error" not in out
    assert out["preferSmallest"] is True
    assert out["beautyOnly"] is True
    assert out["target"]["targetCandidates"] == 8
    assert "가장 적은 사람" in out["target"]["rationale"]
    assert plugin._test_graph.calls
    assert all(c["prefer_smallest"] is True for c in plugin._test_graph.calls)
    assert all(c["require_beauty"] is True for c in plugin._test_graph.calls)
    assert all(c["require_email"] is True for c in plugin._test_graph.calls)
    assert all(c["min_followers"] == 0 and c["max_followers"] == 1_000 for c in plugin._test_graph.calls)
    assert "smallest-first" in out["next_step"]


def test_beauty_is_forced_even_with_the_flag_off(plugin, monkeypatch):
    """Beauty is forced on for now: neither the flag nor a non-beauty product
    can turn it off."""
    monkeypatch.setenv("SOURCING_INCLUDE_BEAUTY", "0")
    plugin.brief_override = final_brief(
        fields={"platforms": ["tiktok"], "product": "daily greens powder"}
    )
    out = _run(plugin, campaign_id="camp-nobudget-off")
    assert out["beautyOnly"] is True
    assert all(c["require_beauty"] is True for c in plugin._test_graph.calls)
    assert all(c["require_email"] is True for c in plugin._test_graph.calls)


def test_no_budget_and_a_beauty_product_apply_together(plugin):
    plugin.brief_override = final_brief(
        fields={"platforms": ["tiktok"], "product": "향수"}
    )
    out = _run(plugin, campaign_id="camp-both")
    assert out["beautyOnly"] is True
    assert out["preferSmallest"] is True
    assert out["target"]["targetCandidates"] == 20
    assert all(
        c["require_beauty"] is True and c["prefer_smallest"] is True
        for c in plugin._test_graph.calls
    )


# Same people as the roster simulation. june is on spring and summer.
# rio is only on summer. The graph echoes them back with messy handles,
# and does not fold case, the way `username <> ALL` does not.
ROSTER_WORLD = {
    "spring": ["@Mina", "june"],
    "summer": ["June", "@rio"],
    "autumn": ["solo"],
}
POOL = ("Mina", "june", "RIO", "solo", "fresh", "newer")


def _person(username: str) -> dict:
    return {
        "username": username,
        "name": username,
        "followers": 8_000,
        "engagement_rate": 3.0,
        "email": "a@example.com",
        "city": "Los Angeles",
        "metro": "la",
        "topics": ["beauty"],
        "avatar_url": None,
        "bio_link": None,
    }


class EchoPool:
    """Returns the same people every time. `exclude` is recorded, not applied,
    so a handle only disappears when the search itself refuses it."""

    def __init__(self):
        self.calls: list[dict] = []

    async def campaign_candidates(self, **kw):
        self.calls.append(kw)
        return [_person(name) for name in POOL]


def _board(plugin, campaign_id: str) -> set[str]:
    rows = asyncio.run(plugin.store_mod.MemorySourcingStore().fetch_candidates(campaign_id))
    return {row["canonical_handle"] for row in rows}


def test_search_leaves_out_everyone_on_another_campaign(plugin, monkeypatch):
    blocked = plugin.store_mod.blocked_handles(None, ROSTER_WORLD)
    assert blocked == {"mina", "june", "rio", "solo"}

    async def blocks(store, campaign_id):
        return blocked

    monkeypatch.setattr(plugin.store_mod, "handles_blocked_by_other_campaigns", blocks)
    pool = EchoPool()
    monkeypatch.setattr(plugin, "_graph_store", lambda ctx: pool)

    out = _run(plugin, campaign_id="camp-roster")
    assert out.get("ok") is True
    assert pool.calls
    asked = {plugin.store_mod.canonical_handle(name) for name in pool.calls[0]["exclude"]}
    assert blocked <= asked
    got = _board(plugin, "camp-roster")
    assert got.isdisjoint(blocked)
    assert {"fresh", "newer"} <= got


def test_search_can_use_a_campaign_again_without_freeing_the_other_ones(plugin, monkeypatch):
    blocked = plugin.store_mod.blocked_handles(
        [{"id": "summer", "mode": "include"}], ROSTER_WORLD
    )
    assert blocked == {"mina", "june", "solo"}
    assert "rio" not in blocked

    async def blocks(store, campaign_id):
        return blocked

    monkeypatch.setattr(plugin.store_mod, "handles_blocked_by_other_campaigns", blocks)
    pool = EchoPool()
    monkeypatch.setattr(plugin, "_graph_store", lambda ctx: pool)

    out = _run(plugin, campaign_id="camp-roster-again")
    assert out.get("ok") is True
    got = _board(plugin, "camp-roster-again")
    assert "rio" in got
    assert got.isdisjoint(blocked)
    assert {"fresh", "newer"} <= got
