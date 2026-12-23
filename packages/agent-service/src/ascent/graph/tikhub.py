"""TikHub TikTok API client — balance gate, profile lookup, following pagination.

Measured behaviour this client encodes (verified against the live API):

- A locked following list does **not** come back as an HTTP error. It is
  ``HTTP 200`` with ``statusCode: 10222`` and an empty ``userList``, and it is
  billed. Read as-is it looks like "the list ended", which would mark the seed
  expanded with nobody collected, so the status code is checked explicitly.
- The web ``fetch_user_follow`` endpoint now answers HTTP 400 ("please retry",
  not billed) for a normal ``secUid``. Following lists are read from the app
  v3 endpoint instead: ``count`` stays at 20, and the next page is the
  ``min_time`` plus ``next_page_token`` from the previous response. A stored
  web ``minCursor`` (digits only) cannot be sent there, so that seed restarts
  at the first page; accounts already stored are deduped.
- ``fetch_user_profile`` takes the handle directly (``uniqueId``) and returns
  ``secUid``, ``followingCount`` and ``followingVisibility`` together, so one
  call tells us what a seed will cost and whether it is walkable at all.
- The following page carries each person's whole profile inline, including
  ``secUid`` — everyone we collect is expandable later without a profile call.
  It also carries the avatar in three sizes. A profile URL is just
  ``tiktok.com/@handle`` and is never stored, but the avatar is a signed CDN
  link that cannot be derived, so it is taken from the page we already paid for
  rather than bought back one account at a time.
- Balance is money, not requests. ``get_user_info`` returns dollars; requests
  are the unit the crawl budgets in, so it is converted at base price.
"""

from __future__ import annotations

import asyncio
import json
import logging
from dataclasses import dataclass, field
from typing import Any

__all__ = [
    "BASE_URL",
    "COST_PER_REQUEST",
    "PAGE_SIZE",
    "FollowingPage",
    "OutOfQuota",
    "PrivateFollowing",
    "Profile",
    "RawAccount",
    "TikHubClient",
    "TikHubError",
    "parse_following_page",
    "parse_profile",
]

logger = logging.getLogger("ascent.graph.tikhub")

BASE_URL = "https://api.tikhub.io"
PAGE_SIZE = 20
TIMEOUT_S = 40.0
MAX_ATTEMPTS = 3
RETRY_STATUSES = {429, 500, 502, 503, 504}

#: TikTok's code for "this account hides who it follows". Arrives inside a 200.
PRIVATE_FOLLOWING_CODE = 10222

#: Base list price. Volume discounts only make the real cost lower, so budgeting
#: at this rate never overspends.
COST_PER_REQUEST = 0.001

FOLLOWING_PATH = "/api/v1/tiktok/app/v3/fetch_user_following_list"
POSTS_PATH = "/api/v1/tiktok/app/v3/fetch_user_post_videos"
PROFILE_PATH = "/api/v1/tiktok/web/fetch_user_profile"
BALANCE_PATH = "/api/v1/tikhub/user/get_user_info"


class TikHubError(Exception):
    def __init__(self, message: str, status: int | None = None) -> None:
        super().__init__(message)
        self.status = status


class PrivateFollowing(TikHubError):
    """The account hides its following list. Permanent; do not retry."""


class OutOfQuota(TikHubError):
    """No credit left."""


@dataclass
class RawAccount:
    """One person from a following page, flattened from user + stats."""

    username: str
    name: str = ""
    bio: str = ""
    followers: int = 0
    #: None when the source did not carry a following count, which is not the
    #: same as zero — it decides whether this person is worth walking.
    following: int | None = None
    hearts: int = 0
    videos: int = 0
    diggs: int = 0
    friends: int = 0
    verified: bool = False
    tt_seller: bool = False
    private: bool = False
    #: TikTok's opaque per-user id. The following endpoint needs it, and every
    #: page hands it out, so a seed found this way costs no profile lookup.
    sec_uid: str = ""
    #: CDN link to the profile picture. Unlike the profile URL, this cannot be
    #: rebuilt from the handle, and fetching it later is a paid call per account
    #: — so it is taken now, while the following page is already giving it away.
    #: The link is signed and expires; treat it as a source to copy from, not as
    #: durable storage.
    avatar_url: str = ""
    #: Link-in-bio URL when the API or the signature carried one. Used later to
    #: scrape a city the bio itself never stated.
    bio_link: str = ""
    #: Two-letter country the account is registered in (``US``, ``GB``). The app
    #: following page carries it for everyone; most bios never name a place, so
    #: this is the only country signal for about half the UGC accounts.
    region: str = ""


