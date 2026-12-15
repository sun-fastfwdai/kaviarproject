"""Turn-progress display helpers — ported from hermes-agent ``agent/display.py``.

Upstream renders these in the CLI (``KawaiiSpinner``) and in gateway chat
bubbles (``format_tool_event``). Ascent has no terminal UI of its own: the
agent loop emits structured progress events (see :mod:`.conversation` and
:mod:`.tool_executor`) and the web Kay chat panel animates them. The
thinking line is a K-pop manager beat (mark + verb), and a
``┊ {emoji} {verb:9} {detail}  {duration}`` line when a tool finishes.

Every function here is cosmetic and must never raise into the turn.
"""

from __future__ import annotations

import json
import logging
import random
from typing import Any

logger = logging.getLogger("ascent.agent.display")

# --------------------------------------------------------------------------
# Kay thinking vocabulary — K-pop manager, not Hermes kaomoji
# --------------------------------------------------------------------------

SPINNERS: dict[str, list[str]] = {
    "dots": ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"],
    "bounce": ["⠁", "⠂", "⠄", "⡀", "⢀", "⠠", "⠐", "⠈"],
    "grow": ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█", "▇", "▆", "▅", "▄", "▃", "▂"],
    "arrows": ["←", "↖", "↑", "↗", "→", "↘", "↓", "↙"],
    "star": ["✶", "✷", "✸", "✹", "✺", "✹", "✸", "✷"],
    "moon": ["🌑", "🌒", "🌓", "🌔", "🌕", "🌖", "🌗", "🌘"],
    "pulse": ["◜", "◠", "◝", "◞", "◡", "◟"],
    "brain": ["🧠", "💭", "💡", "✨", "💫", "🌟", "💡", "💭"],
    "sparkle": ["⁺", "˚", "*", "✧", "✦", "✧", "*", "˚"],
}

KAWAII_WAITING = [
    "★", "☆", "♪", "♡", "✦", "♬", "✧",
]

KAWAII_THINKING = [
    "★", "☆", "♪", "♡", "✦", "♬", "✧",
]

THINKING_VERBS = [
    "warmup", "rehearsing", "cueing", "soundcheck", "styling",
    "composing", "monitoring", "comeback", "setlist", "staging",
]

# Spinner styles upstream picks from for the "thinking" (API wait) phase.
THINKING_SPINNER_TYPES = ["brain", "sparkle", "pulse", "moon", "star"]


def thinking_text() -> str:
    """``"{mark} {verb}..."`` — e.g. ``♪ cueing...``."""
    return f"{random.choice(KAWAII_THINKING)} {random.choice(THINKING_VERBS)}..."


def waiting_face() -> str:
    return random.choice(KAWAII_WAITING)


# --------------------------------------------------------------------------
# Tool emoji + argument preview
# --------------------------------------------------------------------------

DEFAULT_TOOL_EMOJI = "⚡"
TOOL_PREVIEW_MAX_LEN = 60


def get_tool_emoji(tool_name: str, default: str = DEFAULT_TOOL_EMOJI) -> str:
    """Registry ``emoji=`` for the tool, else *default* (upstream: skin → registry → default)."""
    try:
        from ..tools.registry import registry

        tool = registry._tools.get(tool_name)  # noqa: SLF001 - read-only peek
        if tool is not None and tool.emoji:
            return tool.emoji
    except Exception:  # noqa: BLE001 - cosmetic
        pass
    return default


def _oneline(text: str) -> str:
    return " ".join(str(text).split())


def _truncate_preview(text: str, max_len: int | None) -> str:
    if max_len and max_len > 0 and len(text) > max_len:
        if max_len <= 3:
            return "." * max_len
        return text[: max_len - 3] + "..."
    return text


# Which argument best identifies a call. Upstream's table plus Ascent's tools;
# plugin/MCP tools fall through to the generic key scan below.
_PRIMARY_ARGS: dict[str, str] = {
    "terminal": "command", "web_search": "query", "web_extract": "urls",
    "read_file": "path", "write_file": "path", "patch": "path",
    "search_files": "pattern", "browser_navigate": "url",
    "skill_view": "name", "skills_list": "category",
    "execute_code": "code", "delegate_task": "goal",
    "clarify": "question", "skill_manage": "name",
    "session_search": "query",
    "bind_campaign": "campaign_id",
    "campaign_brief_update": "fields",
    "campaign_brief_get": "campaign_id",
    "campaign_brief_create": "fields",
    "campaign_proposal_save": "text",
    "form_present": "title",
    "form_get": "campaign_id",
    "form_clear": "campaign_id",
    "research_list": "",
    "research_get_section": "section",
    # Sourcing tools: never surface campaign_id UUIDs — friendly labels below.
    "generate_creator_filter": "",
    "search_creators": "",
    "process_swipe_feedback": "",
    "generate_lookalikes": "",
    "enrich_creator_emails": "",
    "calculate_top_up": "",
}

