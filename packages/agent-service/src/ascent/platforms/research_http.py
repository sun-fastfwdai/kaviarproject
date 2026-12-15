"""Run a brief, and read one the research agent already saved.

The setup funnel cannot wait on the research chat. That loop writes the brief
section by section and often hits the web proxy's 300s cap before
``research_commit``, so the follow-up read 404s. The one-shot run is the same
pipeline the plugin's ``market_research_run`` tool calls, and it saves before
it returns:

    POST /v1/creator-campaign/market-research
         { url, notes?, mode? }
      -> { brief, briefId, mode, saved, problems }

The ``/research`` screen still refetches after ``research.brief``:

    GET /v1/creator-campaign/market-research/{brief_id}

    -> { brief, briefId, mode: "saved", saved: true, problems: [] }

The file store is not per-user, so neither route checks ``x-user-id``. A missing
file is 404. A file that fails the schema gate is 502 — the web already maps
404 to "저장된 브리프가 없습니다", and a corrupt file should not wear that label.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

from aiohttp import web

__all__ = ["register_research_routes"]


def register_research_routes(app: web.Application) -> None:
    app.router.add_post("/v1/creator-campaign/market-research", _post_brief)
    app.router.add_get(
        "/v1/creator-campaign/market-research/{brief_id}", _get_brief
    )


async def _post_brief(request: web.Request) -> web.Response:
    """One URL in, one saved brief out. 30-90s. No chat loop."""
    try:
        body = await request.json()
    except Exception:
        body = None
    if not isinstance(body, dict):
        return _json({"error": "url is required"}, status=400)

    url = str(body.get("url") or "").strip()
    if not url:
        return _json({"error": "url is required"}, status=400)

    MarketResearchInput, ResearchError, run_market_research = _load_research()
    requested = str(body.get("mode") or "").strip().lower()
    mode = requested if requested in ("live", "mock") else None
    llm = None
    if mode != "mock":
        try:
            llm = _make_llm()
        except Exception as exc:  # noqa: BLE001 - missing model is a response, not a crash
            return _json(
                {"error": "llm_not_configured", "reason": str(exc)},
                status=503,
            )

    try:
        result = await run_market_research(
            MarketResearchInput(url=url, notes=str(body.get("notes") or "")),
            llm,
            store=_default_store(),
            mode=mode,
        )
    except ResearchError as exc:
        return _json(
            {"error": exc.code.lower(), "reason": str(exc), "problems": exc.problems},
            status=502,
        )

    return _json(
        {
            "brief": result.brief.model_dump(mode="json"),
            "briefId": result.brief_id,
            "mode": result.mode,
            "saved": result.saved,
            "problems": result.problems,
        }
    )


async def _get_brief(request: web.Request) -> web.Response:
    brief_id = (request.match_info.get("brief_id") or "").strip()
    if not brief_id:
        return _json({"error": "brief id가 필요합니다"}, status=400)

    store = _default_store()
    try:
        path = store.path_for(brief_id)
    except ValueError:
        return _json({"error": "brief id가 필요합니다"}, status=400)

    if not path.exists():
        return _json({"error": f"저장된 브리프가 없습니다: {path.stem}"}, status=404)

    brief = await store.load(path.stem)
    if brief is None:
        return _json(
            {"error": f"저장된 브리프를 읽지 못했습니다: {path.stem}"},
            status=502,
        )

    return _json(
        {
            "brief": brief.model_dump(mode="json"),
            "briefId": path.stem,
            "mode": "saved",
            "saved": True,
            "problems": [],
        }
    )


def _load_research() -> Any:
    """``run_market_research`` from the plugin, however this process loaded it."""
    try:
        from hermes_plugins.market_research.research.run import (  # type: ignore
            MarketResearchInput,
            ResearchError,
            run_market_research,
        )
    except ImportError:
        root = Path(__file__).resolve().parents[3] / "plugins" / "market-research"
        if str(root) not in sys.path:
            sys.path.insert(0, str(root))
        from research.run import (  # type: ignore
            MarketResearchInput,
            ResearchError,
            run_market_research,
        )
    return MarketResearchInput, ResearchError, run_market_research


def _make_llm() -> Any:
    from ascent.agent.llm import make_llm
    from ascent.config import Config

    return make_llm(Config.from_env())


def _default_store() -> Any:
    """The same directory ``research_commit`` writes.

    Production has the plugin on ``sys.modules``. A process that imported this
    module without loading plugins falls back to the plugin tree on disk.
    """
    try:
        from hermes_plugins.market_research.research.store import default_store
    except ImportError:
        root = Path(__file__).resolve().parents[3] / "plugins" / "market-research"
        if str(root) not in sys.path:
            sys.path.insert(0, str(root))
        from research.store import default_store  # type: ignore

    return default_store()


def _json(data: Any, status: int = 200) -> web.Response:
    return web.json_response(
        data,
        status=status,
        dumps=lambda obj: json.dumps(obj, ensure_ascii=False),
    )
