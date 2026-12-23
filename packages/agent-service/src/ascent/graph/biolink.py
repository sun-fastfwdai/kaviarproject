"""Location hints from the link in a creator's bio.

TikTok's following page rarely carries ``bioLink``, but creators paste
Linktree / Beacons / personal URLs into the signature itself. Those pages
sometimes state a city the bio never did — so we pull the URL out of text we
already stored, fetch the page when the host lets us, and run the same
``metro_of`` heuristics over the page text.

Linktree and Beacons sit behind Cloudflare and often return 403 to a plain
HTTP client. That is not a reason to skip the pipeline: personal sites and
shop pages still open, the URL is worth keeping for a later browser scrape,
and a blocked fetch is recorded so we do not retry it every session.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from typing import Any, Awaitable, Callable
from urllib.parse import urlparse

from .classify import metro_of

__all__ = [
    "BioLinkResult",
    "extract_bio_link",
    "location_from_page_text",
    "enrich_bio_link",
]

logger = logging.getLogger("ascent.graph.biolink")

#: Hosts that exist to hold "find me here" pages. Prefer these when the bio
#: lists several URLs (email trackers, Amazon storefronts, YesStyle codes).
_PREFERRED_HOSTS = (
    "linktr.ee",
    "linktree.com",
    "beacons.ai",
    "stan.store",
    "allmylinks.com",
    "lnk.bio",
    "bio.site",
    "carrd.co",
    "withkoji.com",
    "solo.to",
    "tap.bio",
)

_URL_RE = re.compile(
    r"(?i)\b(?:https?://|www\.)[^\s<>\"']+"
    r"|(?:linktr\.ee|beacons\.ai|stan\.store|allmylinks\.com|lnk\.bio|bio\.site|carrd\.co)/[A-Za-z0-9._~\-]+"
)

FetchFn = Callable[[str], Awaitable[str]]


@dataclass
class BioLinkResult:
    url: str | None = None
    city: str | None = None
    metro: str | None = None
    #: fetched | blocked | error | no_url | no_location
    status: str = "no_url"
    detail: str = ""


def _normalize_url(raw: str) -> str | None:
    url = (raw or "").strip().rstrip(").,;\"'")
    if not url:
        return None
    if url.lower().startswith("www."):
        url = "https://" + url
    elif not re.match(r"^https?://", url, re.I):
        url = "https://" + url
    parsed = urlparse(url)
    if not parsed.netloc or "." not in parsed.netloc:
        return None
    # Drop mailto-shaped false positives and pure email domains pasted naked.
    if parsed.scheme not in ("http", "https"):
        return None
    return url


def _host(url: str) -> str:
    return urlparse(url).netloc.lower().removeprefix("www.")


def extract_bio_link(bio: str, *, explicit: str | None = None) -> str | None:
    """Best link-in-bio URL from an explicit TikHub ``bioLink`` or the bio text.

    Prefers known link-in-bio hosts over random shop / affiliate URLs when
    several appear in the same bio.
    """
    if explicit:
        got = _normalize_url(explicit)
        if got:
            return got

    found: list[str] = []
    for match in _URL_RE.findall(bio or ""):
        url = _normalize_url(match)
        if url:
            found.append(url)
    if not found:
        return None

    preferred = [u for u in found if any(_host(u).endswith(h) for h in _PREFERRED_HOSTS)]
    return (preferred or found)[0]


def location_from_page_text(text: str) -> tuple[str | None, str | None]:
    """Read a city off a link-in-bio page more strictly than a TikTok bio.

    Full HTML dumps carry store chrome — country pickers, "South Korea (USD)",
    footer city lists — that would light up ``metro_of`` with false hits. A
    real creator location on these pages almost always shows up as a pin, a
    "based in", or a ``City, ST`` line near the top, so we only accept those
    stronger cues.
    """
    text = (text or "").lower()
    if not text:
        return None, None
    # Keep the head of the page: title / hero / about. The tail is footers.
    head = text[:2500]
    strong = (
        "📍" in head
        or "based in" in head
        or "based out of" in head
        or re.search(r"\bliving\s+in\b", head) is not None
        or re.search(r",[ \t]*(?:ca|ny|fl|tx|nj|az|mi|il|ga|co|wa|or|nv|pa|ma|oh|nc|sc|md|ct|mn|va|tn)\b", head)
        is not None
    )
    if not strong:
        return None, None
    return metro_of(head)


async def enrich_bio_link(
    *,
    bio: str = "",
    explicit_link: str | None = None,
    fetch: FetchFn | None = None,
) -> BioLinkResult:
    """Resolve a bio link and, when the page opens, read a city off it."""
    from ..fetch import fetch_site_text

    url = extract_bio_link(bio, explicit=explicit_link)
    if not url:
        return BioLinkResult(status="no_url")

    fetch_fn = fetch or fetch_site_text
    try:
        text = await fetch_fn(url)
    except Exception as exc:  # noqa: BLE001 — callers want a status, not a crash
        msg = str(exc)
        blocked = "403" in msg or "Forbidden" in msg or "Just a moment" in msg
        status = "blocked" if blocked else "error"
        logger.info("biolink %s %s: %s", status, url, msg[:160])
        return BioLinkResult(url=url, status=status, detail=msg[:200])

    city, metro = location_from_page_text(text)
    if not metro:
        return BioLinkResult(url=url, status="no_location", detail=f"fetched {len(text)} chars")
    return BioLinkResult(url=url, city=city, metro=metro, status="fetched")