# While a tool is running the UI shows this preview (not raw args / UUIDs).
_SOURCING_RUNNING: dict[str, str] = {
    "generate_creator_filter": "키워드 조합 만드는 중",
    "search_creators": "조합별로 크리에이터 찾는 중",
    "process_swipe_feedback": "스와이프 반영 중",
    "generate_lookalikes": "유사 크리에이터 20명 가져오는 중",
    "enrich_creator_emails": "연락처 확인 중",
    "calculate_top_up": "목표 수량 계산 중",
}

_FALLBACK_KEYS = ("query", "text", "command", "path", "name", "prompt", "code", "goal", "question", "campaign_id")


def _delegate_task_goal_parts(tasks: Any, *, per_goal_len: int) -> tuple[int, list[str]]:
    goals: list[str] = []
    count = 0
    for task in tasks if isinstance(tasks, list) else []:
        count += 1
        goal = task.get("goal") if isinstance(task, dict) else None
        if goal:
            goals.append(_truncate_preview(_oneline(str(goal)), per_goal_len))
    return count, goals


def build_tool_preview(tool_name: str, args: dict | None, max_len: int | None = TOOL_PREVIEW_MAX_LEN) -> str | None:
    """Short preview of a tool call's primary argument (``None`` when nothing useful)."""
    if tool_name in _SOURCING_RUNNING:
        return _SOURCING_RUNNING[tool_name]
    if not args or not isinstance(args, dict):
        return None

    if tool_name == "delegate_task":
        tasks = args.get("tasks")
        if tasks and isinstance(tasks, list):
            task_count, goals = _delegate_task_goal_parts(tasks, per_goal_len=40)
            preview = f"{task_count} tasks: " + " | ".join(goals) if goals else f"{len(tasks)} parallel tasks"
            return _truncate_preview(preview, max_len)
        goal = args.get("goal", "")
        preview = _oneline(str(goal)) if goal is not None else ""
        return _truncate_preview(preview, max_len) if preview else None

    if tool_name == "memory":
        action = args.get("action", "")
        target = args.get("target", "")
        content = args.get("content") or args.get("old_text") or ""
        head = " ".join(str(p) for p in (action, target) if p)
        preview = _oneline(f"{head}: {content}" if content else head)
        return _truncate_preview(preview, max_len) if preview else None

    if tool_name == "todo":
        todos = args.get("todos")
        if isinstance(todos, list):
            return _truncate_preview(f"{len(todos)} items", max_len)

    if tool_name == "campaign_brief_update":
        fields = args.get("fields")
        if isinstance(fields, dict) and fields:
            return _truncate_preview(", ".join(str(k) for k in fields), max_len)

    key = _PRIMARY_ARGS.get(tool_name)
    if not key or key not in args:
        key = next((k for k in _FALLBACK_KEYS if k in args), None)
    if not key or key not in args:
        return None

    value = args[key]
    if isinstance(value, list):
        value = value[0] if value else ""
    if isinstance(value, dict):
        value = json.dumps(value, ensure_ascii=False)
    preview = _oneline(str(value))
    return _truncate_preview(preview, max_len) if preview else None


# --------------------------------------------------------------------------
# Completion line: ``┊ {emoji} {verb:9} {detail}  {duration}``
# --------------------------------------------------------------------------

_ERROR_SUFFIX_MAX_LEN = 60


def _safe_json_loads(text: Any) -> Any:
    if not isinstance(text, str):
        return None
    try:
        return json.loads(text)
    except (ValueError, TypeError):
        return None


def _trim_error(msg: str) -> str:
    msg = " ".join(str(msg).split())
    if len(msg) > _ERROR_SUFFIX_MAX_LEN:
        msg = msg[: _ERROR_SUFFIX_MAX_LEN - 3] + "..."
    return msg


