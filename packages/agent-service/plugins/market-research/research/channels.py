"""Instagram and TikTok activity, measured through TikHub.

The page fetch cannot read either profile: Instagram sits behind a login wall
and TikTok behind a script. TikHub already answers both with the key the graph
crawl uses (``TIKHUB_API_KEY``). One profile call plus, when the account is
public and has posts, one posts call. That is the whole check.

Amazon is not a TikHub platform. This module does not pretend otherwise — an
Amazon URL is left for the page fetch, and the brief's Amazon row stays the
model's.

``active`` means the newest post is inside :data:`ACTIVE_WITHIN_DAYS`. Older
than that, or an account with nothing posted, is ``dormant``. An account the
API cannot find is ``none``. A call that failed, or a private account whose
posts we cannot date, is ``unknown`` — a failure is not evidence of absence.

Counts are the API's integers, grouped (``48,200``). The "don't round 12.4K"
rule is about a number a page printed; here the integer is what the source said.
"""

from __future__ import annotations

import logging
import os
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Optional

__all__ = [
    "ACTIVE_WITHIN_DAYS",
    "ChannelClient",
    "apply_measured",
    "format_measured",
    "handles_from_urls",
]

logger = logging.getLogger("ascent.research.channels")

BASE_URL = "https://api.tikhub.io"
TIMEOUT_S = 30.0
MAX_ATTEMPTS = 3
RETRY_STATUSES = {429, 500, 502, 503, 504}

#: A post inside this window is "still posting". Named because the status is a
#: judgment and the window is the whole of it.
ACTIVE_WITHIN_DAYS = 90

#: One spare candidate per platform. The site's own link is tried first; a
#: second handle is only fetched when the first account does not exist.
MAX_CANDIDATES = 2

TIKTOK_PROFILE = "/api/v1/tiktok/web/fetch_user_profile"
TIKTOK_POSTS = "/api/v1/tiktok/web/fetch_user_post"
INSTAGRAM_PROFILE = "/api/v1/instagram/v2/fetch_user_info"
INSTAGRAM_POSTS = "/api/v1/instagram/v2/fetch_user_posts"

_PLATFORM_ORDER = {"instagram": 0, "tiktok": 1, "amazon": 2}

_IG_HANDLE = re.compile(
    r"instagram\.com/(?!p/|reel/|reels/|stories/|explore/|accounts/|about/)@?([A-Za-z0-9._]+)",
    re.IGNORECASE,
)
_TT_HANDLE = re.compile(r"tiktok\.com/@([A-Za-z0-9._]+)", re.IGNORECASE)
_AMAZON = re.compile(r"amazon\.", re.IGNORECASE)


class ChannelError(RuntimeError):
    """TikHub answered, but not with an account. ``missing`` is a real none."""

    def __init__(self, message: str, *, missing: bool = False) -> None:
        super().__init__(message)
        self.missing = missing


@dataclass
class _Account:
    platform: str
    handle: str
    followers: int
    items: int
    private: bool
    #: None when the posts call did not run or did not date anything.
    last_post: Optional[datetime] = None
    posts_unreadable: bool = False


def handles_from_urls(urls: list[str]) -> dict[str, list[str]]:
    """Profile handles in first-seen order, split by platform.

    Post and reel URLs are skipped: ``instagram.com/p/…`` is not an account,
    and ``tiktok.com/@name/video/…`` still yields ``name``.
    """
    found: dict[str, list[str]] = {"instagram": [], "tiktok": []}
    for url in urls:
        text = str(url or "")
        ig = _IG_HANDLE.search(text)
        if ig:
            _add(found["instagram"], ig.group(1))
            continue
        tt = _TT_HANDLE.search(text)
        if tt:
            _add(found["tiktok"], tt.group(1))
    return found


def amazon_urls(urls: list[str]) -> list[str]:
    """Amazon links, which TikHub cannot look up."""
    seen: dict[str, None] = {}
    for url in urls:
        if url and _AMAZON.search(url):
            seen.setdefault(url, None)
    return list(seen)


