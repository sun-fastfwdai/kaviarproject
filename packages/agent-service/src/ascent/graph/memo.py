"""Persistent harvest notes the crawl agent reads and rewrites.

The file sits next to ``INSTRUCTIONS.md``. Tools expose read/replace so the
model can update the playbook mid-run when a seed pattern clearly helps or
hurts UGC rate. Cap the body so a runaway rewrite cannot bloat the prompt.
"""

from __future__ import annotations

from pathlib import Path

__all__ = ["MEMO_PATH", "MAX_MEMO_CHARS", "read_memo", "write_memo"]

MEMO_PATH = Path(__file__).with_name("HARVEST_MEMO.md")
MAX_MEMO_CHARS = 6000

_EMPTY = (
    "# Harvest memo\n\n"
    "## Current playbook\n\n"
    "- Seed UGC accounts and beauty creators. Never beauty businesses "
    "(salons, shops).\n"
    "- An email is a bonus, not a requirement.\n\n"
    "## Log\n\n"
    "_(empty)_\n"
)


def read_memo(path: Path | None = None) -> str:
    target = path or MEMO_PATH
    try:
        text = target.read_text(encoding="utf-8").strip()
    except OSError:
        return _EMPTY
    return text or _EMPTY


def write_memo(content: str, path: Path | None = None) -> str:
    """Replace the memo. Returns the stored body (trimmed to the size cap)."""
    body = (content or "").strip()
    if not body:
        raise ValueError("memo content is empty")
    if len(body) > MAX_MEMO_CHARS:
        body = body[: MAX_MEMO_CHARS - 20].rstrip() + "\n\n…(truncated)"
    target = path or MEMO_PATH
    target.write_text(body + "\n", encoding="utf-8")
    return body