def detect_tool_failure(tool_name: str, result: str | None) -> tuple[bool, str]:
    """``(is_failure, suffix)`` — suffix like ``" [brief_incomplete]"`` for display.

    Soft refusals that carry a ``next_step`` (agent is expected to recover —
    ``brief_incomplete``, ``not_prose``, ``empty_pool``, …) are NOT failures for
    the user-facing activity strip. Only hard/unrecoverable errors flag ``is_error``.
    """
    if result is None:
        return False, ""
    data = _safe_json_loads(result)
    if isinstance(data, dict):
        # Recoverable gate: the tool told the agent what to do next.
        if data.get("next_step") and (data.get("error") or data.get("status")):
            return False, ""
        if tool_name == "memory" and data.get("success") is False and "exceed the limit" in str(data.get("error", "")):
            return True, " [full]"
        err = data.get("error") or data.get("message")
        if err and (data.get("success") is False or "error" in data):
            return True, f" [{_trim_error(str(err))}]"
        # Ascent plugin gates answer with a status instead of an error key.
        status = data.get("status")
        if isinstance(status, str) and status not in {"ok", "plan_ready", "saved", "done", "success"} and (
            data.get("missing") or "incomplete" in status or status == "refused"
        ):
            return True, f" [{_trim_error(status)}]"
        return False, ""
    if not isinstance(result, str):
        return False, ""
    lower = result[:500].lower()
    if '"error"' in lower or '"failed"' in lower or result.startswith("Error"):
        return True, " [error]"
    return False, ""


