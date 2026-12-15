"""form plugin — present a read-only form on the center page.

The plugin stores the form. It does not decide what the fields say. Creator
campaign publishes one by projecting a final brief (``present_from_brief``).
Other profiles may call ``form_present`` with a finished payload. ``mode`` is
always ``readonly``.
"""

from __future__ import annotations

import importlib.util
import json
import logging
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

logger = logging.getLogger("form")

_HERE = Path(__file__).resolve().parent


def _load_project():
    qualname = f"{__name__}.project"
    if qualname in sys.modules:
        return sys.modules[qualname]
    spec = importlib.util.spec_from_file_location(qualname, _HERE / "project.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[qualname] = module
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


project_brief = _load_project().project_brief

TOOLSET = "form"


def _dump(payload: Dict[str, Any]) -> str:
    return json.dumps(payload, ensure_ascii=False)


def _campaign_id(args: Dict[str, Any], kw: Dict[str, Any]) -> str:
    ctx = kw.get("ctx")
    bound = getattr(ctx, "campaign_id", None) if ctx is not None else None
    raw = bound or kw.get("campaign_id") or args.get("campaign_id") or kw.get("session_id")
    return str(raw or "default").strip() or "default"


def _select_store(campaign_id: str, kw: Dict[str, Any]):
    """Same rule as creator-campaign: Postgres only for the bound campaign."""
    from pathlib import Path
    import importlib.util
    import sys

    campaign_dir = Path(__file__).resolve().parent.parent / "creator-campaign"

    def _load(name: str, filename: str):
        qual = f"form_store_dep.{name}"
        if qual in sys.modules:
            return sys.modules[qual]
        spec = importlib.util.spec_from_file_location(qual, campaign_dir / filename)
        module = importlib.util.module_from_spec(spec)
        sys.modules[qual] = module
        assert spec.loader is not None
        spec.loader.exec_module(module)
        return module

    brief_mod = _load("brief", "brief.py")
    store_mod = _load("store", "store.py")
    ctx = kw.get("ctx")
    bound = getattr(ctx, "campaign_id", None) if ctx is not None else None
    if bound and campaign_id == bound:
        session_store = getattr(ctx, "store", None)
        try:
            pool = session_store.pool if session_store is not None else None
        except Exception:  # noqa: BLE001 - store exists but is not connected
            pool = None
        if pool is not None:
            return store_mod.PostgresBriefStore(pool)
    return brief_mod.FileBriefStore()


def _emit(ctx: Any, campaign_id: str, revision: Optional[int]) -> None:
    if ctx is None:
        return
    try:
        from ascent.agent.tool_executor import emit_event
    except Exception:  # noqa: BLE001 - tests and Hermes have no ascent bus
        return
    emit_event(ctx, {"type": "form.updated", "campaign_id": campaign_id, "revision": revision})


def _next_revision(existing: Any) -> int:
    if isinstance(existing, dict):
        try:
            return int(existing.get("revision") or 0) + 1
        except (TypeError, ValueError):
            return 1
    return 1


def _normalize_present(payload: Dict[str, Any], *, revision: int) -> Optional[Dict[str, Any]]:
    """Accept a finished form body. Returns an error dict, or None when valid
    and ``payload`` has been rewritten in place."""
    groups = payload.get("groups")
    if not isinstance(groups, list) or not groups:
        return {"error": "invalid_form", "detail": "`groups` must be a non-empty list."}
    cleaned: List[Dict[str, Any]] = []
    for group in groups:
        if not isinstance(group, dict):
            return {"error": "invalid_form", "detail": "Each group must be an object."}
        key = str(group.get("key") or "").strip()
        title = str(group.get("title") or "").strip()
        fields = group.get("fields")
        if not key or not title or not isinstance(fields, list):
            return {"error": "invalid_form", "detail": "Each group needs `key`, `title`, and `fields`."}
        rows: List[Dict[str, Any]] = []
        for field in fields:
            if not isinstance(field, dict):
                return {"error": "invalid_form", "detail": "Each field must be an object."}
            fid = str(field.get("id") or "").strip()
            label = str(field.get("label") or "").strip()
            if not fid or not label:
                return {"error": "invalid_form", "detail": "Each field needs `id` and `label`."}
            value = field.get("value")
            row: Dict[str, Any] = {
                "id": fid,
                "label": label,
                "value": None if value is None else str(value),
            }
            source = field.get("source")
            if isinstance(source, str) and source.strip():
                row["source"] = source.strip()
            if str(row["value"] or "").strip().lower() in {"제한 없음", "no limit"}:
                row["none"] = True
            rows.append(row)
        cleaned.append({"key": key, "title": title, "fields": rows})
    title = str(payload.get("title") or "Campaign").strip() or "Campaign"
    form_id = str(payload.get("id") or "").strip()
    payload.clear()
    payload.update(
        {
            "id": form_id or "form",
            "title": title,
            "mode": "readonly",
            "revision": revision,
            "groups": cleaned,
        }
    )
    return None


async def present_from_brief(store: Any, campaign_id: str, *, ctx: Any = None) -> Dict[str, Any]:
    """Project a saved final brief onto ``intake.form``. Refuses anything else."""
    raw = await store.load(campaign_id)
    if not isinstance(raw, dict):
        return {"ok": False, "error": "no_brief", "campaign_id": campaign_id}
    if raw.get("status") != "final":
        return {"ok": False, "error": "not_final", "campaign_id": campaign_id}
    form = project_brief(raw, revision=_next_revision(raw.get("form")))
    raw["form"] = form
    await store.save(raw)
    _emit(ctx, campaign_id, form["revision"])
    return {"ok": True, "campaign_id": campaign_id, "revision": form["revision"], "form": form}


async def handle_form_present(args: Dict[str, Any], **kw: Any) -> str:
    campaign_id = _campaign_id(args, kw)
    store = _select_store(campaign_id, kw)
    raw = await store.load(campaign_id)
    if not isinstance(raw, dict):
        return _dump(
            {
                "error": "no_record",
                "campaign_id": campaign_id,
                "detail": "Nothing is stored for this campaign yet, so there is no document to attach a form to.",
            }
        )
    body = {
        "id": args.get("id") or f"form-{campaign_id}",
        "title": args.get("title") or "Campaign",
        "groups": args.get("groups"),
    }
    bad = _normalize_present(body, revision=_next_revision(raw.get("form")))
    if bad:
        return _dump(bad)
    raw["form"] = body
    await store.save(raw)
    _emit(kw.get("ctx"), campaign_id, body["revision"])
    return _dump(
        {
            "ok": True,
            "campaign_id": campaign_id,
            "revision": body["revision"],
            "mode": "readonly",
            "next_step": "The center page shows this form. Do not repeat the fields in chat.",
        }
    )


async def handle_form_get(args: Dict[str, Any], **kw: Any) -> str:
    campaign_id = _campaign_id(args, kw)
    store = _select_store(campaign_id, kw)
    raw = await store.load(campaign_id)
    form = raw.get("form") if isinstance(raw, dict) else None
    if not isinstance(form, dict):
        return _dump({"campaign_id": campaign_id, "exists": False})
    return _dump({"campaign_id": campaign_id, "exists": True, "form": form})


async def handle_form_clear(args: Dict[str, Any], **kw: Any) -> str:
    campaign_id = _campaign_id(args, kw)
    store = _select_store(campaign_id, kw)
    raw = await store.load(campaign_id)
    if not isinstance(raw, dict) or not isinstance(raw.get("form"), dict):
        return _dump({"error": "no_form", "campaign_id": campaign_id})
    raw.pop("form", None)
    await store.save(raw)
    _emit(kw.get("ctx"), campaign_id, None)
    return _dump({"ok": True, "campaign_id": campaign_id, "exists": False})


_GROUP = {
    "type": "object",
    "properties": {
        "key": {"type": "string"},
        "title": {"type": "string"},
        "fields": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "id": {"type": "string"},
                    "label": {"type": "string"},
                    "value": {"type": ["string", "null"]},
                    "source": {"type": "string"},
                },
                "required": ["id", "label"],
            },
        },
    },
    "required": ["key", "title", "fields"],
}

