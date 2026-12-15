"""Commerce plugin — Shopify, Amazon, and TikTok Shop for the logistics chat."""

from __future__ import annotations

from . import tools as _tools

TOOLSET = "commerce"


def register(ctx) -> None:
    for spec in _tools._TOOLS:
        ctx.register_tool(
            name=spec["name"],
            toolset=spec["toolset"],
            schema=spec["schema"],
            handler=spec["handler"],
            emoji=spec.get("emoji") or "",
        )
