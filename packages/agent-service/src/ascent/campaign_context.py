"""Campaign snapshot loaded at turn start (the system-prompt ``macro``).

One cheap read per turn: the campaign row plus its brief-intake JSON (written
by the creator-campaign plugin). This is a *hint* for the model — the brief
tools remain the source of truth mid-turn — so any failure here degrades to
``None`` rather than blocking the turn.
"""

from __future__ import annotations

import json
import logging
from typing import Any, Optional

logger = logging.getLogger("ascent.campaign_context")

_QUERY = """
SELECT c.id::text AS id, c.name, c.stage, c.playbook, c.created_at,
       b.intake
FROM campaigns c
LEFT JOIN campaign_briefs b ON b.campaign_id = c.id
WHERE c.id = $1::uuid
"""


def _parse_intake(raw: Any) -> Optional[dict]:
    if raw is None:
        return None
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except json.JSONDecodeError:
            return None
    return raw if isinstance(raw, dict) else None


async def load_campaign_macro(pool: Any, campaign_id: str | None) -> Optional[dict[str, Any]]:
    """Return ``{"campaign": {...}, "brief": {...} | None}`` or ``None``."""
    if pool is None or not campaign_id:
        return None
    try:
        async with pool.acquire() as conn:
            row = await conn.fetchrow(_QUERY, campaign_id)
    except Exception:  # noqa: BLE001 - bad uuid, connection loss, missing table
        logger.warning("campaign macro load failed for %s", campaign_id, exc_info=True)
        return None
    if row is None:
        return None
    return {
        "campaign": {
            "id": row["id"],
            "name": row["name"],
            "stage": row["stage"],
            "playbook": row["playbook"],
            "createdAt": row["created_at"],
        },
        "brief": _parse_intake(row["intake"]),
    }