@dataclass
class Profile:
    """What one profile call tells us before we commit to walking someone."""

    username: str
    sec_uid: str = ""
    followers: int = 0
    following: int | None = None
    private: bool = False
    #: True when `followingVisibility` is anything but public. Walking such an
    #: account returns nothing and still costs a request.
    following_locked: bool = False
    bio_link: str = ""


@dataclass
class FollowingPage:
    users: list[RawAccount] = field(default_factory=list)
    next_page_id: str | None = None
    has_more: bool = False


def _int(value: Any) -> int:
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return 0


def _opt_int(value: Any) -> int | None:
    if value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _bio_link(user: dict[str, Any]) -> str:
    """TikHub nests the link as ``bioLink: {link, risk}``; older shapes are flat."""
    raw = user.get("bioLink")
    if isinstance(raw, dict):
        return str(raw.get("link") or "").strip()
    if isinstance(raw, str):
        return raw.strip()
    return ""


def _avatar(user: dict[str, Any]) -> str:
    """Best available profile picture, largest first.

    TikTok sends three sizes and does not always send all three, so the fallback
    chain is what keeps a thumbnail rather than nothing.
    """
    for key in ("avatarLarger", "avatarMedium", "avatarThumb"):
        url = str(user.get(key) or "").strip()
        if url:
            return url
    return ""


def _account(item: dict[str, Any]) -> RawAccount | None:
    user = item.get("user") or {}
    stats = item.get("stats") or {}
    username = str(user.get("uniqueId") or "").strip().lstrip("@").lower()
    if not username:
        return None
    return RawAccount(
        username=username,
        name=str(user.get("nickname") or ""),
        bio=str(user.get("signature") or ""),
        followers=_int(stats.get("followerCount")),
        following=_opt_int(stats.get("followingCount")),
        hearts=_int(stats.get("heartCount") or stats.get("heart")),
        videos=_int(stats.get("videoCount")),
        diggs=_int(stats.get("diggCount")),
        friends=_int(stats.get("friendCount")),
        verified=bool(user.get("verified")),
        tt_seller=bool(user.get("ttSeller")),
        private=bool(user.get("privateAccount") or user.get("secret")),
        sec_uid=str(user.get("secUid") or ""),
        avatar_url=_avatar(user),
        bio_link=_bio_link(user),
        region=str(user.get("region") or "").strip().upper(),
    )


def _app_avatar(user: dict[str, Any]) -> str:
    for key in ("avatar_larger", "avatar_medium", "avatar_300x300", "avatar_thumb"):
        raw = user.get(key)
        if isinstance(raw, dict):
            urls = raw.get("url_list") or []
            if urls and str(urls[0] or "").strip():
                return str(urls[0]).strip()
        elif isinstance(raw, str) and raw.strip():
            return raw.strip()
    return ""


def _app_bio_link(user: dict[str, Any]) -> str:
    for key in ("bio_url", "bio_link", "bio_secure_url"):
        raw = user.get(key)
        if isinstance(raw, str) and raw.strip():
            return raw.strip()
        if isinstance(raw, dict):
            link = str(raw.get("link") or raw.get("url") or "").strip()
            if link:
                return link
    return ""


