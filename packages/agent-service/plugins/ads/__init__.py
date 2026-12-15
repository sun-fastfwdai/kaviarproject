"""ads plugin — what the ads chat knows, and the reads it can make.

Two halves. ``context.py`` composes the shared loaders into the facts the
prompt starts with (the brand, whether Meta is connected, which ad account is
selected); ``tools.py`` wraps Kay's internal HTTP for the reads and the one
write that is not spending — pointing the brand at an ad account.

The environment hook is ``ads_env_block``, not ``env_block``: the core's
duck-typed ``_plugin_env_block`` takes the first plugin that exposes
``env_block`` and hands it a campaign id, which is neither this block's
argument nor its meaning. ``env: ads_brand`` asks for this plugin by key
instead.
"""

from __future__ import annotations

import importlib.util
import json
import logging
import sys
from pathlib import Path
from typing import Any, Dict, Optional

logger = logging.getLogger("ascent.ads")

_HERE = Path(__file__).resolve().parent


def _load_sibling(name: str):
    """Import a sibling module by path.

    The plugin loader imports this package under a synthetic name
    (``hermes_plugins.ads``); pytest and ad-hoc scripts import it under others.
    Loading by file path works in every case.
    """
    qualname = f"{__name__}.{name}"
    if qualname in sys.modules:
        return sys.modules[qualname]
    spec = importlib.util.spec_from_file_location(qualname, _HERE / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[qualname] = module
    spec.loader.exec_module(module)
    return module


context_mod = _load_sibling("context")
tools_mod = _load_sibling("tools")

TOOLSET = "ads"


def _dump(payload: Dict[str, Any]) -> str:
    return json.dumps(payload, ensure_ascii=False)


# ---------------------------------------------------------------------------
# ads_context_get
# ---------------------------------------------------------------------------

CONTEXT_GET_SCHEMA = {
    "name": "ads_context_get",
    "description": (
        "What the system already knows about this brand's paid ads: the brand "
        "itself, whether Meta is connected, and which ad account is selected. "
        "The same facts are in your Environment block; call this when they may "
        "have just changed — the person says they connected Meta or picked an "
        "account. Each source carries its own `status`: `error` means the read "
        "failed, which is NOT the same as the thing being absent. Never tell "
        "the user Meta is disconnected on an `error`."
    ),
    "parameters": {"type": "object", "properties": {}, "required": []},
}


def _pool(ctx: Any) -> Any:
    """The session store's pool, or None when there is no live database."""
    session_store = getattr(ctx, "store", None) if ctx is not None else None
    if session_store is None:
        return None
    try:
        return session_store.pool
    except Exception:  # noqa: BLE001 - store exists but is not connected
        return None


async def handle_context_get(args: Dict[str, Any], **kw: Any) -> str:
    ctx = kw.get("ctx")
    brand_id = (getattr(ctx, "thread_id", None) or "").strip() if ctx is not None else ""
    pool = _pool(ctx)
    if not brand_id or pool is None:
        return _dump(
            {
                "available": False,
                "brand_id": brand_id or None,
                "next_step": (
                    "No brand is bound to this chat, so there is nothing to read. "
                    "Say which brand you need and stop — do not guess one."
                ),
            }
        )
    try:
        bundle = await context_mod.load_ads_context(pool, brand_id)
    except Exception as exc:  # noqa: BLE001 - a failed read is an answer, not a crash
        logger.warning("ads context read failed for brand %s", brand_id, exc_info=True)
        return _dump({"error": "context_unavailable", "reason": str(exc)})
    return _dump({"available": True, **bundle.as_dict()})


# ---------------------------------------------------------------------------
# Prompt environment
# ---------------------------------------------------------------------------


async def ads_env_block(pool: Any, brand_id: Optional[str]) -> str:
    """The ``# Environment`` lines for a profile with ``env: ads_brand``.

    Read-only: assembling a prompt must not change anything, and a failure
    degrades the block rather than the turn.
    """
    if pool is None or not brand_id:
        return ""
    try:
        bundle = await context_mod.load_ads_context(pool, brand_id)
    except Exception:  # noqa: BLE001 - a prompt line is never worth a failed turn
        logger.warning("ads env block read failed for brand %s", brand_id, exc_info=True)
        return ""
    return bundle.env_block()


# ---------------------------------------------------------------------------
# Registration
# ---------------------------------------------------------------------------


def register(ctx) -> None:
    ctx.register_tool(
        name="ads_context_get",
        toolset=TOOLSET,
        schema=CONTEXT_GET_SCHEMA,
        handler=handle_context_get,
        emoji="🧭",
    )
    for spec in tools_mod._TOOLS:
        ctx.register_tool(
            name=spec["name"],
            toolset=spec["toolset"],
            schema=spec["schema"],
            handler=spec["handler"],
            emoji=spec.get("emoji") or "",
        )
