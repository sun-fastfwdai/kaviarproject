"""Logistics plugin — tools live here, not in the agent core."""

from __future__ import annotations

from . import tools as _tools

TOOLSET = 'logistics'


def register(ctx) -> None:
    for spec in _tools._TOOLS:
        ctx.register_tool(
            name=spec["name"],
            toolset=spec["toolset"],
            schema=spec["schema"],
            handler=spec["handler"],
            emoji=spec.get("emoji") or "",
        )