def _app_account(user: dict[str, Any]) -> RawAccount | None:
    username = str(user.get("unique_id") or "").strip().lstrip("@").lower()
    if not username:
        return None
    return RawAccount(
        username=username,
        name=str(user.get("nickname") or ""),
        bio=str(user.get("signature") or ""),
        followers=_int(user.get("follower_count")),
        following=_opt_int(user.get("following_count")),
        hearts=_int(user.get("total_favorited")),
        videos=_int(user.get("aweme_count")),
        diggs=_int(user.get("favoriting_count")),
        verified=bool(user.get("custom_verify") or user.get("enterprise_verify_reason")),
        private=bool(_int(user.get("secret"))),
        sec_uid=str(user.get("sec_uid") or ""),
        avatar_url=_app_avatar(user),
        bio_link=_app_bio_link(user),
        region=str(user.get("region") or "").strip().upper(),
    )


def cursor_params(page_id: str | None) -> tuple[int, str]:
    """``min_time`` and ``page_token`` for the app following endpoint.

    A digits-only id is a cursor from the old web endpoint. That API no longer
    answers, and the app endpoint cannot resume it, so the walk starts over.
    """
    if not page_id or str(page_id).isdigit():
        return 0, ""
    try:
        data = json.loads(page_id)
    except json.JSONDecodeError:
        return 0, ""
    if not isinstance(data, dict):
        return 0, ""
    return _int(data.get("t")), str(data.get("p") or "")


def _parse_app_following(data: dict[str, Any]) -> FollowingPage:
    status = _int(data.get("status_code"))
    users = [a for a in (_app_account(u) for u in data.get("followings") or []) if a is not None]
    if status and not users:
        msg = str(data.get("status_msg") or "").strip()
        raise TikHubError(f"following list status {status} {msg}".strip(), 200)
    has_more = bool(data.get("has_more"))
    token = str(data.get("next_page_token") or "")
    min_time = _int(data.get("min_time"))
    next_page_id = None
    if has_more and (token or min_time):
        next_page_id = json.dumps({"t": min_time, "p": token}, separators=(",", ":"))
    return FollowingPage(users=users, next_page_id=next_page_id, has_more=has_more)


def parse_following_page(payload: dict[str, Any]) -> FollowingPage:
    """Flatten one following response.

    Shape: ``{"data": {"userList": [{"user": {...}, "stats": {...}}],
    "hasMore": bool, "minCursor": int, "statusCode": int}}``.

    Raises :class:`PrivateFollowing` on the locked-list status code, which
    otherwise reads as a perfectly normal empty page.
    """
    data = payload.get("data") or {}
    if "followings" in data:
        return _parse_app_following(data)
    if _int(data.get("statusCode")) == PRIVATE_FOLLOWING_CODE:
        raise PrivateFollowing("following list is private", 200)

    users = [a for a in (_account(i) for i in data.get("userList") or []) if a is not None]
    has_more = bool(data.get("hasMore"))
    cursor = data.get("minCursor")
    return FollowingPage(
        users=users,
        next_page_id=str(cursor) if has_more and cursor else None,
        has_more=has_more,
    )


def parse_profile(payload: dict[str, Any]) -> Profile:
    """Flatten one profile response into the three facts a seed pick needs."""
    info = (payload.get("data") or {}).get("userInfo") or {}
    user = info.get("user") or {}
    stats = info.get("stats") or {}
    visibility = user.get("followingVisibility")
    return Profile(
        username=str(user.get("uniqueId") or "").strip().lstrip("@").lower(),
        sec_uid=str(user.get("secUid") or ""),
        followers=_int(stats.get("followerCount")),
        following=_opt_int(stats.get("followingCount")),
        private=bool(user.get("privateAccount") or user.get("secret")),
        following_locked=visibility is not None and _int(visibility) != 1,
        bio_link=_bio_link(user),
    )


