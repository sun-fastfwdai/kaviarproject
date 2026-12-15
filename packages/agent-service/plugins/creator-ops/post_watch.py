"""Which of a creator's videos is this campaign's post.

A match names this brand: the brief tag, the brand name, or — when the name
starts with a separate "The" — the name without it. A category tag is not a
match. The window reaches back before the stored delivery time, because that
stamp is often the day we asked the carrier, not the day the box arrived.
"""

from __future__ import annotations

import re
from typing import Any

_VIDEO_ID = re.compile(r"/video/(\d+)")
_MIN_NEEDLE = 4
POST_LOOKBACK_SECONDS = 45 * 24 * 60 * 60
POST_PAGE_SIZE = 20


def _compact(value: str) -> str:
    return re.sub(r"[^a-z0-9]", "", value.casefold().lstrip("#"))


def brand_needles(brand_tag: str, brand_name: str) -> list[str]:
    """Spellings of this brand a caption may use. Nothing here names one brand."""
    found: list[str] = []

    def add(value: str) -> None:
        text = _compact(value or "")
        if len(text) >= _MIN_NEEDLE and text not in found:
            found.append(text)

    add(brand_tag)
    add(brand_name)
    stripped = re.sub(r"^the\s+", "", (brand_name or "").strip(), flags=re.IGNORECASE)
    if stripped != (brand_name or "").strip():
        add(stripped)
    return found


def _mentions(desc: str, needles: list[str]) -> bool:
    if not needles:
        return False
    flat = _compact(desc or "")
    tokens = {token for token in re.split(r"[^a-z0-9]+", (desc or "").casefold()) if len(token) >= _MIN_NEEDLE}
    return any(
        (needle in flat if len(needle) >= 6 else needle in tokens) for needle in needles
    )


def _used(urls: list[str]) -> set[str]:
    keys: set[str] = set()
    for url in urls:
        text = str(url or "").split("?", 1)[0].rstrip("/").casefold()
        if text:
            keys.add(text)
        found = _VIDEO_ID.search(str(url or ""))
        if found:
            keys.add(found.group(1))
    return keys


def next_post_cursor(
    videos: list[Any],
    has_more: Any,
    max_cursor: Any,
    current: Any,
    since_unix: int,
) -> Any:
    """Next page cursor, or None when this page is the last one worth reading."""
    if not videos:
        return None
    times: list[int] = []
    for video in videos:
        if not isinstance(video, dict):
            continue
        try:
            created = int(video.get("create_time") or 0)
        except (TypeError, ValueError):
            continue
        if created > 0:
            times.append(created)
    if times and min(times) < since_unix:
        return None
    if max_cursor is None or str(max_cursor) in {"", "0"} or str(max_cursor) == str(current):
        return None
    more = has_more is True or has_more == 1
    if not more and len(videos) < POST_PAGE_SIZE:
        return None
    return max_cursor


def matching_post(
    videos: list[dict[str, Any]],
    *,
    handle: str,
    delivered_at: int,
    brand_tag: str,
    brand_name: str = "",
    used_urls: list[str] | None = None,
) -> str | None:
    """Canonical TikTok URL of the earliest unused match, or None."""
    needles = brand_needles(brand_tag, brand_name)
    if not needles:
        return None
    floor = delivered_at - POST_LOOKBACK_SECONDS
    seen = _used(used_urls or [])
    found: list[tuple[int, str, str]] = []
    for video in videos:
        if not isinstance(video, dict):
            continue
        try:
            created = int(video.get("create_time") or 0)
        except (TypeError, ValueError):
            continue
        if created < floor:
            continue
        if not _mentions(str(video.get("desc") or ""), needles):
            continue
        aweme_id = str(video.get("aweme_id") or "").strip()
        if not aweme_id:
            continue
        url = f"https://www.tiktok.com/@{handle.lstrip('@')}/video/{aweme_id}"
        if aweme_id in seen or url.casefold() in seen:
            continue
        found.append((created, aweme_id, url))
    if not found:
        return None
    found.sort()
    return found[0][2]
