"""criteria_map: final-brief criteria → IC filters, feedback overlay, ladders."""

from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest

_PLUGIN_DIR = Path(__file__).resolve().parents[1]


def _load(name: str):
    spec = importlib.util.spec_from_file_location(f"cs_{name}", _PLUGIN_DIR / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(mod)
    return mod


cm = _load("criteria_map")
filters_mod = _load("filters")
crit = cm.crit


#: One realistic value for every criterion — the "everything set" brief.
FULL = {
    "market": {"countries": ["South Korea"]},
    "language": {"languages": ["ko"]},
    "gender": {"gender": "female"},
    "creator_tier": {"tier": "micro"},
    "account_type": {"type": "creator", "exclude_private": True, "verified_only": False},
    "creator_profile": {"text": "beauty creators posting skincare routines"},
    "audience": {"gender": "female", "age_ranges": ["18-24"], "min_percent": 40},
    "topics": {"hashtags": ["스킨케어", "뷰티"]},
    "content_keywords": {"keywords": ["루틴"]},
    "bio_keywords": {"keywords": ["뷰티"]},
    "excluded_topics": {"hashtags": ["dance"], "keywords": ["헤어"]},
    "content_format": {"reels_min_percent": 30, "live_streaming": "exclude"},
    "activity": {"posts_per_week": 1, "min_posts": 20},
    "reach": {"views_min": 10000},
    "growth": {"min_percent": 5},
    "brand_deals": {"required": True},
    "monetization": {"affiliate": True},
    "bio_link": {"exclude_domains": ["competitor.com"]},
    "other_channels": {"channels": ["youtube"]},
    "excluded_accounts": {"handles": ["@brand_official"]},
}


def brief_criteria(raw=FULL):
    return {k: {"params": crit.validate_params(k, v), "display": crit.render(k, crit.validate_params(k, v))} for k, v in raw.items()}


def test_every_criterion_lands_in_some_platform_filter():
    filters, decisions = cm.map_criteria(brief_criteria(), platforms=["instagram", "tiktok"])
    filters_mod.validate_all(filters)
    mapped = {d["criterion"] for d in decisions if d["source"] == "brief"}
    assert mapped == set(FULL)
    for platform, fs in filters.items():
        assert set(crit.internal_defaults()) <= set(fs)
        for key in fs:
            assert platform in crit.FILTER_CATALOG[key].platforms, (platform, key)


def test_none_criteria_produce_no_keys_but_are_allowed():
    criteria = {k: {"params": {"none": True}, "display": "제한 없음"} for k in FULL}
    filters, decisions = cm.map_criteria(criteria, platforms=["instagram"])
    ig = filters["instagram"]
    assert set(crit.internal_defaults()) <= set(ig)
    assert ig["engagement_percent"] == {"min": 1.0}
    assert ig["audience"] == {"credibility": "normal"}
    assert ig["last_post"] == "90"
    assert ig["follower_growth"] == crit.LOCKED_GROWTH
    assert ig["average_views_for_reels"] == {"min": 200.0}
    assert {d["source"] for d in decisions} >= {"internal", "locked", "floor"}


def test_reach_floor_uses_fallback_band_when_tier_is_open():
    raw = {k: v for k, v in FULL.items() if k not in ("creator_tier", "reach")}
    filters, decisions = cm.map_criteria(
        brief_criteria(raw), platforms=["instagram"], fallback_band=(10_000, 100_000)
    )
    # Micro band from the budget, not the nano default.
    assert filters["instagram"]["average_views_for_reels"] == {"min": 1_000.0}
    assert filters["instagram"]["number_of_followers"] == {"min": 10_000, "max": 100_000}
    assert any(d["source"] == "floor" and d["criterion"] == "reach" for d in decisions)


def test_locked_floors_override_brief_engagement_and_survive_relax():
    criteria = brief_criteria({**FULL, "audience": {"gender": "female", "min_percent": 40}})
    filters, decisions = cm.map_criteria(criteria, platforms=["instagram"])
    ig = filters["instagram"]
    assert ig["engagement_percent"] == {"min": 1.0}
    assert ig["audience"]["credibility"] == "normal"
    assert ig["audience"]["gender"]["type"] == "female"
    assert any(d["source"] == "locked" for d in decisions)

    labels = []
    i = 0
    while True:
        ig, label, i = cm.apply_step(ig, cm.RELAX_STEPS, i, platform="instagram")
        if label is None:
            break
        labels.append(label)
    assert "인게이지먼트 하한 해제" not in labels
    assert ig["engagement_percent"] == {"min": 1.0}
    assert ig["last_post"] == "90"
    assert ig["follower_growth"]["growth_percentage"] == 5.0  # brief asked for more
    assert ig["audience"]["credibility"] == "normal"
    assert "gender" not in ig["audience"]  # demographics relaxed


def test_decisions_carry_user_language_not_keys():
    _, decisions = cm.map_criteria(brief_criteria(), platforms=["instagram"])
    by = {d["criterion"]: d for d in decisions}
    assert by["market"]["label"] == "시장 · 지역" and by["market"]["display"] == "South Korea"
    assert by["market"]["keys"] == ["location"]
    assert by["creator_tier"]["display"].startswith("마이크로")
    assert by["excluded_topics"]["keys"] == sorted(["not_hashtags", "exclude_keywords_in_bio", "keywords_not_in_captions"])


def test_market_takes_several_locations_as_or():
    raw = {"market": {"locations": ["Los Angeles, California, United States", "미국", "New York"]}}
    criteria = brief_criteria(raw)
    assert criteria["market"]["display"] == "Los Angeles, California, United States 또는 미국 또는 New York"
    filters, _ = cm.map_criteria(criteria, platforms=["instagram"])
    assert filters["instagram"]["location"] == [
        "Los Angeles, California, United States",
        "United States",
        "New York",
    ]


def test_market_still_reads_legacy_countries():
    assert crit.validate_params("market", {"countries": ["South Korea", "일본"]}) == {
        "locations": ["South Korea", "일본"]
    }
    stored = {"market": {"params": {"countries": ["South Korea"]}, "display": "South Korea"}}
    filters, _ = cm.map_criteria(stored, platforms=["tiktok"])
    assert filters["tiktok"]["location"] == ["South Korea"]


def test_pick_location_prefers_exact_then_the_wider_place():
    entries = [
        "New York, New York, United States",
        "New York, United States",
        "Los Angeles, California, United States",
        "United States",
    ]
    assert cm.pick_location("United States", entries) == "United States"
    assert cm.pick_location("los angeles", entries) == "Los Angeles, California, United States"
    assert cm.pick_location("New York", entries) == "New York, United States"
    assert cm.pick_location("Los Angeles, California", entries) == "Los Angeles, California, United States"
    assert cm.pick_location("Los Angeles, Texas", entries) is None
    assert cm.pick_location("Atlantis", entries) is None


def test_fallback_band_only_when_brief_has_no_tier():
    with_tier, _ = cm.map_criteria(brief_criteria(), platforms=["instagram"], fallback_band=(1_000, 10_000))
    assert with_tier["instagram"]["number_of_followers"] == {"min": 10_000, "max": 100_000}
    raw = {k: v for k, v in FULL.items() if k != "creator_tier"}
    without, decisions = cm.map_criteria(brief_criteria(raw), platforms=["instagram"], fallback_band=(1_000, 10_000))
    assert without["instagram"]["number_of_followers"] == {"min": 1_000, "max": 10_000}
    assert any(d["source"] == "funnel" for d in decisions)


def test_feedback_overlay_merges_and_dedupes():
    filters, decisions = cm.map_criteria(
        brief_criteria(),
        platforms=["instagram"],
        feedback={"likedTags": ["beauty", "뷰티"], "passedTags": ["dance", "beauty"], "likedFollowerBand": [3_000, 9_000]},
    )
    ig = filters["instagram"]
    assert ig["number_of_followers"] == {"min": 3_000, "max": 9_000}  # feedback beats brief tier
    assert ig["keywords_in_bio"] == ["뷰티", "beauty"]  # brief first, no dup
    assert ig["exclude_keywords_in_bio"] == ["헤어", "dance"]  # liked tag never excluded
    assert {d["source"] for d in decisions} >= {"brief", "feedback", "internal"}


def test_unknown_platform_is_skipped():
    filters, _ = cm.map_criteria(brief_criteria(), platforms=["youtube", "tiktok"])
    assert list(filters) == ["tiktok"]
    assert cm.platforms_from_brief({"platforms": ["TikTok", "YouTube"]}) == ["tiktok"]
    assert cm.platforms_from_brief({}) == ["instagram"]


def test_relax_ladder_never_touches_protected_keys():
    filters, _ = cm.map_criteria(brief_criteria(), platforms=["instagram"])
    ig = filters["instagram"]
    labels = []
    i = 0
    while True:
        ig, label, i = cm.apply_step(ig, cm.RELAX_STEPS, i, platform="instagram")
        if label is None:
            break
        labels.append(label)
    assert labels == [s[0] for s in cm.RELAX_STEPS]  # every rung fired once on a full brief
    for key in cm.PROTECTED_KEYS:
        if key in filters["instagram"]:
            assert ig[key] == filters["instagram"][key], key
    assert ig["number_of_followers"] == {"min": 5_000, "max": 200_000}
    assert ig["engagement_percent"] == {"min": 1.0}
    assert ig["audience"]["credibility"] == "normal"
    # The keyword axes belong to the combos — the ladder must leave them alone.
    assert ig["hashtags"] == ["스킨케어", "뷰티"]
    assert ig["keywords_in_bio"] == ["뷰티"]


def test_tighten_ladder_narrows_followers_then_exhausts():
    filters, _ = cm.map_criteria(
        brief_criteria({"market": FULL["market"], "creator_tier": FULL["creator_tier"]}),
        platforms=["instagram"],
    )
    ig = filters["instagram"]
    ig, label, i = cm.apply_step(ig, cm.TIGHTEN_STEPS, 0, platform="instagram")
    assert label == "팔로워 하한 상향"
    assert ig["number_of_followers"] == {"min": 15_000, "max": 100_000}
    assert ig["last_post"] == "90" and ig["engagement_percent"] == {"min": 1.0}
    ig, label, _ = cm.apply_step(ig, cm.TIGHTEN_STEPS, i, platform="instagram")
    assert label is None


# ---------------------------------------------------------------------------
# Combinations


def test_combos_are_the_cartesian_product_of_every_brief_keyword():
    # The brief from the request: 3 bio × 2 content × 3 hashtags = 18 combos.
    raw = {
        **FULL,
        "bio_keywords": {"keywords": ["founder", "startup", "tech"]},
        "content_keywords": {"keywords": ["video", "post"]},
        "topics": {"hashtags": ["#AI", "#startup", "#tech"]},
    }
    base, combos, decisions = cm.build_combos(brief_criteria(raw), platforms=["instagram"])
    assert len(combos) == 18
    assert len({c["key"] for c in combos}) == 18
    # The base carries the shared conditions and none of the axes.
    assert base["instagram"]["location"] == ["South Korea"]
    for key in ("hashtags", "keywords_in_bio", "keywords_in_captions"):
        assert key not in base["instagram"]
    # Each combo pins exactly one value per axis, on top of the base.
    labels = {c["label"] for c in combos}
    assert "founder × video × #AI" in labels
    assert "tech × post × #tech" in labels
    one = next(c for c in combos if c["label"] == "founder × video × #AI")["filters"]["instagram"]
    assert one["keywords_in_bio"] == ["founder"]
    assert one["keywords_in_captions"] == ["video"]
    assert one["hashtags"] == ["AI"]
    assert one["location"] == ["South Korea"]
    assert one["last_post"] == "90"  # locked floors reapplied per combo
    assert any(d["criterion"] == "combo" for d in decisions)
    for combo in combos:
        filters_mod.validate_all(combo["filters"])


def test_combos_use_the_platform_specific_content_key():
    raw = {**FULL, "content_keywords": {"keywords": ["루틴"]}}
    _, combos, _ = cm.build_combos(brief_criteria(raw), platforms=["instagram", "tiktok"])
    one = combos[0]["filters"]
    assert one["instagram"]["keywords_in_captions"] == ["루틴"]
    assert one["tiktok"]["video_description"] == ["루틴"]
    assert "keywords_in_captions" not in one["tiktok"]


def test_combo_count_is_capped_by_trimming_the_longest_axis():
    raw = {
        **FULL,
        "bio_keywords": {"keywords": [f"b{i}" for i in range(6)]},
        "content_keywords": {"keywords": [f"c{i}" for i in range(6)]},
        "topics": {"hashtags": [f"t{i}" for i in range(6)]},
    }
    _, combos, decisions = cm.build_combos(brief_criteria(raw), platforms=["instagram"], max_combos=32)
    assert 0 < len(combos) <= 32
    # Trimming takes from the end, so the brief's first keywords all survive.
    used = {axis: {c["axes"][axis] for c in combos} for axis in ("bio_keywords", "topics")}
    assert "b0" in used["bio_keywords"] and "t0" in used["topics"]
    assert any("상한" in d["display"] for d in decisions if d["criterion"] == "combo")


def test_dropping_an_axis_widens_the_remaining_combos():
    raw = {**FULL, "bio_keywords": {"keywords": ["뷰티", "스킨"]}, "content_keywords": {"keywords": ["루틴"]}}
    _, kept, _ = cm.build_combos(brief_criteria(raw), platforms=["instagram"])
    _, dropped, _ = cm.build_combos(brief_criteria(raw), platforms=["instagram"], drop_axes=["topics"])
    assert len(kept) == 4 and len(dropped) == 2  # 2 hashtags disappear from the product
    assert all("hashtags" not in c["filters"]["instagram"] for c in dropped)
    assert all(c["axes"].get("topics") is None for c in dropped)


def test_a_brief_without_keywords_still_yields_one_searchable_combo():
    raw = {k: v for k, v in FULL.items() if k not in ("topics", "content_keywords", "bio_keywords")}
    base, combos, _ = cm.build_combos(brief_criteria(raw), platforms=["instagram"])
    assert len(combos) == 1
    assert combos[0]["label"] == "기본 필터"
    assert combos[0]["filters"]["instagram"] == base["instagram"]


def test_liked_tags_open_new_combos_instead_of_narrowing_every_one():
    raw = {**FULL, "bio_keywords": {"keywords": ["뷰티"]}, "content_keywords": {"keywords": ["루틴"]}}
    feedback = {"likedTags": ["glow"], "passedTags": ["dance"]}
    base, combos, _ = cm.build_combos(brief_criteria(raw), platforms=["instagram"], feedback=feedback)
    bio_values = {c["axes"]["bio_keywords"] for c in combos}
    assert bio_values == {"뷰티", "glow"}
    # ...and never as an AND on the base, which would shrink every combo at once.
    assert "keywords_in_bio" not in base["instagram"]
    assert "dance" in base["instagram"]["exclude_keywords_in_bio"]


def test_identical_compares_canonically():
    a = {"instagram": {"location": ["KR"], "hashtags": ["a", "b"]}}
    b = {"instagram": {"hashtags": ["a", "b"], "location": ["KR"]}}
    assert cm.is_identical(a, b)
    assert not cm.is_identical(a, {"instagram": {"location": ["KR"]}})
    assert not cm.is_identical(None, a)


@pytest.mark.parametrize("platform", ["instagram", "tiktok"])
def test_full_mapping_is_schema_valid(platform):
    filters, _ = cm.map_criteria(brief_criteria(), platforms=[platform])
    filters_mod.validate_filters(platform, filters[platform])