class TikHubClient:
    """Thin async client. ``transport`` is an httpx MockTransport in tests."""

    def __init__(
        self,
        api_key: str,
        *,
        transport: Any = None,
        timeout: float = TIMEOUT_S,
        sleep: Any = None,
    ) -> None:
        if not api_key:
            raise RuntimeError("TIKHUB_API_KEY is not set")
        self._api_key = api_key
        self._transport = transport
        self._timeout = timeout
        self._sleep = sleep or asyncio.sleep
        #: Every request this client actually sent. The run's budget is counted
        #: by the caller, but this makes "did we hit the network at all?"
        #: assertable in tests.
        self.calls: list[str] = []

    def use_key(self, api_key: str) -> None:
        """Swap the bearer token. The next request uses it; in-flight ones do not."""
        key = api_key.strip()
        if not key:
            raise RuntimeError("TIKHUB_API_KEY is not set")
        self._api_key = key

    async def _get(self, path: str, params: dict[str, Any]) -> dict[str, Any]:
        import httpx

        url = f"{BASE_URL}{path}"
        headers = {"Authorization": f"Bearer {self._api_key}", "accept": "application/json"}
        last_error: TikHubError | None = None
        async with httpx.AsyncClient(timeout=self._timeout, transport=self._transport) as client:
            for attempt in range(MAX_ATTEMPTS):
                self.calls.append(path)
                resp = await client.get(url, params=params, headers=headers)
                if resp.status_code == 402:
                    raise OutOfQuota(f"{path}: no credit left", 402)
                if resp.status_code in RETRY_STATUSES:
                    last_error = TikHubError(f"{path}: HTTP {resp.status_code}", resp.status_code)
                    if attempt < MAX_ATTEMPTS - 1:
                        await self._sleep(1.5 * (attempt + 1))
                        continue
                    raise last_error
                if resp.status_code >= 400:
                    body = resp.text[:200]
                    if "balance" in body.lower() or "insufficient" in body.lower():
                        raise OutOfQuota(f"{path}: {body}", resp.status_code)
                    raise TikHubError(f"{path}: HTTP {resp.status_code} {body}", resp.status_code)
                return resp.json()
        raise last_error or TikHubError(f"{path}: retries exhausted")

    async def balance(self) -> int:
        """Requests we can still afford.

        TikHub bills in dollars, the crawl budgets in requests, so the credit is
        divided by the base price. Volume discounts push the real price below
        that, which makes this a floor rather than an overestimate.
        """
        payload = await self._get(BALANCE_PATH, {})
        user = payload.get("user_data") or {}
        credit = float(user.get("balance") or 0) + float(user.get("free_credit") or 0)
        return int(credit / COST_PER_REQUEST)

    async def user_posts(self, username: str, count: int = PAGE_SIZE) -> list[dict[str, Any]]:
        """One page of a creator's latest videos. Costs one request."""
        data = await self.user_post_page(username, 0, count)
        videos = data.get("aweme_list") or []
        return [video for video in videos if isinstance(video, dict)]

    async def user_post_page(
        self, username: str, max_cursor: Any = 0, count: int = PAGE_SIZE
    ) -> dict[str, Any]:
        """One page of videos plus the cursor for the page after it. Costs one request."""
        payload = await self._get(
            POSTS_PATH,
            {
                "unique_id": username.lstrip("@"),
                "count": min(count, PAGE_SIZE),
                "max_cursor": max_cursor,
                "sort_type": 0,
            },
        )
        data = payload.get("data") or {}
        return data if isinstance(data, dict) else {}

    async def profile(self, username: str) -> Profile:
        """Look one account up by handle. Costs one request."""
        payload = await self._get(PROFILE_PATH, {"uniqueId": username.lstrip("@")})
        profile = parse_profile(payload)
        logger.info(
            "profile @%s following=%s locked=%s",
            username,
            profile.following,
            profile.following_locked,
        )
        return profile

    async def following_page(
        self, sec_uid: str, page_id: str | None = None, count: int = PAGE_SIZE
    ) -> FollowingPage:
        """One page of a following list. Costs one request."""
        min_time, page_token = cursor_params(page_id)
        params: dict[str, Any] = {
            "sec_user_id": sec_uid,
            "count": min(count, PAGE_SIZE),
            "min_time": min_time,
            "page_token": page_token,
        }
        payload = await self._get(FOLLOWING_PATH, params)
        page = parse_following_page(payload)
        logger.info(
            "following page users=%d has_more=%s next=%s",
            len(page.users),
            page.has_more,
            (page.next_page_id or "-")[:16],
        )
        return page
