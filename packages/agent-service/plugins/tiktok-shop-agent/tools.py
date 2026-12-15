"""Thin adapters over Kay's TikTok Shop campaign route.

The seller token stays on Kay. These tools send the bound campaign id and
the action. A campaign that is not tiktok_shop_agent, or a shop that is not
connected, comes back as a refusal the model can say out loud.
"""

from __future__ import annotations

import json
import logging
import os
from typing import Any, Optional

import aiohttp

from ascent.tools.registry import ToolContext, tool_error

logger = logging.getLogger("ascent.tiktok_shop_agent")

_TOOLS: list[dict] = []
TOOLSET = "tiktok_shop_agent"

_REFUSAL = {
    "wrong_campaign_type": (
        "This campaign is not a TikTok Shop agent campaign. Say so and stop. "
        "Do not search creators or send a message."
    ),
    "not_connected": (
        "TikTok Shop is not connected for this brand. Connecting is the consent "
        "screen in Settings. Say so and stop."
    ),
    "not_live": (
        "TikTok Shop is saved without an API grant. The person has to reconnect "
        "it in Settings before creators can be read or messaged."
    ),
    "token_unusable": (
        "The stored TikTok Shop token cannot be used. Tell the person to reconnect "
        "the shop in Settings."
    ),
}


def _register(**kwargs):
    kwargs.setdefault("toolset", TOOLSET)
    _TOOLS.append(kwargs)


def _kay_base() -> str:
    raw = (os.environ.get("KAY_WEB_URL") or "").strip().rstrip("/")
    if raw:
        return raw
    if os.environ.get("RAILWAY_ENVIRONMENT") or os.environ.get("RAILWAY_ENVIRONMENT_NAME"):
        raise RuntimeError("KAY_WEB_URL is not set; refusing to call localhost from Railway")
    return "http://localhost:3000"


def _headers() -> dict[str, str]:
    out: dict[str, str] = {}
    token = (os.environ.get("KAY_INTERNAL_TOKEN") or "").strip()
    if token:
        out["x-kay-internal-token"] = token
    return out


async def _json_call(method: str, path: str, payload: Optional[dict[str, Any]] = None) -> tuple[int, Any]:
    url = f"{_kay_base()}{path}"
    timeout = aiohttp.ClientTimeout(total=60)
    async with aiohttp.ClientSession(timeout=timeout) as session:
        async with session.request(method, url, json=payload, headers=_headers()) as res:
            try:
                body = await res.json(content_type=None)
            except Exception:  # noqa: BLE001
                body = {"error": (await res.text())[:200]}
            return res.status, body


def _campaign_id(ctx: ToolContext) -> str:
    return (getattr(ctx, "campaign_id", None) or "").strip()


def _refused(body: dict[str, Any]) -> str:
    reason = str(body.get("reason") or "unavailable")
    return json.dumps(
        {
            "available": False,
            "reason": reason,
            "next_step": _REFUSAL.get(reason, "TikTok Shop could not be used. Say what failed."),
        },
        ensure_ascii=False,
    )


async def _call(action: str, args: dict[str, Any], ctx: ToolContext) -> str:
    campaign_id = _campaign_id(ctx)
    if not campaign_id:
        return tool_error("No campaign is bound to this chat.")
    payload = {"action": action, **args}
    status, body = await _json_call("POST", f"/api/internal/campaigns/{campaign_id}/tiktok-shop", payload)
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"{action} failed ({status})")
    if body.get("ok") is False:
        return _refused(body)
    return json.dumps(body, ensure_ascii=False, default=str)


