"""bind_campaign — attach this chat session to a campaign UUID.

Also used by Slack ``/campaign``. Campaign listing/status/delegation tools that
used to call the archived LangGraph agent-service were removed; add new ones here
when those pipelines are ported into this loop.
"""

from __future__ import annotations

import json
from typing import Any

from .registry import ToolContext, registry, tool_error


async def _bind_campaign(args: dict[str, Any], ctx: ToolContext) -> str:
    campaign_id = (args.get("campaign_id") or "").strip()
    if not campaign_id:
        return tool_error("`campaign_id` is required.")
    if not await ctx.store.bind_campaign(ctx.session_key, campaign_id):
        return tool_error(
            f"No campaign `{campaign_id}` exists. Ask the user which campaign this is; "
            "do not invent an id."
        )
    ctx.campaign_id = campaign_id  # visible to later tools this turn
    return json.dumps({"status": "bound", "campaign_id": campaign_id}, ensure_ascii=False)


BIND_CAMPAIGN_SCHEMA = {
    "name": "bind_campaign",
    "description": (
        "Bind this chat to a specific campaign by id, so later turns act on it. Ask the user for the "
        "campaign id if you don't have one."
    ),
    "parameters": {
        "type": "object",
        "properties": {"campaign_id": {"type": "string", "description": "Campaign UUID."}},
        "required": ["campaign_id"],
    },
}


registry.register(name="bind_campaign", toolset="campaign", schema=BIND_CAMPAIGN_SCHEMA, handler=_bind_campaign, emoji="🔗")
