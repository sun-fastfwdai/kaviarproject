"""Ascent tool registry — chat plumbing that every bot can borrow.

Import side effect: importing this package registers the builtin chat tools
into the shared ``registry``. Domain tools (store, inbox, research, …) live
in ``plugins/`` and register through ``load_plugins``.

Which of these tools a chat may call comes from its
``profiles/<name>/profile.yaml`` allowlist.

MCP tools are *not* registered on import — call
:func:`ascent.tools.mcp_tool.discover_mcp_tools` at gateway startup.
"""

from __future__ import annotations

from .registry import (  # noqa: F401
    ToolContext,
    registry,
    tool_error,
)

# Registration side effects (order-independent, but registry must exist first).
from . import clarify_tool  # noqa: E402,F401
from . import memory_tool  # noqa: E402,F401
from . import session_search_tool  # noqa: E402,F401
from . import todo_tool  # noqa: E402,F401
from . import skills_tool  # noqa: E402,F401
from . import bind_campaign  # noqa: E402,F401
from . import mcp_tool  # noqa: E402,F401  — module load only; discovery is explicit

__all__ = [
    "registry",
    "tool_error",
    "ToolContext",
    "mcp_tool",
]
