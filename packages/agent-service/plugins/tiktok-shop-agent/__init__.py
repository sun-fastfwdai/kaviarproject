"""TikTok Shop creator tools for Kaya, on a tiktok_shop_agent campaign only."""

from __future__ import annotations

from . import tools as _tools

TOOLSET = "tiktok_shop_agent"


def register(ctx) -> None:
    for spec in _tools._TOOLS:
        ctx.register_tool(
            name=spec["name"],
            toolset=spec["toolset"],
            schema=spec["schema"],
            handler=spec["handler"],
            emoji=spec.get("emoji") or "",
        )
