"""PATCH /v1/creator-campaign/brief — the campaign screen editing the brief itself.

    PATCH /v1/creator-campaign/brief
          { campaignId, fields?, criteria?, unset? }
       -> the same payload campaign_brief_update returns

No chat loop and no model. The person edited a field on the form; there is
nothing to decide, only something to save.

It goes through the plugin's own ``campaign_brief_update`` on purpose. The
brief's source is ``intake.fields`` and every typed column on
``campaign_briefs`` is derived from it by ``project_columns`` on each save, so
a second writer in the web app would have to reproduce that projection. The
day someone adds a field to one of them, the other keeps writing a stale
column — and the column it got wrong is one a creator reads off the signup
form. One writer, one projection.

``x-user-id`` is required the way ``/tick`` requires it. Which campaigns the
caller may touch is settled before the request arrives: the web proxy
(``/api/creator-campaign/*``) verifies the JWT and runs ``assertCampaignVisible``
on the body's ``campaignId``.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

from aiohttp import web

__all__ = ["register_brief_routes"]


def register_brief_routes(app: web.Application) -> None:
    app.router.add_patch("/v1/creator-campaign/brief", _patch_brief)
    app.on_cleanup.append(_close_pool)


async def _patch_brief(request: web.Request) -> web.Response:
    user_id = (request.headers.get("x-user-id") or "").strip()
    if not user_id:
        return _json({"error": "missing x-user-id"}, status=401)

    try:
        body = await request.json()
    except Exception:  # noqa: BLE001 - malformed body is a response, not a crash
        return _json({"error": "invalid JSON body"}, status=400)
    if not isinstance(body, dict):
        return _json({"error": "invalid JSON body"}, status=400)

    campaign_id = str(body.get("campaignId") or body.get("campaign_id") or "").strip()
    if not campaign_id:
        return _json({"error": "campaignId is required"}, status=400)

    args = {
        "fields": body.get("fields") or {},
        "criteria": body.get("criteria") or {},
        "unset": body.get("unset") or [],
    }
    if not args["fields"] and not args["criteria"] and not args["unset"]:
        return _json({"error": "Nothing to update: provide fields, criteria and/or unset."}, status=400)

    try:
        pool = await _brief_pool()
    except Exception as exc:  # noqa: BLE001 - no database is a 503, not a 500
        return _json({"error": "database_unavailable", "reason": str(exc)}, status=503)

    handle_brief_update = _load_handler()
    raw = await handle_brief_update(
        args, ctx=_Ctx(campaign_id, pool), campaign_id=campaign_id, repair_disclosure=True
    )
    payload = json.loads(raw)
    # The handler reports trouble in the body rather than by raising, and the
    # kinds are not interchangeable. `reasons` means nothing at all was saved —
    # the form has to keep the person's text and show why. `refused` and
    # `invalid_criteria` come back alongside a save that did happen, so they
    # stay a 200 the form reads for which keys it did not get.
    if payload.get("error") == "no_brief":
        return _json(payload, status=404)
    if payload.get("error") or payload.get("reasons"):
        return _json(payload, status=422)
    return _json(payload)


class _Ctx:
    """The two attributes ``_select_store`` reads to choose Postgres over files."""

    def __init__(self, campaign_id: str, pool: Any) -> None:
        self.campaign_id = campaign_id
        self.store = _PoolStore(pool)


class _PoolStore:
    def __init__(self, pool: Any) -> None:
        self.pool = pool


_pool: Any = None


async def _brief_pool() -> Any:
    """A small pool of our own.

    The HTTP server holds no database handle — a chat turn gets one from the
    session store it runs inside, and this route runs outside any turn. Kept to
    two connections because a brief edit is a keystroke's worth of work and the
    pooler's budget is shared with every warm process.
    """
    global _pool
    if _pool is None:
        import asyncpg

        from ascent.config import Config, asyncpg_connect_kwargs

        url = Config.from_env().database_url
        _pool = await asyncpg.create_pool(
            url, min_size=1, max_size=2, **asyncpg_connect_kwargs(url)
        )
    return _pool


async def _close_pool(_app: web.Application) -> None:
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None


def _load_handler() -> Any:
    return _load_plugin().handle_brief_update


def _load_plugin() -> Any:
    """The creator-campaign plugin, however this process loaded plugins.

    Production has it on ``sys.modules`` under the loader's synthetic name. A
    process that imported this module without loading plugins reads it off
    disk, the way the plugin's own modules load each other.
    """
    import importlib.util

    name = "hermes_plugins.creator_campaign"
    module = sys.modules.get(name)
    if module is not None:
        return module
    init = Path(__file__).resolve().parents[3] / "plugins" / "creator-campaign" / "__init__.py"
    spec = importlib.util.spec_from_file_location(
        name, init, submodule_search_locations=[str(init.parent)]
    )
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot load the creator-campaign plugin from {init}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def _json(data: Any, status: int = 200) -> web.Response:
    return web.json_response(
        data, status=status, dumps=lambda obj: json.dumps(obj, ensure_ascii=False)
    )
