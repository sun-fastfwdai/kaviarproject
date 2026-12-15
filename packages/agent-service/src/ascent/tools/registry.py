"""Tool registry and dispatch — ported from hermes-agent.

Condenses two upstream concerns into one small module:
- ``tools/registry.py`` — the ``registry.register(...)`` pattern + ``tool_error``
- ``model_tools.py``     — ``get_tool_definitions`` (schemas) + ``handle_function_call`` (dispatch)

Upstream's third concern, ``toolsets.py``, is data now: the allowlist for a chat
lives in the calling bot's ``profiles/<name>/profile.yaml``, which names either
tools or the toolsets they were registered under (:meth:`names_in_toolset`).

Contract per tool (same shape upstream uses): an OpenAI function schema dict
``{"name","description","parameters"}`` plus an async ``handler(args, ctx) -> str``
that returns a JSON string. The loop wraps schemas as ``{"type":"function", ...}``.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Awaitable, Callable, Optional

if TYPE_CHECKING:  # avoid runtime import cycles
    from ..session_store import SessionStore


def tool_error(message: str) -> str:
    """Uniform error envelope (upstream ``tools.registry.tool_error``)."""
    return json.dumps({"error": message}, ensure_ascii=False)


@dataclass
class ToolContext:
    """Per-turn context handed to every tool handler.

    ``campaign_id`` is mutable: ``bind_campaign`` updates it so later tools in
    the same turn see the new binding. ``pending_clarify`` lets the ``clarify``
    tool end the turn by surfacing its question as the reply (chat semantics).
    ``delegated_run_ids`` is filled when a nested agent run completes.

    Nest fields (``llm``, ``max_iterations``, ``interrupt``, ``on_tool``,
    ``nesting_depth``) let CM tools spawn a synchronous sub-agent turn.

    ``on_event`` receives turn-progress dicts (``thinking`` / ``tool.started`` /
    ``tool.completed``; see :func:`ascent.agent.conversation.emit_event`) so a
    platform can animate what the agent is doing. Nested agents inherit it, so
    a sub-agent's tool calls surface too (with ``depth`` > 0).
    """

    session_key: str
    session_id: str
    campaign_id: Optional[str]
    store: "SessionStore"
    skills_dir: str
    #: What the session's ``thread_id`` is, read per the profile's
    #: ``thread_role``: a store slug, a brief id, a brand id. Only ``campaign``
    #: is bound to ``campaign_id`` above, so a brand-threaded bot's tools have
    #: nowhere else to read their tenant from.
    thread_id: Optional[str] = None
    delegated_run_ids: list[str] = field(default_factory=list)
    pending_clarify: Optional[str] = None
    # Nested-agent wiring (set by AgentManager for the CM turn).
    llm: Any = None
    max_iterations: int = 8
    interrupt: Any = None
    on_tool: Any = None
    on_event: Any = None
    nesting_depth: int = 0


ToolHandler = Callable[[dict[str, Any], ToolContext], Awaitable[str]]


@dataclass
class _Tool:
    name: str
    toolset: str
    schema: dict[str, Any]
    handler: ToolHandler
    emoji: str = ""


class ToolRegistry:
    def __init__(self) -> None:
        self._tools: dict[str, _Tool] = {}

    def register(
        self,
        *,
        name: str,
        toolset: str,
        schema: dict[str, Any],
        handler: ToolHandler,
        emoji: str = "",
    ) -> None:
        self._tools[name] = _Tool(name=name, toolset=toolset, schema=schema, handler=handler, emoji=emoji)

    def unregister(self, name: str) -> bool:
        """Remove a tool by name. Returns True if it was present."""
        return self._tools.pop(name, None) is not None

    def has(self, name: str) -> bool:
        return name in self._tools

    def names(self) -> list[str]:
        return list(self._tools)

    def get_toolset(self, name: str) -> Optional[str]:
        tool = self._tools.get(name)
        return tool.toolset if tool is not None else None

    def names_in_toolset(self, toolset: str) -> list[str]:
        """Every registered tool under *toolset*, in registration order.

        A profile names the set rather than its members so the bots that took a
        plugin's job keep up with it: a tool added to the set reaches them
        without an edit, and a tool they must not have is named in ``exclude``.
        """
        return [name for name, tool in self._tools.items() if tool.toolset == toolset]

    def get_definitions(self, enabled: list[str]) -> list[dict[str, Any]]:
        """OpenAI-format tool defs for the enabled+registered names, in order."""
        out: list[dict[str, Any]] = []
        for name in enabled:
            tool = self._tools.get(name)
            if tool is not None:
                out.append({"type": "function", "function": tool.schema})
        return out

    async def dispatch(self, name: str, args: dict[str, Any] | None, ctx: ToolContext) -> str:
        """Route one tool call to its handler; never raises to the loop."""
        tool = self._tools.get(name)
        if tool is None:
            return tool_error(f"Unknown tool: {name}")
        try:
            return await tool.handler(args or {}, ctx)
        except Exception as exc:  # noqa: BLE001 - surface as a tool result, keep loop alive
            return tool_error(f"{name} failed: {exc}")


registry = ToolRegistry()

# Which tools a chat may call is not here: it is each bot's ``profile.yaml``
# under ``profiles/``, read by :mod:`ascent.profiles`. A tool registers itself
# globally; a profile allowlists it.