_CAMPAIGN_ID = {
    "type": "string",
    "description": "Campaign id. Omit in Ascent chats — the bound campaign wins.",
}

FORM_PRESENT_SCHEMA = {
    "name": "form_present",
    "description": (
        "Show a finished, read-only form on the center page. Pass the complete "
        "groups. Overwrites the previous form. Do not use this to invent a "
        "campaign brief — creator-campaign publishes that form itself after "
        "campaign_brief_create / campaign_brief_update."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "title": {"type": "string"},
            "id": {"type": "string"},
            "groups": {"type": "array", "items": _GROUP},
            "campaign_id": _CAMPAIGN_ID,
        },
        "required": ["groups"],
    },
}

FORM_GET_SCHEMA = {
    "name": "form_get",
    "description": "Read the form currently on the center page, if one has been presented.",
    "parameters": {
        "type": "object",
        "properties": {"campaign_id": _CAMPAIGN_ID},
        "required": [],
    },
}

FORM_CLEAR_SCHEMA = {
    "name": "form_clear",
    "description": "Remove the form from the center page.",
    "parameters": {
        "type": "object",
        "properties": {"campaign_id": _CAMPAIGN_ID},
        "required": [],
    },
}


def register(ctx) -> None:
    ctx.register_tool(
        name="form_present",
        toolset=TOOLSET,
        schema=FORM_PRESENT_SCHEMA,
        handler=handle_form_present,
        emoji="📋",
    )
    ctx.register_tool(
        name="form_get",
        toolset=TOOLSET,
        schema=FORM_GET_SCHEMA,
        handler=handle_form_get,
        emoji="📋",
    )
    ctx.register_tool(
        name="form_clear",
        toolset=TOOLSET,
        schema=FORM_CLEAR_SCHEMA,
        handler=handle_form_clear,
        emoji="📋",
    )
