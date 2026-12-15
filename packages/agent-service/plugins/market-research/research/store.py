"""Where a brief lives after the run — JSON files, one per brand URL.

A run costs a site fetch, three search batches and an LLM turn, so the result
has to survive a page refresh. It does not have to survive a schema migration:
briefs are regenerable by construction, which is why this is a file store and
not a Prisma table. When the web app needs to query across briefs, that is the
moment for Postgres, and :class:`BriefStore` is the seam it would slot into.

Only sanitized briefs are accepted. :meth:`FileBriefStore.save` takes a
``MarketResearchBrief``, not a dict, so the gate cannot be skipped by writing
straight to disk.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
from pathlib import Path
from typing import Optional, Protocol
from urllib.parse import urlparse

from .sanitize import sanitize_brief
from .schema import MarketResearchBrief

__all__ = [
    "BriefStore",
    "FileBriefStore",
    "brief_id_for",
    "default_store",
    "host_slug_for",
    "host_slug_of_id",
    "looks_like_brief_id",
]

logger = logging.getLogger("ascent.research.store")

_SLUG_BAD = re.compile(r"[^a-z0-9]+")
#: The digest ``brief_id_for`` appends. Stripping it leaves the host slug.
_ID_DIGEST = re.compile(r"-[0-9a-f]{6}$")
_ID_SHAPE = re.compile(r"^[a-z0-9][a-z0-9-]*-[0-9a-f]{6}$")


def host_slug_for(url: str) -> str:
    """``https://www.melixir.com/products/x`` → ``melixir-com``.

    The leading half of a brief id, and the only part of it that identifies
    whose brief this is. Every page on one domain shares it, which is what
    lets a caller ask "does this brief belong to the brand I am working for?"
    without opening the file.
    """
    text = (url or "").strip()
    if not text:
        raise ValueError("url is required")
    if not re.match(r"^https?://", text):
        text = f"https://{text}"
    host = (urlparse(text).hostname or "brand").lower().replace("www.", "", 1)
    return _SLUG_BAD.sub("-", host).strip("-") or "brand"


def host_slug_of_id(brief_id: str) -> str:
    """``melixir-com-3f2a1b`` → ``melixir-com``. The slug half of an id.

    An id that was never built by :func:`brief_id_for` has no digest to strip,
    so it comes back whole and simply matches no host.
    """
    return _ID_DIGEST.sub("", (brief_id or "").strip().lower())


def looks_like_brief_id(value: str) -> bool:
    """Whether a string has the shape :func:`brief_id_for` produces.

    A brand-threaded chat carries a brand UUID on the same session field that a
    brief-threaded one carries a brief id, and reading one as the other would
    scope a turn to a host that does not exist. A UUID ends in twelve hex
    characters with no separator before the last six, so it never matches.
    """
    return bool(_ID_SHAPE.match((value or "").strip().lower()))


def brief_id_for(url: str) -> str:
    """``https://www.melixir.com/products/x`` → ``melixir-com-3f2a1b``.

    Host slug for a human reading ``ls``, hash of the URL so two pages on one
    domain do not overwrite each other. The hash is taken over a canonical form
    — https, lowercased host, no trailing slash, no query, no fragment — because
    ``site.com`` and ``site.com/?srsltid=…`` are the same brand page to the
    person typing it, and a mismatch here strands the saved brief.
    """
    text = (url or "").strip()
    if not text:
        raise ValueError("url is required")
    if not re.match(r"^https?://", text):
        text = f"https://{text}"
    parts = urlparse(text)
    host = (parts.hostname or "brand").lower().replace("www.", "", 1)
    canonical = f"https://{host}{(parts.path or '').rstrip('/')}"
    digest = hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:6]
    return f"{host_slug_for(text)}-{digest}"


class BriefStore(Protocol):
    """The two operations the tools and the HTTP route need."""

    async def load(self, brief_id: str) -> Optional[MarketResearchBrief]: ...

    async def save(self, brief: MarketResearchBrief) -> str: ...

    async def list_ids(self) -> list[str]: ...


class FileBriefStore:
    """One ``<brief_id>.json`` per brand under ``root``."""

    def __init__(self, root: str | Path) -> None:
        self._root = Path(root)

    @property
    def root(self) -> Path:
        return self._root

    def path_for(self, brief_id: str) -> Path:
        # A brief id comes from brief_id_for, but a tool argument reaches this
        # too — keep it to one file in one directory.
        safe = _SLUG_BAD.sub("-", (brief_id or "").lower()).strip("-")
        if not safe:
            raise ValueError("brief_id is required")
        return self._root / f"{safe}.json"

    async def load(self, brief_id: str) -> Optional[MarketResearchBrief]:
        path = self.path_for(brief_id)
        if not path.exists():
            return None
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            logger.warning("[research] unreadable brief %s (%s)", path.name, exc)
            return None
        # A stored brief goes back through the gate: a file written by an older
        # schema is a load failure, not a silently half-populated screen.
        result = sanitize_brief(raw)
        if result.brief is None:
            logger.warning("[research] stored brief failed schema: %s", result.problems[:3])
        return result.brief

    async def save(self, brief: MarketResearchBrief) -> str:
        brief_id = brief_id_for(brief.url) if brief.url else brief_id_for(brief.brand.name)
        path = self.path_for(brief_id)
        path.parent.mkdir(parents=True, exist_ok=True)
        # Write-then-rename: a crash mid-write leaves the previous brief intact
        # rather than a truncated file the loader would reject.
        temp = path.with_suffix(".json.tmp")
        temp.write_text(
            json.dumps(brief.model_dump(mode="json"), ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        temp.replace(path)
        logger.info("[research] saved brief %s (%s)", brief_id, brief.brand.name)
        return brief_id

    async def list_ids(self) -> list[str]:
        if not self._root.exists():
            return []
        return sorted(p.stem for p in self._root.glob("*.json"))


def default_store(root: str | Path | None = None) -> FileBriefStore:
    """``MARKET_RESEARCH_DIR`` or ``tmp/market-research`` next to the package."""
    import os

    if root is None:
        root = os.environ.get("MARKET_RESEARCH_DIR") or str(
            Path(__file__).resolve().parents[3] / "tmp" / "market-research"
        )
    return FileBriefStore(root)
