"""creator-ops plugin — the campaign board and the ops adapters behind it.

Tools live in ``tools.py``; this file only registers them under the
``creator_ops`` toolset so a profile can take the set whole.
"""

from __future__ import annotations

from . import tools as _tools

TOOLSET = "creator_ops"


def register(ctx) -> None:
    for spec in _tools._TOOLS:
        ctx.register_tool(
            name=spec["name"],
            toolset=spec["toolset"],
            schema=spec["schema"],
            handler=spec["handler"],
            emoji=spec.get("emoji") or "",
        )