def _drop_empty(args: dict[str, Any], keys: tuple[str, ...]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for key in keys:
        value = args.get(key)
        if value is None or value == "":
            continue
        out[key] = value
    return out


async def _search(args: dict[str, Any], ctx: ToolContext) -> str:
    keyword = str(args.get("keyword") or "").strip()
    if not keyword:
        return tool_error("keyword is required")
    return await _call("search-creators", _drop_empty({"keyword": keyword, "pageToken": args.get("pageToken")}, ("keyword", "pageToken")), ctx)


async def _lookup(args: dict[str, Any], ctx: ToolContext) -> str:
    username = str(args.get("username") or "").strip()
    if not username:
        return tool_error("username is required")
    return await _call("lookup-creator", {"username": username}, ctx)


async def _create(args: dict[str, Any], ctx: ToolContext) -> str:
    payload = args.get("input")
    if not isinstance(payload, dict):
        return tool_error("input is required")
    return await _call("create-collaboration", {"input": payload}, ctx)


async def _link(args: dict[str, Any], ctx: ToolContext) -> str:
    collaboration_id = str(args.get("collaborationId") or "").strip()
    if not collaboration_id:
        return tool_error("collaborationId is required")
    return await _call("collaboration-link", {"collaborationId": collaboration_id}, ctx)


async def _open(args: dict[str, Any], ctx: ToolContext) -> str:
    creator_open_id = str(args.get("creatorOpenId") or "").strip()
    if not creator_open_id:
        return tool_error("creatorOpenId is required")
    return await _call("open-conversation", {"creatorOpenId": creator_open_id}, ctx)


async def _text(args: dict[str, Any], ctx: ToolContext) -> str:
    conversation_id = str(args.get("conversationId") or "").strip()
    text = str(args.get("text") or "").strip()
    if not conversation_id or not text:
        return tool_error("conversationId and text are required")
    payload: dict[str, Any] = {"conversationId": conversation_id, "text": text}
    product_id = str(args.get("productId") or "").strip()
    offer = str(args.get("offer") or "").strip()
    rate = args.get("commissionRate")
    if product_id:
        payload["productId"] = product_id
    if offer in ("affiliate", "seeding"):
        payload["offer"] = offer
    if isinstance(rate, int) and not isinstance(rate, bool):
        payload["commissionRate"] = rate
    return await _call("send-text", payload, ctx)


async def _card(args: dict[str, Any], ctx: ToolContext) -> str:
    conversation_id = str(args.get("conversationId") or "").strip()
    collaboration_id = str(args.get("collaborationId") or "").strip()
    if not conversation_id or not collaboration_id:
        return tool_error("conversationId and collaborationId are required")
    return await _call(
        "send-collaboration-card",
        {"conversationId": conversation_id, "collaborationId": collaboration_id},
        ctx,
    )


async def _list(args: dict[str, Any], ctx: ToolContext) -> str:
    status = str(args.get("status") or "").strip()
    if status not in ("UNREAD", "UNREPLIED"):
        return tool_error("status must be UNREAD or UNREPLIED")
    return await _call("list-conversations", _drop_empty({"status": status, "pageToken": args.get("pageToken")}, ("status", "pageToken")), ctx)


async def _unread(args: dict[str, Any], ctx: ToolContext) -> str:
    return await _call("latest-unread", {}, ctx)


async def _messages(args: dict[str, Any], ctx: ToolContext) -> str:
    conversation_id = str(args.get("conversationId") or "").strip()
    if not conversation_id:
        return tool_error("conversationId is required")
    return await _call(
        "get-messages",
        _drop_empty({"conversationId": conversation_id, "pageToken": args.get("pageToken")}, ("conversationId", "pageToken")),
        ctx,
    )


async def _read(args: dict[str, Any], ctx: ToolContext) -> str:
    ids = args.get("conversationIds")
    if not isinstance(ids, list) or not ids:
        return tool_error("conversationIds is required")
    return await _call("mark-read", {"conversationIds": ids}, ctx)


_PAGE = {"type": "string", "description": "Page token from the previous result. Omit on the first page."}

_register(
    name="tts_search_creators",
    emoji="🔎",
    schema={
        "name": "tts_search_creators",
        "description": (
            "Search TikTok Shop's creator marketplace for this campaign. "
            "Returns username, creatorOpenId, followers, GMV or a range, and units sold. "
            "offerFit affiliate means a numeric GMV. offerFit seeding means a range only, or no sales. "
            "Read freely. Only on a TikTok Shop agent campaign."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "keyword": {"type": "string", "description": "Search words or a handle, without @."},
                "pageToken": _PAGE,
            },
            "required": ["keyword"],
        },
    },
    handler=_search,
)

_register(
    name="tts_lookup_creator",
    emoji="🔎",
    schema={
        "name": "tts_lookup_creator",
        "description": (
            "One creator's last-30-day Shop GMV by exact username. "
            "found false means this shop's marketplace has no such username. "
            "A withheld amount comes back as a range and offerFit seeding."
        ),
        "parameters": {
            "type": "object",
            "properties": {"username": {"type": "string"}},
            "required": ["username"],
        },
    },
    handler=_lookup,
)

