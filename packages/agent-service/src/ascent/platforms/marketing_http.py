"""Read a kit the marketing agent already saved, and the files it produced.

The board refetches after every ``marketing.kit`` event instead of trusting
the transcript — the same bargain the research brief makes. The web proxy is
``GET /api/marketing/kit/{briefId}`` and ``GET /api/marketing/asset/{name}``.
Without these routes aiohttp answers 404 for every kit, including one that
was just written, and the board stays empty after a site link.

    GET /v1/marketing/kit/{brief_id}
      -> { kit, kitId }

    GET /v1/marketing/asset/{name}
      -> file bytes

The file store is not per-user, so neither route checks ``x-user-id``. A
missing kit is 404. A file that fails the schema gate is 502 — the web maps
404 to "no kit yet", and a corrupt file should not wear that label.
"""

from __future__ import annotations

import json
import mimetypes
import re
import sys
from pathlib import Path
from typing import Any

from aiohttp import web

__all__ = ["register_marketing_routes"]

# Produced names are ``{kit}_{mission}_{hex}.{ext}`` — alnum, dash, underscore, one dot.
_ASSET_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,180}\.[A-Za-z0-9]{1,8}$")


def register_marketing_routes(app: web.Application) -> None:
    app.router.add_get("/v1/marketing/kit/{brief_id}", _get_kit)
    app.router.add_get("/v1/marketing/asset/{name}", _get_asset)


async def _get_kit(request: web.Request) -> web.Response:
    brief_id = (request.match_info.get("brief_id") or "").strip()
    if not brief_id:
        return _json({"error": "brief id가 필요합니다"}, status=400)

    store = _default_kit_store()
    try:
        path = store.path_for(brief_id)
    except ValueError:
        return _json({"error": "brief id가 필요합니다"}, status=400)

    if not path.exists():
        return _json({"error": f"저장된 킷이 없습니다: {path.stem}"}, status=404)

    kit = await store.load(path.stem)
    if kit is None:
        return _json(
            {"error": f"저장된 킷을 읽지 못했습니다: {path.stem}"},
            status=502,
        )

    return _json(
        {
            "kit": kit.model_dump(mode="json"),
            "kitId": path.stem,
        }
    )


async def _get_asset(request: web.Request) -> web.Response:
    name = (request.match_info.get("name") or "").strip()
    try:
        path = _asset_path(name)
    except ValueError:
        return _json({"error": "에셋 이름이 올바르지 않습니다"}, status=400)

    if not path.is_file():
        return _json({"error": f"저장된 에셋이 없습니다: {path.name}"}, status=404)

    mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    return web.Response(
        body=path.read_bytes(),
        content_type=mime,
        headers={"cache-control": "private, max-age=3600"},
    )


def _asset_path(name: str) -> Path:
    if not _ASSET_NAME.match(name) or ".." in name:
        raise ValueError("asset name is required")
    root = _default_assets_dir().resolve()
    path = (root / name).resolve()
    if path.parent != root:
        raise ValueError("asset name escapes the assets dir")
    return path


def _default_kit_store() -> Any:
    """The same directory ``marketing_kit_open`` writes."""
    try:
        from hermes_plugins.marketing.kit.store import default_kit_store
    except ImportError:
        root = Path(__file__).resolve().parents[3] / "plugins" / "marketing"
        if str(root) not in sys.path:
            sys.path.insert(0, str(root))
        from kit.store import default_kit_store  # type: ignore

    return default_kit_store()


def _default_assets_dir() -> Path:
    try:
        from hermes_plugins.marketing.kit.produce import default_assets_dir
    except ImportError:
        root = Path(__file__).resolve().parents[3] / "plugins" / "marketing"
        if str(root) not in sys.path:
            sys.path.insert(0, str(root))
        from kit.produce import default_assets_dir  # type: ignore

    return default_assets_dir()


def _json(data: Any, status: int = 200) -> web.Response:
    return web.json_response(
        data,
        status=status,
        dumps=lambda obj: json.dumps(obj, ensure_ascii=False),
    )
