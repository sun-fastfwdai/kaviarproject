"""POST /v1/creator-campaign/score — rank creators for one product.

The model is loaded on the first call and kept. A missing file is a 503 so
the web app can still send the reply draft without a score.
"""

from __future__ import annotations

import logging

from aiohttp import web

logger = logging.getLogger("ascent.http.score")

__all__ = ["register_score_routes"]


def register_score_routes(app: web.Application) -> None:
    app.router.add_post("/v1/creator-campaign/score", _score)


async def _score(request: web.Request) -> web.Response:
    try:
        body = await request.json()
    except Exception:
        return web.json_response({"error": "JSON body required"}, status=400)
    if not isinstance(body, dict):
        return web.json_response({"error": "JSON object required"}, status=400)
    product = body.get("product")
    creators = body.get("creators")
    if not isinstance(product, dict) or not isinstance(creators, list) or not creators:
        return web.json_response({"error": "product and creators are required"}, status=400)
    try:
        from ascent.scoring.score import score_many

        scored = score_many(creators, product)
    except FileNotFoundError as error:
        logger.warning("creator score model missing: %s", error)
        return web.json_response({"error": str(error)}, status=503)
    except Exception:
        logger.exception("creator score failed")
        return web.json_response({"error": "scoring failed"}, status=500)
    return web.json_response({"scores": scored})
