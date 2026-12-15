"""Caption match for a delivered creator's TikToks. No network."""

from __future__ import annotations

import importlib.util
from pathlib import Path

_PATH = Path(__file__).resolve().parents[1] / "plugins" / "creator-ops" / "post_watch.py"
_spec = importlib.util.spec_from_file_location("post_watch_under_test", _PATH)
assert _spec and _spec.loader
_mod = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_mod)
matching_post = _mod.matching_post
next_post_cursor = _mod.next_post_cursor
POST_LOOKBACK_SECONDS = _mod.POST_LOOKBACK_SECONDS
POST_PAGE_SIZE = _mod.POST_PAGE_SIZE

_DELIVERED = 1_700_000_000


def _video(aweme_id: str, created: int, desc: str) -> dict:
    return {"aweme_id": aweme_id, "create_time": created, "desc": desc}


def test_the_earliest_brand_tag_after_delivery_wins():
    url = matching_post(
        [
            _video("1", _DELIVERED - POST_LOOKBACK_SECONDS - 10, "#TheRaume before the window"),
            _video("2", _DELIVERED + 10, "routine #skincare"),
            _video("3", _DELIVERED + 50, "unbox #TheRaume"),
            _video("4", _DELIVERED + 80, "again #theraume"),
        ],
        handle="@mina",
        delivered_at=_DELIVERED,
        brand_tag="TheRaume",
    )
    assert url == "https://www.tiktok.com/@mina/video/3"


def test_a_brand_mention_is_not_one_hashtag():
    common = dict(handle="mina", delivered_at=_DELIVERED, brand_tag="TheRaume", brand_name="The Raume")
    assert (
        matching_post([_video("7", _DELIVERED - 10 * 86400, "trying the new @RAUME serum")], **common)
        == "https://www.tiktok.com/@mina/video/7"
    )
    assert (
        matching_post([_video("8", _DELIVERED + 5, "#microinfluencer #raume #skincare")], **common)
        == "https://www.tiktok.com/@mina/video/8"
    )
    assert (
        matching_post([_video("9", _DELIVERED + 5, "RAUME Collagen PDRN Core+ Jelly Mist")], **common)
        == "https://www.tiktok.com/@mina/video/9"
    )


def test_the_brand_it_is_given_is_the_one_that_matches():
    anua = dict(handle="mina", delivered_at=_DELIVERED, brand_tag="Anua", brand_name="Anua")
    assert matching_post([_video("7", _DELIVERED + 20, "trying @RAUME serum")], **anua) is None
    assert (
        matching_post([_video("8", _DELIVERED + 20, "gifted by @anua #skincare")], **anua)
        == "https://www.tiktok.com/@mina/video/8"
    )


def test_a_full_page_keeps_going_until_the_window_ends():
    recent = [_video(str(i), _DELIVERED + 100 - i, "x") for i in range(POST_PAGE_SIZE)]
    assert next_post_cursor(recent, False, 88, 0, _DELIVERED - POST_LOOKBACK_SECONDS) == 88
    old = [_video("1", _DELIVERED - POST_LOOKBACK_SECONDS - 50, "x")]
    assert next_post_cursor(old, True, 88, 0, _DELIVERED - POST_LOOKBACK_SECONDS) is None


def test_a_category_tag_is_not_this_campaign():
    assert (
        matching_post(
            [_video("9", _DELIVERED + 5, "#skincare #grwm")],
            handle="mina",
            delivered_at=_DELIVERED,
            brand_tag="TheRaume",
        )
        is None
    )


def test_a_url_already_saved_is_skipped():
    url = matching_post(
        [
            _video("3", _DELIVERED + 50, "#TheRaume"),
            _video("4", _DELIVERED + 80, "#TheRaume"),
        ],
        handle="mina",
        delivered_at=_DELIVERED,
        brand_tag="#TheRaume",
        used_urls=["https://www.tiktok.com/@mina/video/3?is_from_webapp=1"],
    )
    assert url == "https://www.tiktok.com/@mina/video/4"
