"""The gate: what a brief has to do before anyone may save or render it.

Each test takes a brief that passes and removes one thing, because the claim
being tested is "this omission is caught", not "this fixture is valid".
"""

from __future__ import annotations

from typing import Any

from research import COMPETITOR_KINDS, MarketResearchBrief, sanitize_brief

from .conftest import good_brief


def _problems(mutate) -> list[str]:
    raw: dict[str, Any] = good_brief()
    mutate(raw)
    return sanitize_brief(raw).problems


def _passes(mutate) -> bool:
    raw: dict[str, Any] = good_brief()
    mutate(raw)
    return sanitize_brief(raw).ok


def test_the_fixture_passes_the_gate() -> None:
    result = sanitize_brief(good_brief())
    assert result.ok, result.problems
    assert isinstance(result.brief, MarketResearchBrief)
    assert {c.kind for c in result.brief.competitors} == set(COMPETITOR_KINDS)


# ---------------------------------------------------------------------------
# Competitors — the failure mode the module exists to prevent
# ---------------------------------------------------------------------------


def test_two_competitor_kinds_is_not_a_competitive_picture() -> None:
    problems = _problems(
        lambda raw: raw["competitors"].__setitem__(
            slice(None), [c for c in raw["competitors"] if c["kind"] != "substitute"]
        )
    )
    assert any("경쟁 유형 누락" in p and "대체재" in p for p in problems)


def test_only_korean_brands_fails_both_missing_kinds() -> None:
    def only_k(raw: dict[str, Any]) -> None:
        raw["competitors"] = [c for c in raw["competitors"] if c["kind"] == "k_brand_in_us"]

    problems = _problems(only_k)
    assert len(problems) >= 1
    joined = " ".join(problems)
    assert "미국 브랜드" in joined and "대체재" in joined


# ---------------------------------------------------------------------------
# Segments — three *different* people
# ---------------------------------------------------------------------------


def test_two_segments_is_short_of_the_agreed_three() -> None:
    problems = _problems(lambda raw: raw.__setitem__("segments", raw["segments"][:2]))
    assert any("고객군 3장 필요" in p for p in problems)


def test_the_same_customer_written_twice_is_one_customer() -> None:
    def duplicate(raw: dict[str, Any]) -> None:
        raw["segments"][1] = dict(raw["segments"][0])

    problems = _problems(duplicate)
    assert any("중복" in p for p in problems)


def test_a_segment_with_no_reason_not_to_buy_is_a_hope() -> None:
    problems = _problems(
        lambda raw: raw["segments"][0].__setitem__("reasons_not_to_buy", [])
    )
    assert any("안 살 이유 없음" in p for p in problems)


# ---------------------------------------------------------------------------
# Position and citations
# ---------------------------------------------------------------------------


def test_a_price_band_with_no_page_behind_it_is_rejected() -> None:
    problems = _problems(lambda raw: raw["us_position"].__setitem__("evidence", []))
    assert any("근거 URL" in p for p in problems)


def test_a_bare_domain_is_not_evidence() -> None:
    # The schema drops non-http strings, so this lands on the same check.
    problems = _problems(
        lambda raw: raw["us_position"].__setitem__("evidence", ["sephora.com", "n/a"])
    )
    assert any("근거 URL" in p for p in problems)


# ---------------------------------------------------------------------------
# Compliance — class, blockers, claims
# ---------------------------------------------------------------------------


def test_product_class_is_required_by_the_schema() -> None:
    problems = _problems(lambda raw: raw["compliance"].pop("product_class"))
    assert any("product_class" in p for p in problems)


def test_an_invented_product_class_does_not_parse() -> None:
    problems = _problems(lambda raw: raw["compliance"].__setitem__("product_class", "medical_device"))
    assert any("product_class" in p for p in problems)


def test_a_class_with_no_reason_is_an_unexplained_verdict() -> None:
    problems = _problems(lambda raw: raw["compliance"].__setitem__("product_class_why", ""))
    assert any("product_class 근거" in p for p in problems)


