"""Production modes and the compliance screen.

Mock is the default and must spend nothing: no network call ever leaves the
process, and the flow is still fully exercisable because the mock writes a
real file. The screen is one implementation shared by every English write, so
it is tested once here and relied on everywhere else.
"""

from __future__ import annotations

import pytest

from kit import (
    AssetMission,
    ProduceError,
    build_still_prompt,
    produce_still,
    produce_video,
    screen_from_brief,
)
from kit import produce as produce_module
from market_research.conftest import good_brief

from .conftest import BANNED_PHRASE


def _mission(**overrides) -> AssetMission:
    base = dict(
        name="bag-walk",
        point="calm",
        channel="tiktok",
        visual="토트백에 참을 다는 클로즈업",
        hook_en="Wear it on your bag.",
    )
    return AssetMission(**{**base, **overrides})


# ---------------------------------------------------------------------------
# Modes
# ---------------------------------------------------------------------------


async def test_mock_still_never_touches_the_network(env, monkeypatch) -> None:
    def explode(*_a, **_k):
        raise AssertionError("live generation was called in mock mode")

    monkeypatch.setattr(produce_module, "_generate_still_live", explode)
    asset = await produce_still("kit-1", _mission(), product_name="Bord")
    assert asset.mode == "mock"
    assert (env / "assets" / asset.filename).exists()


async def test_live_still_without_a_key_is_a_refusal_not_a_crash(env, monkeypatch) -> None:
    monkeypatch.setenv("MARKETING_MODE", "live")
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    with pytest.raises(ProduceError, match="GEMINI_API_KEY"):
        await produce_still("kit-1", _mission())


def test_unset_mode_is_live_only_when_a_key_is_present(monkeypatch) -> None:
    """The board should actually render a still when a key exists.

    Explicit ``mock`` still wins (tests, CI). With no MARKETING_MODE, a key
    means live and a missing key means mock — so local runs with GEMINI_API_KEY
    produce a real image without anyone flipping an extra flag.
    """
    monkeypatch.delenv("MARKETING_MODE", raising=False)
    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    assert produce_module.marketing_mode() == "live"
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    assert produce_module.marketing_mode() == "mock"
    monkeypatch.setenv("MARKETING_MODE", "mock")
    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    assert produce_module.marketing_mode() == "mock"


async def test_live_video_is_refused_until_async_jobs_exist(env, monkeypatch) -> None:
    monkeypatch.setenv("MARKETING_VIDEO_MODE", "live")
    with pytest.raises(ProduceError, match="비동기"):
        await produce_video("kit-1", _mission())
    monkeypatch.setenv("MARKETING_VIDEO_MODE", "mock")
    asset = await produce_video("kit-1", _mission())
    assert asset.mode == "mock" and (env / "assets" / asset.filename).exists()


def test_the_prompt_is_the_approved_brief_plus_the_redo_note() -> None:
    mission = _mission(review_note="배경 밝게")
    prompt = build_still_prompt("Bord", mission, note=mission.review_note)
    assert "토트백에 참을 다는 클로즈업" in prompt
    assert "Wear it on your bag." in prompt
    assert "배경 밝게" in prompt
    assert "No typography" in prompt


# ---------------------------------------------------------------------------
# The screen
# ---------------------------------------------------------------------------


def test_the_screen_carries_banned_and_rephrase_but_not_ok() -> None:
    screen = screen_from_brief(good_brief())
    assert BANNED_PHRASE in screen.phrases
    assert "병풀 70% 함유" not in screen.phrases  # graded ok


def test_hits_are_case_insensitive_substrings_plus_the_kits_own_avoid() -> None:
    screen = screen_from_brief(good_brief())
    assert screen.hits(f"our {BANNED_PHRASE} line") == [BANNED_PHRASE]
    assert screen.hits("perfectly clean copy") == []
    assert screen.hits("a WHITENING serum", extra_avoid=["whitening"]) == ["whitening"]


def test_problems_name_the_field_that_broke() -> None:
    screen = screen_from_brief(good_brief())
    problems = screen.problems({"caption_en": f"buy {BANNED_PHRASE}", "hook_en": "fine"})
    assert len(problems) == 1
    assert problems[0].startswith("`caption_en`")


def test_a_missing_brief_screens_nothing() -> None:
    assert screen_from_brief(None).hits("anything at all") == []