_register(
    name="tts_create_collaboration",
    emoji="✉️",
    schema={
        "name": "tts_create_collaboration",
        "description": (
            "Stage a collaboration card on the board. It does not send. "
            "Only after the person named the creator and the offer. "
            "Affiliate: target_commission_rate in basis points (1000 = 10%) and has_free_sample false. "
            "Seeding: has_free_sample true. The product id comes from the person. "
            "The person sends it from Outreach to send."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "input": {
                    "type": "object",
                    "description": (
                        "name, end_time (future unix seconds), products[{id, target_commission_rate}], "
                        "creator_user_open_ids, seller_contact_info.email, "
                        "free_sample_rule{has_free_sample, is_sample_approval_exempt}."
                    ),
                },
            },
            "required": ["input"],
        },
    },
    handler=_create,
)

_register(
    name="tts_collaboration_link",
    emoji="🔗",
    schema={
        "name": "tts_collaboration_link",
        "description": "Invitation link for a collaboration id this shop already created.",
        "parameters": {
            "type": "object",
            "properties": {"collaborationId": {"type": "string"}},
            "required": ["collaborationId"],
        },
    },
    handler=_link,
)

_register(
    name="tts_open_conversation",
    emoji="💬",
    schema={
        "name": "tts_open_conversation",
        "description": (
            "Open the shop's conversation with one creator, or return the existing one. "
            "Needs creatorOpenId from search or lookup. Only after the person named that creator."
        ),
        "parameters": {
            "type": "object",
            "properties": {"creatorOpenId": {"type": "string"}},
            "required": ["creatorOpenId"],
        },
    },
    handler=_open,
)

_register(
    name="tts_send_text",
    emoji="💬",
    schema={
        "name": "tts_send_text",
        "description": (
            "Stage a text DM on the board. It does not send. "
            "Only after the person named the creator and the offer. "
            "Pass productId and offer (affiliate or seeding) and, for affiliate, commissionRate "
            "in basis points. The person sends it from the board."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "conversationId": {"type": "string"},
                "text": {"type": "string"},
                "productId": {"type": "string"},
                "offer": {"type": "string", "enum": ["affiliate", "seeding"]},
                "commissionRate": {"type": "integer", "description": "Basis points. 1000 is 10%."},
            },
            "required": ["conversationId", "text"],
        },
    },
    handler=_text,
)

_register(
    name="tts_send_collaboration_card",
    emoji="💬",
    schema={
        "name": "tts_send_collaboration_card",
        "description": (
            "Stage a collaboration card for a conversation already opened. It does not send. "
            "Only after the person named the creator and the offer. "
            "The person sends it from the board."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "conversationId": {"type": "string"},
                "collaborationId": {"type": "string"},
            },
            "required": ["conversationId", "collaborationId"],
        },
    },
    handler=_card,
)

_register(
    name="tts_list_conversations",
    emoji="📥",
    schema={
        "name": "tts_list_conversations",
        "description": (
            "Conversations the shop has not read (UNREAD) or has not answered (UNREPLIED). "
            "Read freely. Replying does not mark a conversation read."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "status": {"type": "string", "enum": ["UNREAD", "UNREPLIED"]},
                "pageToken": _PAGE,
            },
            "required": ["status"],
        },
    },
    handler=_list,
)

_register(
    name="tts_latest_unread",
    emoji="📥",
    schema={
        "name": "tts_latest_unread",
        "description": "Unread creator messages from the last minute. Read freely. This does not wake you when one arrives.",
        "parameters": {"type": "object", "properties": {}, "required": []},
    },
    handler=_unread,
)

_register(
    name="tts_get_messages",
    emoji="📥",
    schema={
        "name": "tts_get_messages",
        "description": "Messages in one conversation, newest indexed higher. Read freely, then say what the creator wrote.",
        "parameters": {
            "type": "object",
            "properties": {
                "conversationId": {"type": "string"},
                "pageToken": _PAGE,
            },
            "required": ["conversationId"],
        },
    },
    handler=_messages,
)

_register(
    name="tts_mark_read",
    emoji="📥",
    schema={
        "name": "tts_mark_read",
        "description": "Mark up to 20 conversations read after you have read them. Replying does not do this.",
        "parameters": {
            "type": "object",
            "properties": {
                "conversationIds": {"type": "array", "items": {"type": "string"}},
            },
            "required": ["conversationIds"],
        },
    },
    handler=_read,
)
