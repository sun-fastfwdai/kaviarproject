"""Channel shop tools. Tokens stay on Kay; these call /api/internal/commerce."""

from __future__ import annotations

import json
import logging
import os
from typing import Any, Optional

import aiohttp

from ascent.tools.registry import ToolContext, tool_error

logger = logging.getLogger("ascent.commerce_tools")

_TOOLS: list[dict] = []
_PROVIDERS = ["shopify", "amazon", "tiktok_shop"]

_REFUSAL = {
    "not_connected": (
        "That shop is not connected. Connecting is the consent screen in "
        "Settings → Integrations. Say so and stop."
    ),
    "not_live": (
        "That shop is saved without an API grant. The person has to reconnect "
        "it in Settings → Integrations before anything can be read or changed."
    ),
    "token_unusable": (
        "The stored shop token cannot be used. Tell the person to reconnect "
        "that shop in Settings → Integrations."
    ),
}


def _register(**kwargs):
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


def _brand_id(ctx: ToolContext) -> str:
    return (getattr(ctx, "thread_id", None) or "").strip()


def _provider(args: dict[str, Any]) -> str:
    provider = str(args.get("provider") or "").strip()
    if provider not in _PROVIDERS:
        raise ValueError("provider must be shopify, amazon, or tiktok_shop")
    return provider


def _refused(body: dict[str, Any]) -> str:
    reason = str(body.get("reason") or "unavailable")
    return json.dumps(
        {
            "available": False,
            "reason": reason,
            "next_step": _REFUSAL.get(reason, "The shop could not be read. Say what failed."),
        },
        ensure_ascii=False,
    )


async def _connections(args: dict[str, Any], ctx: ToolContext) -> str:
    brand_id = _brand_id(ctx)
    if not brand_id:
        return tool_error("No brand is bound to this chat.")
    status, body = await _json_call("GET", f"/api/internal/commerce?brandId={brand_id}&resource=connection")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"get_channel_connections failed ({status})")
    return json.dumps(body, ensure_ascii=False, default=str)


async def _read(kind: str, args: dict[str, Any], ctx: ToolContext) -> str:
    brand_id = _brand_id(ctx)
    if not brand_id:
        return tool_error("No brand is bound to this chat.")
    try:
        provider = _provider(args)
    except ValueError as exc:
        return tool_error(str(exc))
    status, body = await _json_call(
        "GET",
        f"/api/internal/commerce?brandId={brand_id}&resource={kind}&provider={provider}",
    )
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"list_channel_{kind} failed ({status})")
    if not body.get("ok"):
        return _refused(body)
    return json.dumps(body, ensure_ascii=False, default=str)


async def _products(args: dict[str, Any], ctx: ToolContext) -> str:
    return await _read("products", args, ctx)


async def _orders(args: dict[str, Any], ctx: ToolContext) -> str:
    return await _read("orders", args, ctx)


async def _inventory(args: dict[str, Any], ctx: ToolContext) -> str:
    brand_id = _brand_id(ctx)
    if not brand_id:
        return tool_error("No brand is bound to this chat.")
    try:
        provider = _provider(args)
    except ValueError as exc:
        return tool_error(str(exc))
    sku = str(args.get("sku") or "").strip()
    quantity = args.get("quantity")
    if not sku or not isinstance(quantity, int) or quantity < 0:
        return tool_error("sku and a whole-number quantity are required")
    status, body = await _json_call(
        "POST",
        "/api/internal/commerce",
        {"brandId": brand_id, "provider": provider, "sku": sku, "quantity": quantity},
    )
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"set_channel_inventory failed ({status}): {body}")
    if not body.get("ok"):
        return _refused(body)
    return json.dumps(body, ensure_ascii=False)


_PROVIDER_PROP = {
    "type": "string",
    "enum": _PROVIDERS,
    "description": "Which connected shop: shopify, amazon, or tiktok_shop.",
}

_register(
    name="get_channel_connections",
    toolset="commerce",
    emoji="🏪",
    schema={
        "name": "get_channel_connections",
        "description": (
            "Whether this brand's Shopify, Amazon, and TikTok Shop grants are "
            "live. mode live is an API grant. mode local is only a saved id and "
            "cannot be called. Read this before telling the person a shop is connected."
        ),
        "parameters": {"type": "object", "properties": {}, "required": []},
    },
    handler=_connections,
)

_register(
    name="list_channel_products",
    toolset="commerce",
    emoji="📦",
    schema={
        "name": "list_channel_products",
        "description": "Products on one connected shop, from that platform's API.",
        "parameters": {
            "type": "object",
            "properties": {"provider": _PROVIDER_PROP},
            "required": ["provider"],
        },
    },
    handler=_products,
)

_register(
    name="list_channel_orders",
    toolset="commerce",
    emoji="🧾",
    schema={
        "name": "list_channel_orders",
        "description": "Recent orders on one connected shop, from that platform's API.",
        "parameters": {
            "type": "object",
            "properties": {"provider": _PROVIDER_PROP},
            "required": ["provider"],
        },
    },
    handler=_orders,
)

_register(
    name="set_channel_inventory",
    toolset="commerce",
    emoji="✏️",
    schema={
        "name": "set_channel_inventory",
        "description": (
            "Set available quantity for one sku on a connected shop. Only after "
            "the person asked, using the sku and quantity they gave."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "provider": _PROVIDER_PROP,
                "sku": {"type": "string"},
                "quantity": {"type": "integer", "minimum": 0},
            },
            "required": ["provider", "sku", "quantity"],
        },
    },
    handler=_inventory,
)
