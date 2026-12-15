"""Tool execution — ported from hermes-agent ``agent/tool_executor.py``.

Upstream has concurrent/sequential/segmented executors with guardrails, approval
gates, and result classification. The MVP keeps the essential contract: for each
tool call in the assistant turn, dispatch to the registry and append an
OpenAI-format ``role="tool"`` result message keyed by ``tool_call_id``. Sequential
execution keeps ordering deterministic and side effects (e.g. bind_campaign
mutating ctx) visible to later calls in the same turn.
"""

from __future__ import annotations

import json
import logging
import time
from typing import Any, Callable, Optional

from ..tools.registry import ToolContext, ToolRegistry
from . import display
from .llm import AssistantMessage

logger = logging.getLogger("ascent.agent.tools")

_FILTER_DEBUG_TOOLS = frozenset({"generate_creator_filter", "search_creators"})


def _filter_debug_detail(name: str, result: str) -> Optional[dict[str, Any]]:
    """Extract IC filter fields from a tool JSON result for the web CM console."""
    try:
        parsed = json.loads(result)
    except (TypeError, ValueError, json.JSONDecodeError):
        return None
    if not isinstance(parsed, dict):
        return None
    detail: dict[str, Any] = {"tool": name}
    filt = parsed.get("filter")
    if isinstance(filt, dict) and "filters" in filt:
        detail["filters"] = filt.get("filters")
        detail["filter_version"] = filt.get("version")
    elif "filters" in parsed:
        detail["filters"] = parsed.get("filters")
        detail["filter_version"] = parsed.get("filter_version")
    for key in ("platforms", "probe", "adjustments", "decisions", "warning", "error", "ok"):
        if key in parsed:
            detail[key] = parsed[key]
    return detail if len(detail) > 1 else None


_DRAFT_TOOLS = frozenset({"create_draft", "update_draft", "create_drafts"})


def _draft_ids_from_result(name: str, result: str) -> list[str]:
    """Draft ids a write just staged, so the chat can put the user's files on them."""
    if name not in _DRAFT_TOOLS or not isinstance(result, str):
        return []
    try:
        parsed = json.loads(result)
    except (TypeError, ValueError, json.JSONDecodeError):
        return []
    if not isinstance(parsed, dict):
        return []
    ids: list[str] = []
    draft = parsed.get("draft")
    if isinstance(draft, dict) and isinstance(draft.get("id"), str):
        ids.append(draft["id"])
    staged = parsed.get("staged")
    if isinstance(staged, list):
        for item in staged:
            if isinstance(item, dict) and isinstance(item.get("draftId"), str):
                ids.append(item["draftId"])
    return ids


def emit_event(ctx: ToolContext, event: dict[str, Any]) -> None:
    """Hand a progress event to ``ctx.on_event``; display must never break a turn."""
    callback = getattr(ctx, "on_event", None)
    if callback is None:
        return
    event.setdefault("depth", int(getattr(ctx, "nesting_depth", 0) or 0))
    try:
        callback(event)
    except Exception:  # noqa: BLE001 - cosmetic path
        logger.debug("on_event callback failed", exc_info=True)


async def execute_tool_calls(
    assistant: AssistantMessage,
    ctx: ToolContext,
    registry: ToolRegistry,
    on_tool: Optional[Callable[[str, dict[str, Any]], None]] = None,
) -> list[dict[str, Any]]:
    """Run every tool call in ``assistant`` and return their result messages."""
    results: list[dict[str, Any]] = []
    for tc in assistant.tool_calls:
        if on_tool is not None:
            on_tool(tc.name, tc.arguments)
        args_preview = json.dumps(tc.arguments, ensure_ascii=False, default=str)
        if len(args_preview) > 400:
            args_preview = args_preview[:399] + "…"
        logger.info("tool → %s(%s)", tc.name, args_preview)

        # Mirrors upstream tool_executor: ``tool.started`` before dispatch,
        # ``tool.completed`` (duration, failure flag, cute line) after.
        display_args = display.redact_tool_args_for_display(tc.name, tc.arguments) or tc.arguments
        emit_event(
            ctx,
            {
                "type": "tool.started",
                "id": tc.id,
                "name": tc.name,
                "emoji": display.get_tool_emoji(tc.name),
                "preview": display.build_tool_preview(tc.name, display_args),
                "args": display_args,
            },
        )
        started = time.monotonic()
        result = await registry.dispatch(tc.name, tc.arguments, ctx)
        duration = time.monotonic() - started
        is_error, _suffix = display.detect_tool_failure(tc.name, result)
        completed: dict[str, Any] = {
            "type": "tool.completed",
            "id": tc.id,
            "name": tc.name,
            "emoji": display.get_tool_emoji(tc.name),
            "duration": round(duration, 2),
            "is_error": is_error,
            "line": display.get_cute_tool_message(tc.name, display_args, duration, result=result),
        }
        if tc.name in _FILTER_DEBUG_TOOLS:
            detail = _filter_debug_detail(tc.name, result)
            if detail is not None:
                completed["detail"] = detail
        draft_ids = _draft_ids_from_result(tc.name, result)
        if draft_ids:
            completed["detail"] = {**(completed.get("detail") or {}), "draftIds": draft_ids}
        emit_event(ctx, completed)

        result_preview = result if len(result) <= 500 else result[:499] + "…"
        logger.debug("tool ← %s %s", tc.name, " ".join(result_preview.split()))
        results.append({"role": "tool", "tool_call_id": tc.id, "content": result})
    return results
