"""TikHub client: response shape, the locked list hidden in a 200, quota, retries.

Runs against httpx.MockTransport — the same seam ``ascent.fetch`` uses — so the
parsing is exercised on real response shapes without touching the network. The
payload shapes here were copied from live calls, including the two that cost us
money to learn: a private following list arrives as a successful empty page, and
the cursor only advances when it is sent back as ``minCursor``.
"""

from __future__ import annotations

import os
import sys

import httpx
import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))
sys.path.insert(0, os.path.dirname(__file__))

from graph_fakes import following_payload, locked_payload, user_item  # noqa: E402

from ascent.graph.tikhub import (  # noqa: E402
    OutOfQuota,
    PrivateFollowing,
    TikHubClient,
    TikHubError,
    parse_following_page,
    parse_profile,
)

SEC = "MS4wLjABAAAAeYWIzk25"


def _client(handler, **kwargs) -> TikHubClient:
    return TikHubClient(
        "test-key", transport=httpx.MockTransport(handler), sleep=_no_sleep, **kwargs
    )


async def _no_sleep(_seconds: float) -> None:
    return None


def test_parse_pulls_profile_and_stats_from_one_page() -> None:
    payload = following_payload(
        [user_item("rachel.m.haynes", name="RACHEL", bio="beauty 📍los angeles", followers=1947)],
        "page-2",
    )
    page = parse_following_page(payload)
    assert page.has_more is True
    assert page.next_page_id == "page-2"
    user = page.users[0]
    assert (user.username, user.name, user.followers) == ("rachel.m.haynes", "RACHEL", 1947)
    assert user.bio.startswith("beauty")


def test_every_person_on_a_page_carries_their_sec_uid() -> None:
    # This is what makes expansion cheap: anyone we collect can later be walked
    # without paying for a profile lookup first.
    page = parse_following_page(following_payload([user_item("a")], None))
    assert page.users[0].sec_uid == "sec-a"


def test_avatar_is_taken_from_the_page_at_the_largest_size() -> None:
    # The profile URL is derivable from the handle; the avatar is not, and buying
    # it back later is a paid call per account. The page already carries it.
    page = parse_following_page(following_payload([user_item("a")], None))
    assert page.users[0].avatar_url.endswith("~1080x1080.jpeg")


def test_a_page_without_pictures_leaves_the_avatar_empty() -> None:
    page = parse_following_page(following_payload([user_item("a", avatar=False)], None))
    assert page.users[0].avatar_url == ""


def test_avatar_falls_back_to_a_smaller_size() -> None:
    payload = following_payload([user_item("a", avatar=False)], None)
    payload["data"]["userList"][0]["user"]["avatarThumb"] = "https://cdn/a~100x100.jpeg"
    page = parse_following_page(payload)
    assert page.users[0].avatar_url == "https://cdn/a~100x100.jpeg"


def test_locked_following_list_is_an_error_not_an_empty_page() -> None:
    # Live behaviour: HTTP 200, statusCode 10222, empty userList. Read literally
    # it looks like the walk finished, which would mark the seed expanded with
    # nobody collected and never retry it.
    with pytest.raises(PrivateFollowing):
        parse_following_page(locked_payload())


def test_last_page_has_no_cursor() -> None:
    payload = {"data": {"userList": [], "hasMore": False, "minCursor": 123, "statusCode": 0}}
    assert parse_following_page(payload).next_page_id is None


def test_username_is_normalised_and_blank_rows_dropped() -> None:
    payload = following_payload([user_item("@MixedCase"), {"user": {}, "stats": {}}], None)
    page = parse_following_page(payload)
    assert [u.username for u in page.users] == ["mixedcase"]


def test_profile_reports_cost_and_lock_together() -> None:
    payload = {
        "data": {
            "userInfo": {
                "user": {
                    "uniqueId": "byamandaleee",
                    "secUid": SEC,
                    "followingVisibility": 2,
                    "privateAccount": False,
                },
                "stats": {"followerCount": 24900, "followingCount": 379},
            }
        }
    }
    profile = parse_profile(payload)
    assert (profile.sec_uid, profile.following) == (SEC, 379)
    assert profile.following_locked is True
    assert profile.private is False


