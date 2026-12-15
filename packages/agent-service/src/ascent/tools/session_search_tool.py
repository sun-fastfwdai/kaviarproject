"""session_search — find facts from earlier in this chat's history.

Ported from hermes-agent ``tools/session_search_tool.py``. Upstream searches the
SQLite FTS5 transcript; here we do a case-insensitive substring scan over
``gateway_messages`` for every session_id this chat has had (so a ``/new`` doesn't
hide older facts), via ``SessionStore.search_messages``.
"""

from __future__ import annotations

import json
from typing import Any

from .registry import ToolContext, registry, tool_error


async def _handle(args: dict[str, Any], ctx: ToolContext) -> str:
    query = (args.get("query") or "").strip()
    if not query:
        return tool_error("`query` is required.")
    limit = args.get("limit")
    limit = int(limit) if isinstance(limit, (int, float, str)) and str(limit).isdigit() else 10
    limit = max(1, min(limit, 25))
    results = await ctx.store.search_messages(ctx.session_key, query, limit)
    return json.dumps({"query": query, "results": results}, ensure_ascii=False)


SESSION_SEARCH_SCHEMA = {
    "name": "session_search",
    "description": (
        "Search this chat's own message history for prior facts you may have forgotten "
        "(what the user said earlier, decisions made, numbers mentioned). Returns matching "
        "past messages newest-first. Use before asking the user to repeat themselves."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "query": {"type": "string", "description": "Text to look for in prior messages."},
            "limit": {"type": "integer", "description": "Max results (default 10, max 25)."},
        },
        "required": ["query"],
    },
}


registry.register(
    name="session_search",
    toolset="session_search",
    schema=SESSION_SEARCH_SCHEMA,
    handler=_handle,
    emoji="🔎",
)
