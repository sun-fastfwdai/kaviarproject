"""Logistics tools — the creator seeding shipments for a campaign.

Every tool is a thin call to Kay's internal HTTP API (``KAY_WEB_URL``,
``/api/internal/shipments*``), guarded by the same ``KAY_INTERNAL_TOKEN`` the
store tools use. The shipment logic — address validation, tracking, the
delivery-status transitions that advance a creator's stage — lives there, next
to the Prisma schema and the EasyPost client.

A read is free; a write that puts a real carrier, tracking number, address, or
delivery status onto a creator's box is a person's call, so it gets its own
tool name (``create_shipment`` / ``update_shipment``) and the SOUL says to run
it only when asked.

The order tools (``list_orders``, ``get_order``, ``get_store*``,
``set_inventory``, ``set_shipping``) are the store toolset's, reused by the
logistics profile — they are not re-declared here.
"""

from __future__ import annotations


from ascent.tools.registry import ToolContext, tool_error

_TOOLS: list[dict] = []


def _register(**kwargs):
    _TOOLS.append(kwargs)

import json
import logging
import os
from typing import Any, Optional

import aiohttp

from ascent.tools.registry import ToolContext, tool_error

logger = logging.getLogger("ascent.logistics_tools")

_READ_TIMEOUT_S = 60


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


def _compact(value: Any, limit: int = 400) -> Any:
    if isinstance(value, str) and len(value) > limit:
        return value[: limit - 1] + "…"
    return value


async def _json_call(
    method: str,
    path: str,
    payload: Optional[dict[str, Any]] = None,
    *,
    timeout_s: int = _READ_TIMEOUT_S,
) -> tuple[int, Any]:
    url = f"{_kay_base()}{path}"
    timeout = aiohttp.ClientTimeout(total=timeout_s)
    async with aiohttp.ClientSession(timeout=timeout) as session:
        async with session.request(method, url, json=payload, headers=_headers()) as res:
            try:
                body = await res.json(content_type=None)
            except Exception:  # noqa: BLE001 - HTML error page, empty body
                body = {"error": (await res.text())[:200]}
            return res.status, body


# ---------------------------------------------------------------------------
# list_shipments
# ---------------------------------------------------------------------------


async def _list_shipments(args: dict[str, Any], ctx: ToolContext) -> str:
    campaign_id = str(args.get("campaignId") or "").strip()
    if not campaign_id:
        return tool_error("`campaignId` is required — which campaign's boxes.")
    status, body = await _json_call(
        "GET", f"/api/internal/shipments?campaignId={campaign_id}"
    )
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"list_shipments failed ({status}): {_compact(body)}")
    return json.dumps(
        {"campaignId": body.get("campaignId"), "shipments": body.get("shipments")},
        ensure_ascii=False,
        default=str,
    )


# ---------------------------------------------------------------------------
# get_shipment
# ---------------------------------------------------------------------------


async def _get_shipment(args: dict[str, Any], ctx: ToolContext) -> str:
    shipment_id = str(args.get("shipmentId") or "").strip()
    if not shipment_id:
        return tool_error("`shipmentId` is required.")
    status, body = await _json_call("GET", f"/api/internal/shipments/{shipment_id}")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"get_shipment failed ({status}): {_compact(body)}")
    return json.dumps({"shipment": body.get("shipment")}, ensure_ascii=False, default=str)


# ---------------------------------------------------------------------------
# create_shipment
# ---------------------------------------------------------------------------


async def _create_shipment(args: dict[str, Any], ctx: ToolContext) -> str:
    campaign_id = str(args.get("campaignId") or "").strip()
    if not campaign_id:
        return tool_error("`campaignId` is required.")
    ci_id = str(args.get("campaignInfluencerId") or "").strip()
    if not ci_id:
        return tool_error("`campaignInfluencerId` is required — whose box.")
    payload: dict[str, Any] = {
        "campaignId": campaign_id,
        "campaignInfluencerId": ci_id,
    }
    carrier = str(args.get("carrier") or "").strip()
    if carrier:
        payload["carrier"] = carrier
    tracking = str(args.get("trackingNumber") or "").strip()
    if tracking:
        payload["trackingNumber"] = tracking
    product = str(args.get("product") or "").strip()
    if product:
        payload["product"] = product
    address = args.get("address")
    if isinstance(address, dict):
        payload["address"] = address
    status, body = await _json_call("POST", "/api/internal/shipments", payload)
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"create_shipment failed ({status}): {_compact(body)}")
    return json.dumps({"ok": True, "shipment": body.get("shipment")}, ensure_ascii=False, default=str)


# ---------------------------------------------------------------------------
# update_shipment
# ---------------------------------------------------------------------------


