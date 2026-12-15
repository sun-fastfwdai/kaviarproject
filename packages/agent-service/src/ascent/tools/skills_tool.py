"""skills_list / skill_view — read Ascent agent skills and their bundled files.

Ported (read-only slice) from hermes-agent ``tools/skills_tool.py``. Upstream
supports creating/editing/running skills; we deliberately expose ONLY read verbs
(no ``skill_manage`` write, no execution — terminal is off the allowlist).

A skill is a folder under ``ctx.skills_dir`` (packages/ascent/skills)
containing ``SKILL.md`` plus optional bundled files — the Claude/Hermes skill
model's third level: ``scripts/``, ``references/``, ``guidelines.md``, etc.
``skill_view`` reads ``SKILL.md`` (and lists bundled files); pass ``file`` to read
one bundled file as text, sandboxed to the skill directory.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from ..skill_meta import skill_summary
from .registry import ToolContext, registry, tool_error

MAX_SKILL_CHARS = 20_000
# Don't dump giant/binary blobs into the transcript; list them but refuse to inline.
MAX_BUNDLED_BYTES = 60_000


def _skill_dirs(skills_dir: str) -> list[Path]:
    root = Path(skills_dir)
    if not root.is_dir():
        return []
    return sorted(p for p in root.iterdir() if p.is_dir() and (p / "SKILL.md").is_file())


def _bundled_files(skill_dir: Path) -> list[str]:
    """Relative paths of every file in the skill except SKILL.md (recursive)."""
    out: list[str] = []
    for p in sorted(skill_dir.rglob("*")):
        if p.is_file() and p.name != "SKILL.md":
            out.append(p.relative_to(skill_dir).as_posix())
    return out


def _resolve_skill_dir(skills_dir: str, name: str) -> Path | None:
    if not name or "/" in name or "\\" in name or name in {".", ".."}:
        return None
    skill_dir = Path(skills_dir) / name
    return skill_dir if (skill_dir / "SKILL.md").is_file() else None


def _resolve_bundled_file(skill_dir: Path, rel: str) -> Path | None:
    """Resolve a bundled file path, refusing anything outside the skill dir."""
    if not rel:
        return None
    base = skill_dir.resolve()
    try:
        target = (skill_dir / rel).resolve()
    except OSError:
        return None
    if base != target and base not in target.parents:
        return None  # path traversal / symlink escape
    if target.name == "SKILL.md":
        return None  # SKILL.md is read via the default view path
    return target if target.is_file() else None


async def _handle_list(args: dict[str, Any], ctx: ToolContext) -> str:
    skills = []
    for d in _skill_dirs(ctx.skills_dir):
        try:
            text = (d / "SKILL.md").read_text(encoding="utf-8")
        except OSError:
            text = ""
        skills.append({"name": d.name, "summary": skill_summary(text), "files": _bundled_files(d)})
    return json.dumps({"skills": skills}, ensure_ascii=False)


async def _handle_view(args: dict[str, Any], ctx: ToolContext) -> str:
    name = (args.get("name") or "").strip()
    if not name:
        return tool_error("`name` is required.")
    skill_dir = _resolve_skill_dir(ctx.skills_dir, name)
    if skill_dir is None:
        available = [d.name for d in _skill_dirs(ctx.skills_dir)]
        return tool_error(f"Skill '{name}' not found. Available: {', '.join(available) or '(none)'}")

    requested_file = (args.get("file") or "").strip()
    if requested_file:
        target = _resolve_bundled_file(skill_dir, requested_file)
        if target is None:
            files = _bundled_files(skill_dir)
            return tool_error(
                f"Bundled file '{requested_file}' not found in skill '{name}'. "
                f"Files: {', '.join(files) or '(none)'}"
            )
        if target.stat().st_size > MAX_BUNDLED_BYTES:
            return tool_error(
                f"Bundled file '{requested_file}' is too large to inline "
                f"({target.stat().st_size} bytes > {MAX_BUNDLED_BYTES})."
            )
        try:
            content = target.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError) as exc:
            return tool_error(f"Could not read '{requested_file}' (not a text file?): {exc}")
        truncated = len(content) > MAX_SKILL_CHARS
        return json.dumps(
            {"name": name, "file": requested_file, "content": content[:MAX_SKILL_CHARS], "truncated": truncated},
            ensure_ascii=False,
        )

    try:
        content = (skill_dir / "SKILL.md").read_text(encoding="utf-8")
    except OSError as exc:
        return tool_error(f"Could not read skill '{name}': {exc}")
    truncated = len(content) > MAX_SKILL_CHARS
    return json.dumps(
        {
            "name": name,
            "content": content[:MAX_SKILL_CHARS],
            "truncated": truncated,
            "files": _bundled_files(skill_dir),
        },
        ensure_ascii=False,
    )


SKILLS_LIST_SCHEMA = {
    "name": "skills_list",
    "description": (
        "List the available Ascent agent skills (creator-campaign, creator-sourcing, "
        "creator-ops-status, market-research). Returns each skill's name, one-line summary, "
        "and any bundled files (scripts/references). Use skill_view to read one before "
        "following its guidance."
    ),
    "parameters": {"type": "object", "properties": {}},
}

SKILL_VIEW_SCHEMA = {
    "name": "skill_view",
    "description": (
        "Read a Ascent skill by name (e.g. 'creator-campaign', 'creator-sourcing'). By default "
        "returns SKILL.md plus the list of bundled files. To read a bundled resource or script the "
        "skill references, pass `file` (e.g. 'references/notes.md' or 'scripts/checklist.py') — "
        "returned as text only; scripts are NOT executed. Use it to ground your reasoning in the "
        "team's playbook."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "name": {"type": "string", "description": "Skill directory name."},
            "file": {
                "type": "string",
                "description": "Optional bundled file to read (relative to the skill folder).",
            },
        },
        "required": ["name"],
    },
}


registry.register(name="skills_list", toolset="skills", schema=SKILLS_LIST_SCHEMA, handler=_handle_list, emoji="📚")
registry.register(name="skill_view", toolset="skills", schema=SKILL_VIEW_SCHEMA, handler=_handle_view, emoji="📖")