def test_public_following_list_is_visibility_one() -> None:
    payload = {
        "data": {
            "userInfo": {
                "user": {"uniqueId": "sonia.raee", "secUid": SEC, "followingVisibility": 1},
                "stats": {"followerCount": 6684, "followingCount": 386},
            }
        }
    }
    assert parse_profile(payload).following_locked is False


async def test_balance_converts_credit_into_requests() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["Authorization"] == "Bearer test-key"
        return httpx.Response(200, json={"user_data": {"balance": 1.0, "free_credit": 0.05}})

    assert await _client(handler).balance() == 1050


async def test_cursor_is_min_time_and_page_token() -> None:
    seen: list[tuple[str, str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        p = request.url.params
        seen.append((p.get("min_time"), p.get("page_token"), p.get("sec_user_id")))
        return httpx.Response(200, json=following_payload([user_item("a")], None))

    client = _client(handler)
    await client.following_page(SEC)
    await client.following_page(SEC, '{"t":1782365571,"p":"tok"}')
    # A digits-only id is a web minCursor. The app endpoint cannot resume it.
    await client.following_page(SEC, "1782365571")
    assert seen == [
        ("0", "", SEC),
        ("1782365571", "tok", SEC),
        ("0", "", SEC),
    ]


def test_app_following_page_parses_users_and_cursor() -> None:
    from ascent.graph.tikhub import parse_following_page

    page = parse_following_page(
        {
            "data": {
                "followings": [
                    {
                        "unique_id": "MayMer",
                        "nickname": "May",
                        "signature": "ugc 📍la",
                        "follower_count": 501,
                        "following_count": 394,
                        "total_favorited": 228031,
                        "aweme_count": 12,
                        "secret": 0,
                        "sec_uid": "sec-may",
                        "avatar_larger": {"url_list": ["https://cdn.example/a.jpg"]},
                    }
                ],
                "has_more": True,
                "min_time": 1786626099,
                "next_page_token": "next",
                "status_code": 0,
            }
        }
    )
    assert page.has_more is True
    assert page.next_page_id == '{"t":1786626099,"p":"next"}'
    assert page.users[0].username == "maymer"
    assert page.users[0].followers == 501
    assert page.users[0].following == 394
    assert page.users[0].sec_uid == "sec-may"
    assert page.users[0].avatar_url == "https://cdn.example/a.jpg"


async def test_following_page_is_fetched_by_sec_uid() -> None:
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.url.params.get("sec_user_id"))
        return httpx.Response(200, json=following_payload([], None))

    await _client(handler).following_page(SEC)
    assert seen == [SEC]


async def test_profile_is_looked_up_by_handle() -> None:
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.url.params.get("uniqueId"))
        return httpx.Response(200, json={"data": {"userInfo": {"user": {}, "stats": {}}}})

    await _client(handler).profile("@sonia.raee")
    assert seen == ["sonia.raee"]


async def test_402_is_out_of_quota() -> None:
    client = _client(lambda _r: httpx.Response(402, json={"detail": "InsufficientFunds"}))
    with pytest.raises(OutOfQuota):
        await client.following_page(SEC)


async def test_a_balance_complaint_in_any_4xx_is_out_of_quota() -> None:
    client = _client(lambda _r: httpx.Response(403, json={"detail": "Insufficient balance"}))
    with pytest.raises(OutOfQuota):
        await client.following_page(SEC)


async def test_transient_5xx_retries_then_succeeds() -> None:
    calls = {"n": 0}

    def handler(_request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        if calls["n"] < 3:
            return httpx.Response(503)
        return httpx.Response(200, json=following_payload([user_item("a")], None))

    page = await _client(handler).following_page(SEC)
    assert calls["n"] == 3
    assert len(page.users) == 1


async def test_retries_give_up_and_raise() -> None:
    client = _client(lambda _r: httpx.Response(500))
    with pytest.raises(TikHubError):
        await client.following_page(SEC)