def apply_measured(raw: dict[str, Any], measured: list[dict[str, Any]]) -> dict[str, Any]:
    """Replace Instagram and TikTok rows with what TikHub returned.

    A row the API did not measure (Amazon, or a call that failed) is left as
    the model wrote it. Measured platforms the model omitted are inserted.
    """
    if not measured:
        return raw
    incoming = {row["platform"]: row for row in measured if row.get("platform")}
    kept: list[Any] = []
    seen: set[str] = set()
    for row in raw.get("presence") or []:
        platform = row.get("platform") if isinstance(row, dict) else None
        if platform in incoming:
            merged = dict(incoming[platform])
            # The measured row carries a stamp ("TikHub. 최근 게시 …"). The
            # model's note is the analysis, and that is what the screen shows.
            model_note = row.get("note") if isinstance(row, dict) else ""
            if isinstance(model_note, str) and model_note.strip():
                merged["note"] = model_note.strip()
            kept.append(merged)
            seen.add(platform)
        else:
            kept.append(row)
    for platform, row in incoming.items():
        if platform not in seen:
            kept.append(row)
    kept.sort(key=lambda row: _PLATFORM_ORDER.get(str(row.get("platform")), 9))
    return {**raw, "presence": kept}


def format_measured(rows: list[dict[str, Any]]) -> str:
    """The block the model is told to copy. Empty when nothing was measured."""
    if not rows:
        return ""
    lines = []
    for row in rows:
        lines.append(
            " · ".join(
                [
                    str(row.get("platform") or ""),
                    str(row.get("status") or ""),
                    str(row.get("handle") or ""),
                    str(row.get("url") or ""),
                    f"followers {row.get('followers') or '—'}",
                    f"items {row.get('items') or '—'}",
                    f"last {row.get('last_activity') or '—'}",
                    str(row.get("note") or ""),
                ]
            )
        )
    return "\n".join(lines)