async def _update_shipment(args: dict[str, Any], ctx: ToolContext) -> str:
    shipment_id = str(args.get("shipmentId") or "").strip()
    if not shipment_id:
        return tool_error("`shipmentId` is required.")
    patch: dict[str, Any] = {}
    carrier = str(args.get("carrier") or "").strip()
    if carrier:
        patch["carrier"] = carrier
    tracking = str(args.get("trackingNumber") or "").strip()
    if tracking:
        patch["trackingNumber"] = tracking
    product = str(args.get("product") or "").strip()
    if product:
        patch["product"] = product
    address = args.get("address")
    if isinstance(address, dict):
        patch["address"] = address
    delivery = str(args.get("deliveryStatus") or "").strip()
    if delivery:
        if delivery not in {"pending", "in_transit", "delivered", "failed"}:
            return tool_error(
                "`deliveryStatus` must be pending, in_transit, delivered, or failed."
            )
        patch["deliveryStatus"] = delivery
    if not patch:
        return tool_error(
            "Nothing to change — pass carrier, trackingNumber, product, address, or deliveryStatus."
        )
    status, body = await _json_call(
        "PATCH", f"/api/internal/shipments/{shipment_id}", patch
    )
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"update_shipment failed ({status}): {_compact(body)}")
    return json.dumps({"ok": True, "shipment": body.get("shipment")}, ensure_ascii=False, default=str)


# ---------------------------------------------------------------------------
# validate_shipment_address
# ---------------------------------------------------------------------------


async def _validate_shipment_address(args: dict[str, Any], ctx: ToolContext) -> str:
    shipment_id = str(args.get("shipmentId") or "").strip()
    if not shipment_id:
        return tool_error("`shipmentId` is required.")
    payload: dict[str, Any] = {}
    address = args.get("address")
    if isinstance(address, dict):
        payload = address
    status, body = await _json_call(
        "POST", f"/api/internal/shipments/{shipment_id}/validate-address", payload
    )
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"validate_shipment_address failed ({status}): {_compact(body)}")
    return json.dumps(
        {
            "valid": body.get("valid"),
            "errors": body.get("errors"),
            "normalised": body.get("normalised"),
        },
        ensure_ascii=False,
        default=str,
    )


# ---------------------------------------------------------------------------
# registration
# ---------------------------------------------------------------------------


_ADDRESS_SCHEMA = {
    "type": "object",
    "description": "A US shipping address.",
    "properties": {
        "name": {"type": "string"},
        "line1": {"type": "string"},
        "line2": {"type": "string"},
        "city": {"type": "string"},
        "state": {"type": "string"},
        "country": {"type": "string"},
        "postalCode": {"type": "string"},
    },
}

_register(
    name="list_shipments",
    toolset="logistics",
    emoji="📦",
    schema={
        "name": "list_shipments",
        "description": (
            "The creator seeding shipments for one campaign: carrier, tracking, "
            "address status, delivery status."
        ),
        "parameters": {
            "type": "object",
            "properties": {"campaignId": {"type": "string"}},
            "required": ["campaignId"],
        },
    },
    handler=_list_shipments,
)

_register(
    name="get_shipment",
    toolset="logistics",
    emoji="📦",
    schema={
        "name": "get_shipment",
        "description": "One creator seeding shipment by id.",
        "parameters": {
            "type": "object",
            "properties": {"shipmentId": {"type": "string"}},
            "required": ["shipmentId"],
        },
    },
    handler=_get_shipment,
)

_register(
    name="create_shipment",
    toolset="logistics",
    emoji="📦",
    schema={
        "name": "create_shipment",
        "description": (
            "Create or update a creator's seeding shipment — carrier, tracking "
            "number, address. A person's call: run it when asked, with their "
            "numbers."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "campaignId": {"type": "string"},
                "campaignInfluencerId": {
                    "type": "string",
                    "description": "The creator (campaign influencer) whose box this is.",
                },
                "carrier": {"type": "string"},
                "trackingNumber": {"type": "string"},
                "product": {
                    "type": "string",
                    "description": (
                        "The product actually in this box, if known. Omit when "
                        "you do not know which product shipped."
                    ),
                },
                "address": _ADDRESS_SCHEMA,
            },
            "required": ["campaignId", "campaignInfluencerId"],
        },
    },
    handler=_create_shipment,
)

_register(
    name="update_shipment",
    toolset="logistics",
    emoji="📦",
    schema={
        "name": "update_shipment",
        "description": (
            "Update a seeding shipment — carrier, tracking, address, or delivery "
            "status (pending / in_transit / delivered / failed). Marking it "
            "delivered advances the creator's stage. A person's call."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "shipmentId": {"type": "string"},
                "carrier": {"type": "string"},
                "trackingNumber": {"type": "string"},
                "product": {
                    "type": "string",
                    "description": (
                        "The product actually in this box, if known. Omit when "
                        "you do not know which product shipped."
                    ),
                },
                "address": _ADDRESS_SCHEMA,
                "deliveryStatus": {
                    "type": "string",
                    "enum": ["pending", "in_transit", "delivered", "failed"],
                },
            },
            "required": ["shipmentId"],
        },
    },
    handler=_update_shipment,
)