def _get_cute_tool_message(tool_name: str, args: dict | None, duration: float, result: str | None = None) -> str:
    args = args if isinstance(args, dict) else {}
    dur = f"{duration:.1f}s"
    is_failure, failure_suffix = detect_tool_failure(tool_name, result)

    def _trunc(s: Any, n: int = 40) -> str:
        s = _oneline(str(s))
        return (s[: n - 3] + "...") if len(s) > n else s

    def _wrap(line: str) -> str:
        return line if not is_failure else f"{line}{failure_suffix}"

    if tool_name == "web_search":
        return _wrap(f"┊ 🔍 search    {_trunc(args.get('query', ''), 42)}  {dur}")
    if tool_name == "clarify":
        return _wrap(f"┊ ❓ ask       {_trunc(args.get('question', ''), 42)}  {dur}")
    if tool_name == "memory":
        action = args.get("action", "?")
        target = args.get("target", "?")
        if action == "add":
            return _wrap(f"┊ 🧠 memory    +{target}: \"{_trunc(args.get('content', ''), 30)}\"  {dur}")
        if action == "replace":
            return _wrap(f"┊ 🧠 memory    ~{target}: \"{_trunc(args.get('old_text') or '<missing old_text>', 20)}\"  {dur}")
        if action == "remove":
            return _wrap(f"┊ 🧠 memory    -{target}: \"{_trunc(args.get('old_text') or '<missing old_text>', 20)}\"  {dur}")
        return _wrap(f"┊ 🧠 memory    {action}  {dur}")
    if tool_name == "todo":
        todos = args.get("todos")
        count = f"{len(todos)} items" if isinstance(todos, list) else args.get("action", "update")
        return _wrap(f"┊ ✅ todo      {_trunc(count, 30)}  {dur}")
    if tool_name == "session_search":
        return _wrap(f"┊ 🔎 recall    {_trunc(args.get('query', ''), 42)}  {dur}")
    if tool_name == "skills_list":
        return _wrap(f"┊ 📚 skills    list {args.get('category', 'all')}  {dur}")
    if tool_name == "skill_view":
        label = args.get("name", "")
        file_path = args.get("file_path")
        if file_path:
            label = f"{label} → {file_path}" if label else str(file_path)
        return _wrap(f"┊ 📚 skill     {_trunc(label, 44)}  {dur}")
    if tool_name == "bind_campaign":
        return _wrap(f"┊ 🔗 bind      {_trunc(args.get('campaign_id', ''), 36)}  {dur}")
    if tool_name == "campaign_brief_update":
        fields = args.get("fields")
        keys = ", ".join(str(k) for k in fields) if isinstance(fields, dict) and fields else "fields"
        return _wrap(f"┊ 📝 brief     +{_trunc(keys, 40)}  {dur}")
    if tool_name == "campaign_brief_get":
        return _wrap(f"┊ 📋 brief     read  {dur}")
    if tool_name == "research_list":
        return _wrap(f"┊ 🗂 research  list  {dur}")
    if tool_name == "research_get_section":
        section = str(args.get("section", ""))
        return _wrap(f"┊ 📋 research  {_trunc(section or 'section', 36)}  {dur}")
    if tool_name == "campaign_brief_create":
        data = _safe_json_loads(result)
        status = data.get("error") if isinstance(data, dict) else None
        return _wrap(f"┊ ✅ brief     {_trunc(status or 'created', 30)}  {dur}")
    if tool_name == "campaign_proposal_save":
        text = str(args.get("text", ""))
        return _wrap(f"┊ 📄 proposal  {len(text)} chars  {dur}")
    if tool_name == "form_present":
        return _wrap(f"┊ 📋 form      {_trunc(str(args.get('title') or 'readonly'), 30)}  {dur}")
    if tool_name == "form_get":
        return _wrap(f"┊ 📋 form      read  {dur}")
    if tool_name == "form_clear":
        return _wrap(f"┊ 📋 form      clear  {dur}")
    if tool_name == "generate_creator_filter":
        data = _safe_json_loads(result) or {}
        count = data.get("comboCount") if isinstance(data, dict) else None
        detail = f"{count}개 조합" if isinstance(count, int) else "검색 조건 준비"
        return _wrap(f"┊ 🔎 filter    {detail}  {dur}")
    if tool_name == "search_creators":
        data = _safe_json_loads(result) or {}
        added = data.get("added") if isinstance(data, dict) else None
        detail = f"+{added}명" if isinstance(added, int) else "검색"
        return _wrap(f"┊ 🔎 search    {detail}  {dur}")
    if tool_name == "process_swipe_feedback":
        return _wrap(f"┊ 👍 feedback  스와이프 반영  {dur}")
    if tool_name == "generate_lookalikes":
        data = _safe_json_loads(result) or {}
        added = data.get("added") if isinstance(data, dict) else None
        detail = f"최종 후보 +{added}명" if isinstance(added, int) else "유사 크리에이터"
        return _wrap(f"┊ 🔎 similar   {detail}  {dur}")
    if tool_name == "enrich_creator_emails":
        return _wrap(f"┊ ✉️ enrich    연락처 확인  {dur}")
    if tool_name == "calculate_top_up":
        return _wrap(f"┊ 📊 top-up    목표 계산  {dur}")
    if tool_name == "delegate_task":
        tasks = args.get("tasks")
        if tasks and isinstance(tasks, list):
            task_count, goals = _delegate_task_goal_parts(tasks, per_goal_len=30)
            detail = " | ".join(goals) if goals else "parallel"
            return _wrap(f"┊ 🔀 delegate  {task_count or len(tasks)}x: {_trunc(detail, 35)}  {dur}")
        return _wrap(f"┊ 🔀 delegate  {_trunc(args.get('goal', ''), 35)}  {dur}")
    if tool_name.startswith("mcp__"):
        short = tool_name.split("__")[-1]
        return _wrap(f"┊ 🔌 {short[:9]:9} {_trunc(build_tool_preview(tool_name, args) or '', 35)}  {dur}")

    preview = build_tool_preview(tool_name, args) or ""
    return _wrap(f"┊ {get_tool_emoji(tool_name)} {tool_name[:9]:9} {_trunc(preview, 35)}  {dur}")


def get_cute_tool_message(tool_name: str, args: dict | None, duration: float, result: str | None = None) -> str:
    """Render a completion label without letting cosmetic failures escape."""
    try:
        return _get_cute_tool_message(tool_name, args, duration, result=result)
    except Exception as exc:  # noqa: BLE001 — display must never abort a turn
        logger.debug("Tool completion label failed for %s: %s", tool_name, exc)
        safe_name = tool_name[:9] if isinstance(tool_name, str) and tool_name else "tool"
        safe_duration = f"{duration:.1f}s" if isinstance(duration, (int, float)) else "done"
        return f"┊ ⚡ {safe_name:9} completed  {safe_duration}"


def redact_tool_args_for_display(tool_name: str, args: dict | None) -> dict | None:
    """Hide secrets before args leave the process (upstream redacts browser typing)."""
    if not isinstance(args, dict):
        return args
    hidden = {"api_key", "apikey", "token", "password", "secret", "authorization"}
    if not any(k.lower() in hidden for k in args):
        return args
    return {k: ("***" if k.lower() in hidden else v) for k, v in args.items()}