class ChannelClient:
    """Two platforms, one key. ``transport`` is an httpx MockTransport in tests."""

    def __init__(
        self,
        api_key: str,
        *,
        transport: Any = None,
        now: Optional[datetime] = None,
        sleep: Any = None,
    ) -> None:
        if not api_key:
            raise RuntimeError("TIKHUB_API_KEY is not set")
        self._api_key = api_key
        self._transport = transport
        self._now = now or datetime.now(timezone.utc)
        self._sleep = sleep
        self.calls: list[str] = []

    @classmethod
    def from_env(cls, **kwargs: Any) -> Optional["ChannelClient"]:
        """``None`` when no key is configured — the run then reads pages instead."""
        key = (os.environ.get("TIKHUB_API_KEY") or "").strip()
        return cls(key, **kwargs) if key else None

    async def measure(self, urls: list[str]) -> list[dict[str, Any]]:
        """One authoritative row per platform we could actually decide."""
        grouped = handles_from_urls(urls)
        rows: list[dict[str, Any]] = []
        for platform in ("instagram", "tiktok"):
            row = await self._platform(platform, grouped[platform][:MAX_CANDIDATES])
            if row is not None:
                rows.append(row)
        return rows

    async def _platform(self, platform: str, handles: list[str]) -> Optional[dict[str, Any]]:
        if not handles:
            return None
        last_missing: Optional[str] = None
        for handle in handles:
            try:
                account = await self._lookup(platform, handle)
            except ChannelError as exc:
                if exc.missing:
                    last_missing = handle
                    continue
                logger.info("[research] %s @%s unreadable (%s)", platform, handle, exc)
                return None
            return _row(account, self._now)
        if last_missing is None:
            return None
        return _missing_row(platform, last_missing)

    async def _lookup(self, platform: str, handle: str) -> _Account:
        if platform == "instagram":
            return await self._instagram(handle)
        return await self._tiktok(handle)

    async def _instagram(self, handle: str) -> _Account:
        payload = await self._get(INSTAGRAM_PROFILE, {"username": handle})
        user = _ig_user(payload)
        if not user or not str(user.get("username") or "").strip():
            raise ChannelError(f"instagram @{handle} not found", missing=True)
        followers = _count(user, "follower_count", "edge_followed_by")
        items = _count(user, "media_count", "edge_owner_to_timeline_media")
        private = bool(user.get("is_private"))
        account = _Account(
            platform="instagram",
            handle=str(user.get("username") or handle).lstrip("@"),
            followers=followers,
            items=items,
            private=private,
        )
        if not private and items > 0:
            account.last_post, account.posts_unreadable = await self._latest(
                INSTAGRAM_POSTS, {"username": account.handle}, _ig_times
            )
        return account

    async def _tiktok(self, handle: str) -> _Account:
        payload = await self._get(TIKTOK_PROFILE, {"uniqueId": handle.lstrip("@")})
        info = (payload.get("data") or {}).get("userInfo") or {}
        user = info.get("user") or {}
        stats = info.get("stats") or {}
        username = str(user.get("uniqueId") or "").strip().lstrip("@")
        if not username:
            raise ChannelError(f"tiktok @{handle} not found", missing=True)
        items = _int(stats.get("videoCount"))
        account = _Account(
            platform="tiktok",
            handle=username,
            followers=_int(stats.get("followerCount")),
            items=items,
            private=bool(user.get("privateAccount") or user.get("secret")),
        )
        sec_uid = str(user.get("secUid") or "")
        if sec_uid and not account.private and items > 0:
            account.last_post, account.posts_unreadable = await self._latest(
                TIKTOK_POSTS,
                {"secUid": sec_uid, "cursor": 0, "count": 5},
                _tt_times,
            )
        elif not sec_uid and items > 0:
            account.posts_unreadable = True
        return account

    async def _latest(self, path: str, params: dict[str, Any], times_of) -> tuple[Optional[datetime], bool]:
        """The newest post, and whether the posts call itself failed."""
        try:
            payload = await self._get(path, params)
        except ChannelError:
            return None, True
        stamps = times_of(payload)
        if not stamps:
            return None, False
        return datetime.fromtimestamp(max(stamps), tz=timezone.utc), False

    async def _get(self, path: str, params: dict[str, Any]) -> dict[str, Any]:
        import httpx

        headers = {"Authorization": f"Bearer {self._api_key}", "accept": "application/json"}
        last_error: ChannelError | None = None
        async with httpx.AsyncClient(timeout=TIMEOUT_S, transport=self._transport) as client:
            for attempt in range(MAX_ATTEMPTS):
                self.calls.append(path)
                resp = await client.get(f"{BASE_URL}{path}", params=params, headers=headers)
                if resp.status_code in RETRY_STATUSES:
                    last_error = ChannelError(f"{path}: HTTP {resp.status_code}")
                    if attempt >= MAX_ATTEMPTS - 1:
                        raise last_error
                    if self._sleep is not None:
                        await self._sleep(0)
                    continue
                if resp.status_code >= 400:
                    if _is_missing(resp.text):
                        raise ChannelError(f"{path}: not found", missing=True)
                    raise ChannelError(f"{path}: HTTP {resp.status_code} {resp.text[:160]}")
                payload = resp.json()
                if isinstance(payload, dict) and payload.get("code") not in (None, 0, 200):
                    message = str(payload.get("message") or "")
                    if _is_missing(message):
                        raise ChannelError(message or "not found", missing=True)
                    raise ChannelError(message or f"{path}: code {payload.get('code')}")
                return payload if isinstance(payload, dict) else {}
        raise last_error or ChannelError(f"{path}: retries exhausted")


# ---------------------------------------------------------------------------
# Parsing
# ---------------------------------------------------------------------------


def _add(bucket: list[str], handle: str) -> None:
    clean = handle.strip().lstrip("@").lower()
    if clean and clean not in bucket:
        bucket.append(clean)


def _int(value: Any) -> int:
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return 0


