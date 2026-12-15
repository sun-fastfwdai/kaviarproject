"""memory — persist and recall cross-turn facts about the brand/campaign.

Ported from hermes-agent ``tools/memory_tool.py`` (a key/value long-term store),
re-backed onto Postgres ``gateway_memory`` (namespace="memory") scoped per chat
via ``session_key`` instead of upstream's SQLite/vector store.
"""

from __future__ import annotations

import json
from typing import Any

from .registry import ToolContext, registry, tool_error

NAMESPACE = "memory"


async def _handle(args: dict[str, Any], ctx: ToolContext) -> str:
    action = (args.get("action") or "").strip().lower()
    store = ctx.store
    key = (args.get("key") or "").strip()

    if action == "set":
        if not key:
            return tool_error("`key` is required for set.")
        value = args.get("value")
        if value is None:
            return tool_error("`value` is required for set.")
        await store.memory_set(ctx.session_key, NAMESPACE, key, str(value))
        return json.dumps({"status": "saved", "key": key}, ensure_ascii=False)

    if action == "get":
        if not key:
            return tool_error("`key` is required for get.")
        value = await store.memory_get(ctx.session_key, NAMESPACE, key)
        return json.dumps({"key": key, "value": value}, ensure_ascii=False)

    if action == "list":
        items = await store.memory_list(ctx.session_key, NAMESPACE)
        return json.dumps({"items": items}, ensure_ascii=False)

    if action == "delete":
        if not key:
            return tool_error("`key` is required for delete.")
        deleted = await store.memory_delete(ctx.session_key, NAMESPACE, key)
        return json.dumps({"status": "deleted" if deleted else "missing", "key": key}, ensure_ascii=False)

    return tool_error("`action` must be one of: set, get, list, delete.")


MEMORY_SCHEMA = {
    "name": "memory",
    "description": (
        "Long-term memory for this chat: remember durable facts across turns (brand "
        "preferences, do-not-contact creators, budget, tone). Use action=set to store a "
        "fact under a short key, action=get to recall one, action=list to see all, "
        "action=delete to remove. Do NOT store transient or per-turn scratch here — use `todo` for that."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "action": {"type": "string", "enum": ["set", "get", "list", "delete"]},
            "key": {"type": "string", "description": "Short stable key, e.g. 'preferred_tone'."},
            "value": {"type": "string", "description": "Value to store (for action=set)."},
        },
        "required": ["action"],
    },
}


registry.register(name="memory", toolset="memory", schema=MEMORY_SCHEMA, handler=_handle, emoji="🧠")
