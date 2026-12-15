"""Where a kit lives — one JSON file per brief, plus a session→kit pointer.

Unlike the research draft (which is scaffolding and dies at commit), a kit
never finishes: missions keep moving through their states for as long as the
brand markets anything. So there is no draft/commit pair here — every write
that passes its checks is saved immediately, and "the kit" and "the saved kit"
are the same file at all times.

Two stores:

* :class:`FileKitStore` — ``<brief_id>.json`` under ``MARKETING_KITS_DIR``
  (default ``tmp/marketing-kits``). Only a validated :class:`MarketingKit`
  goes in; a stored file that no longer parses is a load failure, not a
  half-rendered screen. Write-then-rename, same crash rule as the brief store.
* :class:`KitPointerStore` — which kit a chat session has open, so the
  recording tools take only their own fields and never a ``kit_id`` the model
  could lose or invent. Mirrors how the research draft is keyed by session.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from pydantic import ValidationError

from .schema import MarketingKit

__all__ = ["FileKitStore", "KitPointerStore", "default_kit_store", "default_pointer_store"]

logger = logging.getLogger("ascent.marketing.store")

_SLUG_BAD = re.compile(r"[^a-z0-9]+")


def _package_tmp() -> Path:
    # store.py lives at packages/agent-service/src/ascent/marketing/, so the
    # package root is three parents up — same arithmetic as the brief store.
    return Path(__file__).resolve().parents[3] / "tmp"


class FileKitStore:
    """One ``<brief_id>.json`` per kit under ``root``."""

    def __init__(self, root: str | Path) -> None:
        self._root = Path(root)

    @property
    def root(self) -> Path:
        return self._root

    def path_for(self, kit_id: str) -> Path:
        safe = _SLUG_BAD.sub("-", (kit_id or "").lower()).strip("-")
        if not safe:
            raise ValueError("kit_id is required")
        return self._root / f"{safe}.json"

    async def load(self, kit_id: str) -> Optional[MarketingKit]:
        path = self.path_for(kit_id)
        if not path.exists():
            return None
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            logger.warning("[marketing] unreadable kit %s (%s)", path.name, exc)
            return None
        try:
            return MarketingKit.model_validate(raw)
        except ValidationError as exc:
            logger.warning("[marketing] stored kit failed schema: %s", str(exc)[:200])
            return None

    async def save(self, kit: MarketingKit) -> str:
        kit_id = kit.brief_id
        path = self.path_for(kit_id)
        path.parent.mkdir(parents=True, exist_ok=True)
        kit.updated_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
        temp = path.with_suffix(".json.tmp")
        temp.write_text(
            json.dumps(kit.model_dump(mode="json"), ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        temp.replace(path)
        return kit_id

    async def list_ids(self) -> list[str]:
        if not self._root.exists():
            return []
        return sorted(p.stem for p in self._root.glob("*.json"))


class KitPointerStore:
    """Which kit each session has open — one tiny file per session.

    ``marketing_kit_open`` writes it; every other kit tool reads it. A session
    with no pointer gets the ``no_kit`` refusal, which is the marketing twin of
    the research tools' ``no_draft``.
    """

    def __init__(self, root: str | Path) -> None:
        self._root = Path(root)

    def path_for(self, session_key: str) -> Path:
        if not (session_key or "").strip():
            raise ValueError("session_key is required")
        digest = hashlib.sha1(session_key.encode("utf-8")).hexdigest()[:12]
        return self._root / f"{digest}.kit"

    def set(self, session_key: str, kit_id: str) -> None:
        path = self.path_for(session_key)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(kit_id, encoding="utf-8")

    def get(self, session_key: str) -> Optional[str]:
        path = self.path_for(session_key)
        if not path.exists():
            return None
        try:
            return path.read_text(encoding="utf-8").strip() or None
        except OSError:
            return None


def default_kit_store(root: str | Path | None = None) -> FileKitStore:
    """``MARKETING_KITS_DIR`` or ``tmp/marketing-kits`` next to the package."""
    import os

    if root is None:
        root = os.environ.get("MARKETING_KITS_DIR") or str(_package_tmp() / "marketing-kits")
    return FileKitStore(root)


def default_pointer_store(root: str | Path | None = None) -> KitPointerStore:
    """Pointers live next to the kits: ``<kits root>/sessions``."""
    if root is None:
        root = default_kit_store().root / "sessions"
    return KitPointerStore(root)