def test_regulated_site_copy_with_an_empty_claims_list_means_compliance_never_ran() -> None:
    problems = _problems(lambda raw: raw["compliance"].__setitem__("claims", []))
    assert any("claims가 비었음" in p for p in problems)


def test_a_banned_claim_must_come_with_the_rewrite() -> None:
    problems = _problems(lambda raw: raw["compliance"]["claims"][0].__setitem__("safe_en", ""))
    assert any("safe_en" in p for p in problems)


def test_an_unsourced_blocker_belongs_in_gaps() -> None:
    problems = _problems(lambda raw: raw["compliance"]["blockers"][0].__setitem__("url", ""))
    assert any("출처 URL 없음" in p for p in problems)


def test_a_flagged_prop65_needs_the_page_it_came_from() -> None:
    def flag(raw: dict[str, Any]) -> None:
        raw["compliance"]["prop65"] = {
            "status": "flag",
            "note": "티타늄디옥사이드 경고",
            "ingredients": ["titanium dioxide"],
            "url": "",
        }

    assert any("Prop 65" in p for p in _problems(flag))


def test_unknown_severities_are_allowed_without_a_url() -> None:
    def soften(raw: dict[str, Any]) -> None:
        raw["compliance"]["blockers"][0]["severity"] = "unknown"
        raw["compliance"]["blockers"][0]["url"] = ""

    assert _passes(soften)


# ---------------------------------------------------------------------------
# Angles must agree with compliance
# ---------------------------------------------------------------------------


def test_an_angle_cannot_reuse_wording_compliance_just_banned() -> None:
    def resurrect(raw: dict[str, Any]) -> None:
        raw["compliance"]["claims"][0]["site_phrase"] = "whitening"
        raw["angles"][0]["hook_en"] = "Whitening in two weeks."

    assert any("compliance가 막은 문구" in p for p in _problems(resurrect))


def test_an_angle_for_a_segment_that_does_not_exist_is_caught() -> None:
    problems = _problems(lambda raw: raw["angles"][0].__setitem__("segment", "미국 남성 전체"))
    assert any("없는 고객군" in p for p in problems)


# ---------------------------------------------------------------------------
# Schema-level refusals
# ---------------------------------------------------------------------------


def test_unknown_keys_are_refused_rather_than_ignored() -> None:
    problems = _problems(lambda raw: raw.__setitem__("tam_usd", 4_000_000))
    assert any("tam_usd" in p for p in problems)


def test_a_voc_quote_without_a_link_is_not_evidence() -> None:
    problems = _problems(lambda raw: raw["voc"][0].__setitem__("url", "reddit"))
    assert any("voc" in p.lower() for p in problems)


def test_prose_instead_of_a_brief_is_rejected() -> None:
    result = sanitize_brief("여기 브리프입니다: 이 브랜드는 좋습니다")
    assert result.brief is None
    assert result.problems


# ---------------------------------------------------------------------------
# Channel activity — measured, and owed only by a new brief
# ---------------------------------------------------------------------------


def test_a_new_brief_needs_every_channel() -> None:
    problems = _problems(lambda raw: raw.__setitem__(
        "presence", [p for p in raw["presence"] if p["platform"] != "tiktok"]
    ))
    assert any("tiktok" in p for p in problems)


def test_an_old_brief_may_omit_channels() -> None:
    raw = good_brief()
    raw["presence"] = []
    assert sanitize_brief(raw, require_presence=False).ok


def test_a_measured_channel_without_a_page_is_refused() -> None:
    def blank_url(raw: dict[str, Any]) -> None:
        raw["presence"][0]["url"] = ""
        raw["presence"][0]["evidence"] = []

    problems = _problems(blank_url)
    assert any("instagram" in p and "url" in p for p in problems)


def test_the_same_platform_twice_is_not_two_channels() -> None:
    problems = _problems(lambda raw: raw["presence"].append(dict(raw["presence"][0])))
    assert any("중복" in p for p in problems)
