"""A brief being written — the session's partial document between tool calls.

:class:`~ascent.research.store.FileBriefStore` only accepts a validated
``MarketResearchBrief``, which is the right rule for finished work and makes it
impossible to store the half-done kind. The chat agent now builds a brief one
tool call at a time, so the half-done kind needs a home: one draft per session,
written on every ``set_``/``add_`` and promoted to a real ``<brief_id>.json``
only when :meth:`DraftStore.commit` passes the same sanitize gate the one-shot
pipeline uses.

Two properties matter:

* **The draft is keyed by session, not by argument.** Recording tools take only
  their own fields; there is no ``draft_id`` for the model to lose or invent.
* **``add_row`` replaces rows with the same key** (competitor name, claim
  phrase, blocker topic, ...) so "fix Anua's price" is the same call as "add
  Anua" — no delete tool, no index arithmetic.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional

from .sanitize import sanitize_brief
from .schema import COMPETITOR_KINDS, PRESENCE_PLATFORMS, SCHEMA_VERSION
from .store import BriefStore, default_store

__all__ = [
    "Draft",
    "DraftProgress",
    "DraftStore",
    "LIST_SECTIONS",
    "NoDraft",
    "REQUIRED_GROUPS",
    "SET_SECTIONS",
    "default_draft_store",
    "progress",
]

logger = logging.getLogger("ascent.research.draft")

#: Sections written as one object (``research_set_*``).
SET_SECTIONS: tuple[str, ...] = (
    "headline",
    "brand",
    "us_position",
    "product_class",
    "prop65",
    "ftc",
)

#: Sections written one row at a time (``research_add_*`` / ``grade_claim``).
LIST_SECTIONS: tuple[str, ...] = (
    "competitors",
    "presence",
    "segments",
    "claims",
    "blockers",
    "labeling",
    "angles",
    "voc",
    "sources",
    "gaps",
)

#: Section names that live inside ``compliance`` in the final brief.
_COMPLIANCE_CHILDREN = frozenset(
    {"product_class", "prop65", "ftc", "claims", "blockers", "labeling"}
)

#: Which fields identify a row for replacement. A second write with the same
#: key is an edit, not a duplicate.
_ROW_KEYS: dict[str, tuple[str, ...]] = {
    "competitors": ("name",),
    "presence": ("platform",),
    "segments": ("name",),
    "claims": ("site_phrase",),
    "blockers": ("topic",),
    "labeling": ("issue",),
    "angles": ("segment", "channel"),
    "voc": ("quote",),
    "sources": ("url",),
}

#: The groups sanitize effectively requires, with the labels the progress line
#: (prompt env, ``research.draft`` events) shows for the ones still missing.
REQUIRED_GROUPS: tuple[tuple[str, str], ...] = (
    ("headline", "한 줄 결론"),
    ("brand", "브랜드"),
    ("us_position", "미국 포지션"),
    ("competitors", "경쟁 3종"),
    ("presence", "채널 활성도"),
    ("segments", "고객군 3장"),
    ("compliance", "제품 분류"),
    ("angles", "메시지"),
    ("voc", "VoC"),
)


class NoDraft(LookupError):
    """No draft is open for this session — ``research_draft_open`` first."""


@dataclass
class Draft:
    """The partial brief plus the URL it will be committed under.

    ``from_saved`` is true when the draft was opened over a brief that already
    existed. Those briefs predate the channel section, so the commit gate does
    not demand ``presence`` of them. The flag is stored with the draft: a
    session outlives the request that opened it.
    """

    url: str
    session_key: str
    brief: dict[str, Any]
    from_saved: bool = False


@dataclass
class DraftProgress:
    filled: int
    total: int
    missing: list[str]

    @property
    def line(self) -> str:
        done = f"초안 진행 {self.filled}/{self.total}"
        return done if not self.missing else f"{done} · 남은 것: {', '.join(self.missing)}"


def progress(brief: dict[str, Any], *, require_presence: bool = True) -> DraftProgress:
    """How far along a partial brief is, in the groups sanitize will demand.

    A draft opened from a saved brief does not owe ``presence``, and the
    progress line must agree with the gate or the agent chases a section the
    commit will not ask for.
    """
    groups = REQUIRED_GROUPS
    if not require_presence:
        groups = tuple(item for item in REQUIRED_GROUPS if item[0] != "presence")
    missing = [label for group, label in groups if not _group_filled(brief, group)]
    total = len(groups)
    return DraftProgress(filled=total - len(missing), total=total, missing=missing)


def _group_filled(brief: dict[str, Any], group: str) -> bool:
    if group == "headline":
        return bool(str(brief.get("headline") or "").strip())
    if group == "brand":
        return bool(str((brief.get("brand") or {}).get("name") or "").strip())
    if group == "us_position":
        position = brief.get("us_position") or {}
        return bool(str(position.get("category_slot") or "").strip()) and bool(
            position.get("evidence")
        )
    if group == "competitors":
        kinds = {c.get("kind") for c in brief.get("competitors") or []}
        return all(k in kinds for k in COMPETITOR_KINDS)
    if group == "presence":
        platforms = {row.get("platform") for row in brief.get("presence") or []}
        return all(name in platforms for name in PRESENCE_PLATFORMS)
    if group == "segments":
        return len(brief.get("segments") or []) >= 3
    if group == "compliance":
        compliance = brief.get("compliance") or {}
        return bool(compliance.get("product_class")) and bool(
            str(compliance.get("product_class_why") or "").strip()
        )
    if group == "angles":
        return bool(brief.get("angles"))
    if group == "voc":
        return bool(brief.get("voc"))
    return False


def _row_key(section: str, row: Any) -> str:
    """The identity of a row for replacement, normalised so 'Anua ' == 'anua'."""
    if section == "gaps":
        return _norm_key(str(row or ""))
    fields = _ROW_KEYS.get(section, ())
    data = row if isinstance(row, dict) else {}
    return "|".join(_norm_key(str(data.get(f) or "")) for f in fields)


def _norm_key(text: str) -> str:
    return re.sub(r"[\s·,./-]+", "", text).lower()


class DraftStore:
    """One ``<sha1(session_key)[:12]>.draft.json`` per session under ``root``."""

    def __init__(self, root: str | Path) -> None:
        self._root = Path(root)

    @property
    def root(self) -> Path:
        return self._root

    def path_for(self, session_key: str) -> Path:
        if not (session_key or "").strip():
            raise ValueError("session_key is required")
        digest = hashlib.sha1(session_key.encode("utf-8")).hexdigest()[:12]
        return self._root / f"{digest}.draft.json"

    async def open(self, session_key: str, url: str, base: Any = None) -> Draft:
        """Start (or restart) the session's draft.

        ``base`` is a stored ``MarketResearchBrief`` to load as the draft —
        the entry point for row-level edits of an existing brief. Without it
        the draft starts empty.
        """
        clean = (url or "").strip()
        if not clean:
            raise ValueError("url is required")
        brief: dict[str, Any] = {}
        if base is not None:
            brief = base.model_dump(mode="json")
            brief.pop("schema_version", None)
            brief.pop("generated_at", None)
            brief.pop("url", None)
        draft = Draft(
            url=clean, session_key=session_key, brief=brief, from_saved=base is not None
        )
        self._write(draft)
        return draft

    async def get(self, session_key: str) -> Optional[Draft]:
        path = self.path_for(session_key)
        if not path.exists():
            return None
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            logger.warning("[research] unreadable draft %s (%s)", path.name, exc)
            return None
        return Draft(
            url=str(raw.get("url") or ""),
            session_key=session_key,
            brief=raw.get("brief") or {},
            from_saved=bool(raw.get("from_saved")),
        )

    async def set_section(self, session_key: str, section: str, value: Any) -> Draft:
        """Write a single-object section. The caller has already run check_row."""
        if section not in SET_SECTIONS:
            raise ValueError(f"not a set section: {section}")
        draft = await self._require(session_key)
        if section == "product_class":
            compliance = draft.brief.setdefault("compliance", {})
            compliance["product_class"] = value["product_class"]
            compliance["product_class_why"] = value["why"]
        elif section in _COMPLIANCE_CHILDREN:
            draft.brief.setdefault("compliance", {})[section] = value
        else:
            draft.brief[section] = value
        self._write(draft)
        return draft

    async def add_row(self, session_key: str, section: str, row: Any) -> tuple[Draft, bool]:
        """Append one row, replacing any row with the same key.

        Returns the draft and whether an existing row was replaced.
        """
        if section not in LIST_SECTIONS:
            raise ValueError(f"not a list section: {section}")
        draft = await self._require(session_key)
        if section in _COMPLIANCE_CHILDREN:
            rows = draft.brief.setdefault("compliance", {}).setdefault(section, [])
        else:
            rows = draft.brief.setdefault(section, [])

        key = _row_key(section, row)
        replaced = False
        if key:
            for index, existing in enumerate(rows):
                if _row_key(section, existing) == key:
                    rows[index] = row
                    replaced = True
                    break
        if not replaced:
            rows.append(row)
        self._write(draft)
        return draft, replaced

    async def check(self, session_key: str) -> tuple[DraftProgress, list[str]]:
        """What is still missing, and what is filled but would fail the gate."""
        draft = await self._require(session_key)
        require_presence = not draft.from_saved
        prog = progress(draft.brief, require_presence=require_presence)
        result = sanitize_brief(self._assemble(draft), require_presence=require_presence)
        return prog, result.problems

    async def commit(self, session_key: str, brief_store: BriefStore) -> tuple[str, list[str]]:
        """Promote the draft to a stored brief, or say why not.

        Returns ``(brief_id, [])`` on success — the draft file is gone and the
        brief is loadable — or ``("", problems)`` when the gate refuses.
        """
        draft = await self._require(session_key)
        result = sanitize_brief(
            self._assemble(draft), require_presence=not draft.from_saved
        )
        if not result.ok:
            return "", result.problems
        brief_id = await brief_store.save(result.brief)
        await self.discard(session_key)
        return brief_id, []

    async def discard(self, session_key: str) -> None:
        path = self.path_for(session_key)
        if path.exists():
            path.unlink()

    # -- internals ----------------------------------------------------------

    async def _require(self, session_key: str) -> Draft:
        draft = await self.get(session_key)
        if draft is None:
            raise NoDraft("초안이 없음 — research_draft_open 먼저")
        return draft

    def _assemble(self, draft: Draft) -> dict[str, Any]:
        """The full brief dict the sanitize gate judges."""
        return {**draft.brief, "url": draft.url, "schema_version": SCHEMA_VERSION}

    def _write(self, draft: Draft) -> None:
        path = self.path_for(draft.session_key)
        path.parent.mkdir(parents=True, exist_ok=True)
        temp = path.with_suffix(".tmp")
        temp.write_text(
            json.dumps(
                {"url": draft.url, "from_saved": draft.from_saved, "brief": draft.brief},
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )
        temp.replace(path)


def default_draft_store(root: str | Path | None = None) -> DraftStore:
    """Drafts live next to the finished briefs: ``<store root>/drafts``."""
    if root is None:
        root = default_store().root / "drafts"
    return DraftStore(root)