_register(
    name="validate_shipment_address",
    toolset="logistics",
    emoji="📍",
    schema={
        "name": "validate_shipment_address",
        "description": (
            "Check a seeding shipment's address before it ships. Uses the address "
            "already on the shipment when none is passed."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "shipmentId": {"type": "string"},
                "address": _ADDRESS_SCHEMA,
            },
            "required": ["shipmentId"],
        },
    },
    handler=_validate_shipment_address,
)

# ---------------------------------------------------------------------------
# track_shipment
# ---------------------------------------------------------------------------


async def _track_shipment(args: dict[str, Any], ctx: ToolContext) -> str:
    tracking = str(args.get("trackingNumber") or "").strip()
    if not tracking:
        return tool_error("`trackingNumber` is required.")
    carrier = str(args.get("carrier") or "").strip()
    if not carrier:
        return tool_error("`carrier` is required — USPS, UPS, FedEx, or DHL.")
    payload: dict[str, Any] = {"trackingNumber": tracking, "carrier": carrier}
    shipment_id = str(args.get("shipmentId") or "").strip()
    if shipment_id:
        payload["shipmentId"] = shipment_id
    status, body = await _json_call("POST", "/api/internal/shipments/track", payload)
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"track_shipment failed ({status}): {_compact(body)}")
    return json.dumps(
        {"ok": True, "tracking": body.get("tracking"), "updated": body.get("updated") or []},
        ensure_ascii=False,
        default=str,
    )


_register(
    name="track_shipment",
    toolset="logistics",
    emoji="📦",
    schema={
        "name": "track_shipment",
        "description": (
            "Look up one parcel and write that onto its shipment. In transit "
            "moves the board to Shipped; delivered moves it to Delivered. Pass "
            "the tracking number and the carrier (USPS, UPS, FedEx, DHL). The "
            "number updates every shipment that already has it. Pass shipmentId "
            "to attach the number to one box that does not have it yet. A label "
            "that has not moved, or an unknown status, is reported and not written. "
            "A delivered box is not moved back to Shipped."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "trackingNumber": {"type": "string"},
                "carrier": {
                    "type": "string",
                    "description": "USPS, UPS, FedEx, or DHL.",
                },
                "shipmentId": {
                    "type": "string",
                    "description": "One box to attach this number to. Omit to update rows that already have the number.",
                },
            },
            "required": ["trackingNumber", "carrier"],
        },
    },
    handler=_track_shipment,
)


async def _track_shipments(args: dict[str, Any], ctx: ToolContext) -> str:
    campaign_id = str(args.get("campaignId") or getattr(ctx, "campaign_id", "") or "").strip()
    if not campaign_id:
        return tool_error("`campaignId` is required — which campaign's boxes.")
    status, body = await _json_call(
        "POST",
        "/api/internal/shipments/track-campaign",
        {"campaignId": campaign_id},
        timeout_s=300,
    )
    if status >= 400 or not isinstance(body, dict):
        return json.dumps(
            {
                "error": f"track_shipments failed ({status}): {_compact(body)}",
                "next_step": (
                    "This was a carrier lookup, not the list of who is Shipped. "
                    "Call campaign_board_get with status shipped and name the handles."
                ),
            },
            ensure_ascii=False,
        )
    delivered = body.get("delivered") or []
    return json.dumps(
        {
            "ok": True,
            "checked": body.get("checked"),
            "delivered": delivered,
            "unchanged": body.get("unchanged") or [],
            "errors": body.get("errors") or [],
            "next_step": (
                f"Checked {body.get('checked', 0)} tracking numbers. "
                f"{len(delivered)} moved to Delivered. Say those handles. "
                "The rest are still in transit or could not be read."
            ),
        },
        ensure_ascii=False,
        default=str,
    )


_register(
    name="track_shipments",
    toolset="logistics",
    emoji="📦",
    schema={
        "name": "track_shipments",
        "description": (
            "Ask the carrier whether undelivered parcels have arrived. Each "
            "tracking number already stored on a row is looked up, and delivered "
            "ones move to Delivered. This is not the list of who is in Shipped — "
            "that column is campaign_board_get with status shipped. One call "
            "covers the campaign."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "campaignId": {
                    "type": "string",
                    "description": "Campaign id. Omit to use the campaign bound to this chat.",
                },
            },
            "required": [],
        },
    },
    handler=_track_shipments,
)
