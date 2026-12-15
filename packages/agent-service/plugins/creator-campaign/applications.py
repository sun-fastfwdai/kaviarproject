"""Shape a signup-form submission for Kaya.

The row is what `submitCampaignForm` wrote. Payment details stay encrypted
in the database and are not copied into the tool result.
"""

from __future__ import annotations

import json
from datetime import datetime
from typing import Any


def _json(value: Any) -> Any:
    if value is None or isinstance(value, (dict, list)):
        return value
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except json.JSONDecodeError:
            return None
        return parsed if isinstance(parsed, (dict, list)) else None
    return None


def _when(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.isoformat()
    return str(value)


def _address(value: Any) -> dict[str, str] | None:
    raw = _json(value)
    if not isinstance(raw, dict):
        return None
    out: dict[str, str] = {}
    for key in ("name", "line1", "line2", "city", "state", "country", "postalCode"):
        item = raw.get(key)
        if isinstance(item, str) and item.strip():
            out[key] = item.strip()
    return out or None


def _channels(value: Any) -> list[dict[str, str]]:
    raw = _json(value)
    if not isinstance(raw, list):
        return []
    channels: list[dict[str, str]] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        handle = item.get("handle")
        if not isinstance(handle, str) or not handle.strip():
            continue
        platform = item.get("platform")
        channels.append(
            {
                "platform": platform.strip().lower() if isinstance(platform, str) and platform.strip() else "tiktok",
                "handle": handle.strip().lstrip("@"),
            }
        )
    return channels


def _via(value: Any) -> str:
    """Which link it came in on.

    Everyone a campaign writes to now gets its one signup link with their
    handle and email on it, so this table holds both creators we invited
    confirming and strangers applying. Only the second kind is a pile to pick
    from, and the row has to say which it is or they read as the same thing.
    """
    return "invite" if value == "invite" else "open"


def application_from_row(row: Any) -> dict[str, Any]:
    """One submission Kaya can read. Never includes payment ciphertext."""
    return {
        "id": str(row["id"]),
        "campaignInfluencerId": str(row["campaign_influencer_id"]) if row["campaign_influencer_id"] else None,
        "fullName": row["full_name"],
        "email": row["email"],
        "phone": row["phone"],
        "handle": row["handle"],
        "platform": row["platform"],
        "channels": _channels(row["channels"]),
        "address": _address(row["address"]),
        "futureCampaigns": bool(row["future_campaigns"]),
        "hasPayment": bool(row["has_payment"]),
        "via": _via(row["via"]),
        "submittedAt": _when(row["submitted_at"]),
    }
