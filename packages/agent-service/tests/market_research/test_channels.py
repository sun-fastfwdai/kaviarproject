"""TikHub is the source for Instagram and TikTok. Amazon is not on that API.

The transport is a mock, so these tests never call api.tikhub.io. A missing
account is a ``none`` row. A failed call is not: the platform is left off the
measured list and the model's row stands.
"""

from __future__ import annotations

from datetime import datetime, timezone

import httpx
import pytest
from research.channels import (
    ChannelClient,
    apply_measured,
    handles_from_urls,
)

NOW = datetime(2026, 9, 27, tzinfo=timezone.utc)
RECENT = int(datetime(2026, 9, 1, tzinfo=timezone.utc).timestamp())
OLD = int(datetime(2025, 1, 1, tzinfo=timezone.utc).timestamp())

IG = "https://www.instagram.com/melixir_official/"
IG_FAN = "https://www.instagram.com/melixir_fan/"
TT = "https://www.tiktok.com/@melixir"
AMAZON = "https://www.amazon.com/s?k=melixir"


def _client(handler) -> ChannelClient:
    return ChannelClient("test-key", transport=httpx.MockTransport(handler), now=NOW)


def _ig_user(*, private: bool = False, media: int = 312, followers: int = 48200) -> dict:
    return {
        "code": 200,
        "data": {
            "user": {
                "username": "melixir_official",
                "follower_count": followers,
                "media_count": media,
                "is_private": private,
            }
        },
    }


def _ig_posts(stamp: int) -> dict:
    return {"code": 200, "data": {"items": [{"taken_at": stamp}]}}


def test_post_and_reel_urls_are_not_accounts() -> None:
    found = handles_from_urls(
        [
            "https://www.instagram.com/p/ABC123/",
            "https://www.instagram.com/reel/XYZ/",
            IG,
            "https://www.tiktok.com/@melixir/video/123",
            AMAZON,
        ]
    )
    assert found == {"instagram": ["melixir_official"], "tiktok": ["melixir"]}


async def test_a_recent_post_is_active_and_the_count_is_the_api_integer() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("fetch_user_posts"):
            return httpx.Response(200, json=_ig_posts(RECENT))
        return httpx.Response(200, json=_ig_user())

    rows = await _client(handler).measure([IG])

    assert len(rows) == 1
    row = rows[0]
    assert row["platform"] == "instagram"
    assert row["status"] == "active"
    assert row["followers"] == "48,200"
    assert row["items"] == "312"
    assert row["last_activity"] == "2026-09-01"
    assert "90일" in row["note"]
    assert row["evidence"] == [IG]


async def test_an_old_post_is_dormant() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("fetch_user_post"):
            return httpx.Response(
                200, json={"data": {"itemList": [{"createTime": OLD}]}}
            )
        return httpx.Response(
            200,
            json={
                "data": {
                    "userInfo": {
                        "user": {
                            "uniqueId": "melixir",
                            "secUid": "sec-1",
                            "privateAccount": False,
                        },
                        "stats": {"followerCount": 1204, "videoCount": 6},
                    }
                }
            },
        )

    rows = await _client(handler).measure([TT])

    assert rows[0]["status"] == "dormant"
    assert rows[0]["followers"] == "1,204"
    assert rows[0]["last_activity"] == "2025-01-01"


async def test_a_private_account_is_unknown_and_posts_are_not_fetched() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("fetch_user_posts"):
            raise AssertionError("posts must not be fetched for a private account")
        return httpx.Response(200, json=_ig_user(private=True, media=10, followers=1200))

    rows = await _client(handler).measure([IG])

    assert rows[0]["status"] == "unknown"
    assert "비공개" in rows[0]["note"]


async def test_zero_posts_is_dormant_without_a_posts_call() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("fetch_user_posts"):
            raise AssertionError("no posts to date")
        return httpx.Response(200, json=_ig_user(media=0, followers=40))

    rows = await _client(handler).measure([IG])

    assert rows[0]["status"] == "dormant"
    assert rows[0]["items"] == "0"
    assert "게시물이 없음" in rows[0]["note"]


async def test_not_found_is_none_and_a_second_handle_is_tried() -> None:
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        username = request.url.params.get("username") or ""
        seen.append(username)
        if username == "melixir_fan":
            return httpx.Response(400, text="User not found")
        if request.url.path.endswith("fetch_user_posts"):
            return httpx.Response(200, json=_ig_posts(RECENT))
        return httpx.Response(200, json=_ig_user())

    rows = await _client(handler).measure([IG_FAN, IG])

    assert rows[0]["status"] == "active"
    assert rows[0]["handle"] == "@melixir_official"
    assert "melixir_fan" in seen


async def test_a_found_account_stops_the_search_for_a_second_handle() -> None:
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        username = request.url.params.get("username") or ""
        seen.append(username)
        if request.url.path.endswith("fetch_user_posts"):
            return httpx.Response(200, json=_ig_posts(RECENT))
        return httpx.Response(200, json=_ig_user())

    await _client(handler).measure([IG, IG_FAN])

    assert "melixir_fan" not in seen


async def test_a_down_api_is_not_recorded_as_no_account() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, text="down")

    client = _client(handler)
    assert await client.measure([IG]) == []
    assert client.calls.count("/api/v1/instagram/v2/fetch_user_info") == 3


async def test_a_retryable_status_is_retried_then_read() -> None:
    attempts = {"n": 0}

    def handler(_request: httpx.Request) -> httpx.Response:
        attempts["n"] += 1
        if attempts["n"] == 1:
            return httpx.Response(503, text="busy")
        return httpx.Response(200, json=_ig_user(media=0, followers=40))

    rows = await _client(handler).measure([IG])

    assert attempts["n"] == 2
    assert rows[0]["status"] == "dormant"


def test_measured_rows_replace_the_model_and_amazon_stays(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("TIKHUB_API_KEY", raising=False)
    assert ChannelClient.from_env() is None

    amazon = {
        "platform": "amazon",
        "status": "active",
        "handle": "Melixir",
        "url": AMAZON,
        "items": "4",
        "note": "리셀러 리스팅이 첫인상이다. 브랜드가 가격을 통제하지 못한다.",
    }
    raw = {
        "presence": [
            {
                "platform": "instagram",
                "status": "active",
                "followers": "1",
                "handle": "@wrong",
                "note": "이미 영어로 말할 자리가 있다. 팔로워가 미국 구매자인지는 모른다.",
            },
            amazon,
        ]
    }
    measured = [
        {
            "platform": "instagram",
            "status": "active",
            "handle": "@melixir_official",
            "followers": "48,200",
            "url": IG,
        }
    ]

    merged = apply_measured(raw, measured)

    by_platform = {row["platform"]: row for row in merged["presence"]}
    assert by_platform["instagram"]["followers"] == "48,200"
    assert by_platform["instagram"]["handle"] == "@melixir_official"
    assert "영어로 말할 자리" in by_platform["instagram"]["note"]
    assert by_platform["amazon"] == amazon
    assert [row["platform"] for row in merged["presence"]] == ["instagram", "amazon"]
