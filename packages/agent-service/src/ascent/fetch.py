"""Shared site fetching — one URL in, visible text out.

Used anywhere an agent needs to ground itself in what a brand's website
actually says (filter-plan generation, conversational intake). Kept
deliberately dumb: GET the page, strip markup, cap the length. Anything
smarter — caching, retries, robots handling — belongs to the caller, because
each caller has different rules about when a fetch is worth repeating.
"""

from __future__ import annotations

import re
from typing import Any, Awaitable, Callable

__all__ = ["SITE_TEXT_LIMIT", "SITE_TIMEOUT_S", "SiteFetcher", "fetch_site_text"]

SITE_TEXT_LIMIT = 8_000
SITE_TIMEOUT_S = 10.0

SiteFetcher = Callable[[str], Awaitable[str]]


async def fetch_site_text(url: str, *, transport: Any = None) -> str:
    """GET the page and reduce it to visible text (strip script/style/tags).

    Raises whatever httpx raises — timeouts, connection errors, non-2xx
    statuses. Callers decide whether a failed fetch is fatal.

    ``transport`` is an ``httpx.MockTransport`` in tests, never set in
    production (same pattern as ``filterplan.probe.IcProbe``).
    """
    import httpx

    if not re.match(r"^https?://", url):
        url = f"https://{url}"
    async with httpx.AsyncClient(
        timeout=SITE_TIMEOUT_S,
        follow_redirects=True,
        headers={"user-agent": "Mozilla/5.0 (AscentBot)"},
        transport=transport,
    ) as client:
        resp = await client.get(url)
        resp.raise_for_status()
        html = resp.text
    html = re.sub(r"<(script|style|noscript)\b[^>]*>.*?</\1>", " ", html, flags=re.S | re.I)
    text = re.sub(r"<[^>]+>", " ", html)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:SITE_TEXT_LIMIT]
