"""todo — a lightweight in-thread checklist for multi-step CM work.

Ported from hermes-agent ``tools/todo_tool.py`` (per-conversation task list),
re-backed onto Postgres ``gateway_memory`` (namespace="todo"). Each item is a
row whose value is ``{"text","done"}``; keys are stable slugs so the agent can
mark items complete across turns.
"""

from __future__ import annotations

import json
import re
import uuid
from typing import Any

from .registry import ToolContext, registry, tool_error

NAMESPACE = "todo"


def _slug(text: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:40]
    return base or uuid.uuid4().hex[:8]


async def _handle(args: dict[str, Any], ctx: ToolContext) -> str:
    action = (args.get("action") or "").strip().lower()
    store = ctx.store

    if action == "add":
        text = (args.get("text") or "").strip()
        if not text:
            return tool_error("`text` is required for add.")
        key = _slug(text)
        await store.memory_set(ctx.session_key, NAMESPACE, key, json.dumps({"text": text, "done": False}))
        return json.dumps({"status": "added", "key": key, "text": text}, ensure_ascii=False)

    if action == "list":
        rows = await store.memory_list(ctx.session_key, NAMESPACE)
        items = []
        for row in rows:
            try:
                payload = json.loads(row["value"])
            except (json.JSONDecodeError, TypeError):
                payload = {"text": row["value"], "done": False}
            items.append({"key": row["key"], "text": payload.get("text"), "done": bool(payload.get("done"))})
        return json.dumps({"items": items}, ensure_ascii=False)

    if action == "complete":
        key = (args.get("key") or "").strip()
        if not key:
            return tool_error("`key` is required for complete.")
        existing = await store.memory_get(ctx.session_key, NAMESPACE, key)
        if existing is None:
            return json.dumps({"status": "missing", "key": key}, ensure_ascii=False)
        try:
            payload = json.loads(existing)
        except (json.JSONDecodeError, TypeError):
            payload = {"text": existing, "done": False}
        payload["done"] = True
        await store.memory_set(ctx.session_key, NAMESPACE, key, json.dumps(payload))
        return json.dumps({"status": "completed", "key": key}, ensure_ascii=False)

    if action == "clear":
        rows = await store.memory_list(ctx.session_key, NAMESPACE)
        for row in rows:
            await store.memory_delete(ctx.session_key, NAMESPACE, row["key"])
        return json.dumps({"status": "cleared", "count": len(rows)}, ensure_ascii=False)

    return tool_error("`action` must be one of: add, list, complete, clear.")


TODO_SCHEMA = {
    "name": "todo",
    "description": (
        "Track a short checklist for a multi-step task in this chat (e.g. 'check macro status', "
        "'draft outreach', 'confirm budget with user'). action=add to add an item, action=list "
        "to review, action=complete (with the item's key) to check one off, action=clear to reset. "
        "Use this for the current task's steps; use `memory` for durable facts."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "action": {"type": "string", "enum": ["add", "list", "complete", "clear"]},
            "text": {"type": "string", "description": "Item text (for action=add)."},
            "key": {"type": "string", "description": "Item key (for action=complete)."},
        },
        "required": ["action"],
    },
}


registry.register(name="todo", toolset="todo", schema=TODO_SCHEMA, handler=_handle, emoji="✅")