def _count(user: dict[str, Any], flat: str, nested: str) -> int:
    if user.get(flat) is not None:
        return _int(user.get(flat))
    edge = user.get(nested) or {}
    return _int(edge.get("count") if isinstance(edge, dict) else 0)


def _ig_user(payload: dict[str, Any]) -> dict[str, Any]:
    data = payload.get("data") or {}
    if not isinstance(data, dict):
        return {}
    user = data.get("user")
    return user if isinstance(user, dict) else data


def _unix(value: Any) -> Optional[int]:
    try:
        number = int(value)
    except (TypeError, ValueError):
        return None
    return number if number > 1_000_000_000 else None


def _ig_times(payload: dict[str, Any]) -> list[int]:
    data = payload.get("data") or {}
    items = data.get("items") if isinstance(data, dict) else None
    if not isinstance(items, list):
        items = payload.get("items") if isinstance(payload.get("items"), list) else []
    stamps: list[int] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        stamp = _unix(item.get("taken_at") or item.get("taken_at_timestamp"))
        if stamp is None and isinstance(item.get("caption"), dict):
            stamp = _unix(item["caption"].get("created_at"))
        if stamp is not None:
            stamps.append(stamp)
    return stamps


def _tt_times(payload: dict[str, Any]) -> list[int]:
    data = payload.get("data") or {}
    if not isinstance(data, dict):
        return []
    items = data.get("itemList") or data.get("aweme_list") or []
    stamps: list[int] = []
    for item in items if isinstance(items, list) else []:
        if isinstance(item, dict):
            stamp = _unix(item.get("createTime") or item.get("create_time"))
            if stamp is not None:
                stamps.append(stamp)
    return stamps


def _is_missing(text: str) -> bool:
    folded = text.lower()
    return any(
        phrase in folded
        for phrase in ("not found", "doesn't exist", "does not exist", "no user", "不存在", "无法找到")
    )


def _status(account: _Account, now: datetime) -> str:
    if account.private and account.last_post is None:
        return "unknown"
    if account.last_post is None:
        if account.posts_unreadable:
            return "unknown"
        if account.items == 0:
            return "dormant"
        return "unknown"
    age_days = (now - account.last_post).days
    return "active" if age_days <= ACTIVE_WITHIN_DAYS else "dormant"


def _profile_url(account: _Account) -> str:
    if account.platform == "tiktok":
        return f"https://www.tiktok.com/@{account.handle}"
    return f"https://www.instagram.com/{account.handle}/"


def _row(account: _Account, now: datetime) -> dict[str, Any]:
    status = _status(account, now)
    url = _profile_url(account)
    when = account.last_post.date().isoformat() if account.last_post else ""
    if status == "unknown" and account.private:
        note = "TikHub. 비공개 계정이라 최근 게시를 확인하지 못함."
    elif status == "unknown":
        note = "TikHub. 계정은 있으나 최근 게시를 확인하지 못함."
    elif status == "dormant" and account.items == 0:
        note = "TikHub. 계정은 있으나 게시물이 없음."
    elif when:
        note = f"TikHub. 최근 게시 {when}. {ACTIVE_WITHIN_DAYS}일 안이면 활동 중."
    else:
        note = "TikHub."
    return {
        "platform": account.platform,
        "status": status,
        "handle": f"@{account.handle}",
        "url": url,
        "followers": f"{account.followers:,}",
        "items": f"{account.items:,}",
        "last_activity": when,
        "note": note,
        "evidence": [url],
    }


def _missing_row(platform: str, handle: str) -> dict[str, Any]:
    url = (
        f"https://www.tiktok.com/@{handle}"
        if platform == "tiktok"
        else f"https://www.instagram.com/{handle}/"
    )
    return {
        "platform": platform,
        "status": "none",
        "handle": f"@{handle}",
        "url": url,
        "followers": "",
        "items": "",
        "last_activity": "",
        "note": "TikHub. 이 핸들의 계정을 찾지 못함.",
        "evidence": [url],
    }
