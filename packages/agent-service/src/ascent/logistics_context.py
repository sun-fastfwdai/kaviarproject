"""Brand logistics snapshot loaded at turn start (the ``logistics`` env block).

One cheap read per turn: the brand's stores (their slugs and status) and its
open campaigns. This is a *hint* for the model — the order and shipment tools
remain the source of truth mid-turn — so any failure here degrades to ``None``
rather than blocking the turn.
"""

from __future__ import annotations

import logging
from typing import Any, Optional

logger = logging.getLogger("ascent.logistics_context")

_STORES_QUERY = """
SELECT slug, name, status
FROM stores
WHERE brand_id = $1::uuid
ORDER BY created_at DESC
LIMIT 20
"""

_CAMPAIGNS_QUERY = """
SELECT id::text AS id, name, stage
FROM campaigns
WHERE brand_id = $1::uuid
  AND stage <> 'complete'
ORDER BY created_at DESC
LIMIT 20
"""


async def load_brand_logistics(pool: Any, brand_id: str | None) -> Optional[dict[str, Any]]:
    """Return ``{"stores": [...], "campaigns": [...]}`` or ``None``."""
    if pool is None or not brand_id:
        return None
    try:
        async with pool.acquire() as conn:
            stores = await conn.fetch(_STORES_QUERY, brand_id)
            campaigns = await conn.fetch(_CAMPAIGNS_QUERY, brand_id)
    except Exception:  # noqa: BLE001 - bad uuid, connection loss, missing table
        logger.warning("logistics context load failed for %s", brand_id, exc_info=True)
        return None
    return {
        "stores": [
            {"slug": r["slug"], "name": r["name"], "status": r["status"]} for r in stores
        ],
        "campaigns": [
            {"id": r["id"], "name": r["name"], "stage": r["stage"]} for r in campaigns
        ],
    }
