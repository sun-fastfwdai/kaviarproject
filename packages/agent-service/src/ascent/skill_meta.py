"""SKILL.md metadata — agentskills/Hermes-compatible YAML frontmatter.

A skill file may start with a ``---`` frontmatter block (``name``,
``description``, ``version``, ``metadata.hermes.tags`` …). The one-line summary
advertised in the system prompt and by ``skills_list`` is the frontmatter
``description`` when present, otherwise the first ``# heading`` (legacy Ascent
skills have no frontmatter).

Kept dependency-free (PyYAML optional) and import-light: both
``ascent.agent.system_prompt`` and ``ascent.tools.skills_tool`` use it.
"""

from __future__ import annotations

import re
from typing import Any

_FENCE = re.compile(r"^---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|$)", re.DOTALL)


def _fallback_frontmatter(block: str) -> dict[str, Any]:
    """Top-level ``key: value`` pairs only; nested blocks are skipped."""
    out: dict[str, Any] = {}
    for line in block.splitlines():
        if not line.strip() or line[0] in " \t" or line.lstrip().startswith("#"):
            continue
        key, sep, value = line.partition(":")
        if not sep:
            continue
        value = value.strip()
        if len(value) >= 2 and value[0] in "\"'" and value[-1] == value[0]:
            value = value[1:-1]
        elif value.startswith("[") and value.endswith("]"):
            inner = value[1:-1].strip()
            value = [p.strip().strip("\"'") for p in inner.split(",")] if inner else []
        out[key.strip()] = value
    return out


def parse_frontmatter(text: str) -> tuple[dict[str, Any], str]:
    """Split ``text`` into (frontmatter dict, body). No frontmatter → ({}, text)."""
    match = _FENCE.match(text)
    if not match:
        return {}, text
    block = match.group(1)
    body = text[match.end():]
    try:
        import yaml  # type: ignore[import-untyped]

        data = yaml.safe_load(block)
        if not isinstance(data, dict):
            data = {}
    except ImportError:
        data = _fallback_frontmatter(block)
    except Exception:  # noqa: BLE001 - malformed YAML: treat as no metadata
        data = {}
    return data, body


def first_heading_or_line(text: str) -> str:
    for line in text.splitlines():
        line = line.strip()
        if line.startswith("#"):
            return line.lstrip("# ").strip()
        if line:
            return line
    return ""


def skill_summary(text: str, max_chars: int = 200) -> str:
    """One-line summary: frontmatter ``description`` → first heading → first line."""
    meta, body = parse_frontmatter(text)
    desc = meta.get("description")
    summary = str(desc).strip() if isinstance(desc, str) and desc.strip() else first_heading_or_line(body)
    summary = " ".join(summary.split())
    if len(summary) > max_chars:
        summary = summary[: max_chars - 1].rstrip() + "…"
    return summary
