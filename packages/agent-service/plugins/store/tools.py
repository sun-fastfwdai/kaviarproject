"""Store tools — open a shop stage by stage, then keep changing it.

Every tool is a thin call to Kay's HTTP API (``KAY_WEB_URL``). The provisioning
logic stays there, in one place, next to the Medusa client and the store files:
a second copy in Python would drift on the first change, and the agent has no
business knowing what a sales channel is.

Two ways to build. ``create_store`` runs the whole recipe in one call, which is
what the one-click screen does. The stage tools — ``open_store_draft``,
``scrape_catalog``, ``choose_products``, ``price_products``, ``publish_store`` —
are the same work stopped between each step, so the agent can look at what came
back before deciding the next one. Either way the lines the build wrote are
re-emitted as ``store.step`` progress events, so the chat shows the build
happening instead of a spinner.

The rest is for after — a store is not finished when it opens. The edit tools
split on two rules: a different system means a different tool (Kay config vs
Medusa commerce), and an action a person must confirm gets its own name —
``set_product_price``, ``set_product_visibility``, ``set_inventory``,
``set_shipping``, ``set_store_status`` — so the boundary is visible in the
call, not buried in an argument.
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

from ascent.agent.session_env import turn_brand_id
from ascent.agent.tool_executor import emit_event
from ascent.tools.registry import ToolContext, tool_error

logger = logging.getLogger("ascent.store_tools")

# A build is slow on purpose (scrape, vision, translate, provision).
_BUILD_TIMEOUT_S = 300
_READ_TIMEOUT_S = 60
_MAX_LIMIT = 20


def kay_base() -> str:
    raw = (os.environ.get("KAY_WEB_URL") or "").strip().rstrip("/")
    if raw:
        return raw
    if os.environ.get("RAILWAY_ENVIRONMENT") or os.environ.get("RAILWAY_ENVIRONMENT_NAME"):
        raise RuntimeError("KAY_WEB_URL is not set; refusing to call localhost from Railway")
    return "http://localhost:3000"


def _headers(extra: Optional[dict[str, str]] = None) -> dict[str, str]:
    """Building and editing stores is internal; the token is how Kay knows us."""
    out = dict(extra or {})
    token = (os.environ.get("KAY_INTERNAL_TOKEN") or "").strip()
    if token:
        out["x-kay-internal-token"] = token
    return out


def _brand_id(args: dict[str, Any]) -> str:
    """The brand this shop belongs to.

    The model is asked to pass it, and often doesn't. A shop saved with no
    owner is hidden from the store page, which only lists shops that brand
    owns. The signed-in brand is already on the turn, so use that.
    """
    given = str(args.get("brandId") or "").strip()
    return given or (turn_brand_id() or "").strip()


def _compact(value: Any, limit: int = 400) -> Any:
    if isinstance(value, str) and len(value) > limit:
        return value[: limit - 1] + "…"
    return value


async def _json_call(
    method: str,
    path: str,
    payload: Optional[dict[str, Any]] = None,
    *,
    timeout: int = _READ_TIMEOUT_S,
) -> tuple[int, Any]:
    url = f"{kay_base()}{path}"
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=timeout)) as session:
        async with session.request(method, url, json=payload, headers=_headers()) as res:
            try:
                body = await res.json(content_type=None)
            except Exception:  # noqa: BLE001 - HTML error page, empty body
                body = {"error": (await res.text())[:200]}
            return res.status, body


def _replay(ctx: ToolContext, steps: Any) -> None:
    """Show the build's own lines, the same way a one-click build shows them."""
    if not isinstance(steps, list):
        return
    for step in steps:
        if not isinstance(step, dict):
            continue
        emit_event(
            ctx,
            {
                "type": "store.step",
                "stage": step.get("stage"),
                "status": step.get("status"),
                "line": step.get("line"),
                "widget": step.get("widget"),
                "agent": step.get("agent"),
                "ms": step.get("ms"),
                "count": step.get("count"),
                "output": step.get("output"),
            },
        )


def _lines(steps: Any) -> list[dict[str, Any]]:
    """The same lines, small enough to hand back to the model."""
    if not isinstance(steps, list):
        return []
    return [
        {"stage": s.get("stage"), "status": s.get("status"), "line": s.get("line")}
        for s in steps
        if isinstance(s, dict) and s.get("status") != "run"
    ]


async def _stage_call(
    ctx: ToolContext,
    tool: str,
    method: str,
    path: str,
    payload: Optional[dict[str, Any]] = None,
    *,
    timeout: int = _BUILD_TIMEOUT_S,
) -> tuple[bool, dict[str, Any]]:
    """One build stage: call it, replay its lines, hand back the body."""
    try:
        status, body = await _json_call(method, path, payload, timeout=timeout)
    except aiohttp.ClientError as exc:
        return False, {"error": f"{tool} could not reach Kay: {exc}"}
    except TimeoutError:
        return False, {"error": f"{tool} timed out."}
    if not isinstance(body, dict):
        return False, {"error": f"{tool} failed ({status}): {_compact(body)}"}
    _replay(ctx, body.get("steps"))
    if status >= 400 or body.get("ok") is False:
        return False, {
            "error": body.get("error") or f"{tool} failed ({status})",
            **({"stage": body["stage"]} if body.get("stage") else {}),
            **({"reason": body["reason"]} if body.get("reason") else {}),
            **({"todos": body["todos"]} if body.get("todos") else {}),
            "steps": _lines(body.get("steps")),
        }
    return True, body


# ---------------------------------------------------------------------------
# validate_brand_url
# ---------------------------------------------------------------------------


async def _validate_brand_url(args: dict[str, Any], ctx: ToolContext) -> str:
    url = str(args.get("url") or "").strip()
    if not url:
        return tool_error("`url` is required.")
    status, body = await _json_call("POST", "/api/stores/validate", {"url": url})
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"validate failed ({status}): {_compact(body)}")
    return json.dumps(
        {
            "ok": body.get("ok"),
            "reason": body.get("reason"),
            "detail": _compact(body.get("detail"), 200),
            "url": body.get("url"),
            "host": body.get("host"),
            "platform": body.get("platform"),
            "source": body.get("source"),
            "englishUrl": body.get("englishUrl"),
            "brandName": body.get("brandName"),
            "currency": body.get("currency"),
            "language": body.get("language"),
            "productsFound": body.get("productsFound"),
            "sample": body.get("sample"),
        },
        ensure_ascii=False,
    )


# ---------------------------------------------------------------------------
# create_store
# ---------------------------------------------------------------------------


async def _create_store(args: dict[str, Any], ctx: ToolContext) -> str:
    url = str(args.get("url") or "").strip()
    if not url:
        return tool_error("`url` is required.")
    payload: dict[str, Any] = {"url": url}
    raw_limit = args.get("limit")
    if raw_limit is not None:
        try:
            payload["limit"] = max(1, min(int(raw_limit), _MAX_LIMIT))
        except (TypeError, ValueError):
            return tool_error("`limit` must be a number.")
    name = str(args.get("name") or "").strip()
    if name:
        payload["name"] = name
    brand_id = _brand_id(args)
    if brand_id:
        payload["brandId"] = brand_id

    finished: dict[str, Any] | None = None
    steps: list[dict[str, Any]] = []
    try:
        timeout = aiohttp.ClientTimeout(total=_BUILD_TIMEOUT_S)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.post(
                f"{kay_base()}/api/stores",
                json=payload,
                headers=_headers({"accept": "application/x-ndjson"}),
            ) as res:
                if res.status >= 400:
                    body = await res.text()
                    return tool_error(f"create_store failed ({res.status}): {body[:200]}")
                async for raw in res.content:
                    line = raw.decode("utf-8", errors="replace").strip()
                    if not line:
                        continue
                    try:
                        event = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    kind = event.get("type")
                    if kind == "step":
                        steps.append(event)
                        # The line the build wrote, shown as the build writes it.
                        emit_event(
                            ctx,
                            {
                                "type": "store.step",
                                "stage": event.get("stage"),
                                "status": event.get("status"),
                                "line": event.get("line"),
                                "widget": event.get("widget"),
                                "agent": event.get("agent"),
                                "ms": event.get("ms"),
                                "count": event.get("count"),
                                "output": event.get("output"),
                            },
                        )
                    elif kind in ("run.finished", "run.failed"):
                        finished = event
    except aiohttp.ClientError as exc:
        return tool_error(f"create_store could not reach Kay: {exc}")
    except TimeoutError:
        return tool_error("create_store timed out after 5 minutes.")

    if finished is None:
        return tool_error("create_store ended without a result.")

    if finished.get("type") == "run.failed":
        return json.dumps(
            {
                "ok": False,
                "stage": finished.get("stage"),
                "reason": finished.get("reason"),
                "summary": finished.get("summary"),
                "todos": finished.get("todos"),
            },
            ensure_ascii=False,
        )

    slug = finished.get("slug")
    store = await _store_summary(slug) if slug else {}
    return json.dumps(
        {
            "ok": True,
            "slug": slug,
            "storefrontUrl": finished.get("storefrontUrl"),
            "totalMs": finished.get("totalMs"),
            "summary": finished.get("summary"),
            "todos": finished.get("todos"),
            "steps": [
                {"stage": s.get("stage"), "status": s.get("status"), "line": s.get("line")}
                for s in steps
                if s.get("status") != "run"
            ],
            **store,
        },
        ensure_ascii=False,
    )


# ---------------------------------------------------------------------------
# The build, one stage at a time
# ---------------------------------------------------------------------------


async def _open_store_draft(args: dict[str, Any], ctx: ToolContext) -> str:
    url = str(args.get("url") or "").strip()
    if not url:
        return tool_error("`url` is required.")
    payload: dict[str, Any] = {"url": url}
    raw_limit = args.get("limit")
    if raw_limit is not None:
        try:
            payload["limit"] = max(1, min(int(raw_limit), _MAX_LIMIT))
        except (TypeError, ValueError):
            return tool_error("`limit` must be a number.")
    name = str(args.get("name") or "").strip()
    if name:
        payload["name"] = name
    brand_id = _brand_id(args)
    if brand_id:
        payload["brandId"] = brand_id

    ok, body = await _stage_call(ctx, "open_store_draft", "POST", "/api/stores/draft", payload)
    if not ok:
        return json.dumps(body, ensure_ascii=False)
    slug = body.get("slug")
    # The chat threads on the slug, so the surface has to learn it now —
    # otherwise the next turn has no idea which store this conversation is about.
    if slug:
        emit_event(ctx, {"type": "store.bound", "slug": slug})
    return json.dumps(
        {
            "ok": True,
            "slug": slug,
            "name": body.get("name"),
            "status": body.get("status"),
            "limit": body.get("limit"),
            "probe": body.get("probe"),
            "steps": _lines(body.get("steps")),
            "next": "scrape_catalog",
        },
        ensure_ascii=False,
    )


async def _scrape_catalog(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    if not slug:
        return tool_error("`slug` is required. Call open_store_draft first.")
    payload: dict[str, Any] = {}
    raw_limit = args.get("limit")
    if raw_limit is not None:
        try:
            payload["limit"] = max(1, min(int(raw_limit), _MAX_LIMIT))
        except (TypeError, ValueError):
            return tool_error("`limit` must be a number.")
    ok, body = await _stage_call(ctx, "scrape_catalog", "POST", f"/api/stores/{slug}/scrape", payload)
    if not ok:
        return json.dumps(body, ensure_ascii=False)
    return json.dumps(
        {
            "ok": True,
            "slug": body.get("slug"),
            "name": body.get("name"),
            "tagline": _compact(body.get("tagline"), 200),
            "banners": body.get("banners"),
            "products": body.get("products"),
            "steps": _lines(body.get("steps")),
            "next": "price_products",
        },
        ensure_ascii=False,
    )


async def _choose_products(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    keep = args.get("keep")
    if not slug:
        return tool_error("`slug` is required.")
    if not isinstance(keep, list) or not keep:
        return tool_error("`keep` must be a list of product handles from scrape_catalog.")
    handles = [str(h).strip() for h in keep if str(h).strip()]
    if not handles:
        return tool_error("`keep` had no usable handles.")
    ok, body = await _stage_call(
        ctx, "choose_products", "POST", f"/api/stores/{slug}/curate", {"keep": handles}, timeout=_READ_TIMEOUT_S
    )
    if not ok:
        return json.dumps(body, ensure_ascii=False)
    return json.dumps(
        {
            "ok": True,
            "slug": body.get("slug"),
            "kept": body.get("kept"),
            "unknown": body.get("unknown"),
            "steps": _lines(body.get("steps")),
            "next": "price_products",
        },
        ensure_ascii=False,
    )


async def _price_products(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    if not slug:
        return tool_error("`slug` is required.")
    payload: dict[str, Any] = {}
    handles = args.get("handles")
    if isinstance(handles, list) and handles:
        payload["handles"] = [str(h).strip() for h in handles if str(h).strip()]
    overrides = args.get("overrides")
    if isinstance(overrides, dict) and overrides:
        cleaned: dict[str, float] = {}
        for handle, value in overrides.items():
            try:
                cleaned[str(handle)] = float(value)
            except (TypeError, ValueError):
                return tool_error(f"`overrides` price for {handle} is not a number.")
        payload["overrides"] = cleaned
    ok, body = await _stage_call(ctx, "price_products", "POST", f"/api/stores/{slug}/prices", payload)
    if not ok:
        return json.dumps(body, ensure_ascii=False)
    return json.dumps(
        {
            "ok": True,
            "slug": body.get("slug"),
            "researched": body.get("researched"),
            "products": body.get("products"),
            "steps": _lines(body.get("steps")),
            "next": "publish_store",
        },
        ensure_ascii=False,
    )


async def _publish_store(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    if not slug:
        return tool_error("`slug` is required.")
    # The public shop changes only when a person presses Publish. A chat
    # message is not that press, including the word "publish".
    return tool_error(
        "Publishing is the Publish button on the store screen. "
        "Edits stay on the working copy until that button is pressed. Do not publish from chat."
    )


# ---------------------------------------------------------------------------
# get_store
# ---------------------------------------------------------------------------


async def _get_store(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    if not slug:
        return tool_error("`slug` is required.")
    status, body = await _json_call("GET", f"/api/stores/{slug}")
    if status == 404:
        return tool_error(f"No store named {slug}.")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"get_store failed ({status}): {_compact(body)}")
    store = body.get("store") or {}
    medusa = store.get("medusa") or {}
    landing = body.get("landing") or store.get("landing") or {}
    stages = store.get("stages") or {}
    products = [p for p in (store.get("products") or []) if isinstance(p, dict)]
    catalog = [
        f"{i}. {p.get('title') or p.get('handle')} ({p.get('handle')})"
        + (f" [{p.get('group')}]" if p.get("group") else "")
        + (" hidden" if p.get("hidden") else "")
        for i, p in enumerate(products, 1)
    ]
    return json.dumps(
        {
            "slug": store.get("slug"),
            "name": store.get("name"),
            "productCount": len(products),
            "catalog": catalog,
            "links": store.get("links") or [],
            "sourceUrl": store.get("sourceUrl"),
            "brandId": store.get("brandId"),
            "status": store.get("status") or "live",
            "tagline": _compact(store.get("tagline"), 200),
            "storefrontUrl": body.get("storefrontUrl"),
            "adminUrl": medusa.get("adminUrl"),
            "currency": medusa.get("currency"),
            "banners": len(store.get("images") or []),
            "stages": {
                stage: {"status": (row or {}).get("status"), "line": (row or {}).get("line")}
                for stage, row in stages.items()
                if isinstance(row, dict)
            },
            "products": [
                {
                    "handle": p.get("handle"),
                    "title": p.get("title"),
                    "usd": p.get("price"),
                    "sourcePrice": p.get("sourcePrice"),
                    "sourceCurrency": p.get("sourceCurrency"),
                    "basis": _compact(p.get("priceBasis"), 200),
                    "images": [
                        {"i": i + 1, "url": url}
                        for i, url in enumerate(
                            [u for u in (p.get("imageUrls") or []) if isinstance(u, str)]
                            or ([p["image"]] if isinstance(p.get("image"), str) and p.get("image") else [])
                        )
                    ],
                    "description": _compact(p.get("description"), 400),
                    "hidden": bool(p.get("hidden")),
                }
                for p in products
            ],
            "hero": (body.get("brandConfig") or {}).get("homepage", {}).get("hero")
            if isinstance(body.get("brandConfig"), dict)
            else None,
            "logo": ((store.get("theme") or {}) if isinstance(store.get("theme"), dict) else {}).get("logo"),
            "background": (
                ((store.get("theme") or {}) if isinstance(store.get("theme"), dict) else {}).get("background")
                or "#ffffff"
            ),
            "scenes": store.get("scenes") or [],
            "socials": store.get("socials") or [],
            "pitch": store.get("pitch"),
            "public": (store.get("status") or "live") == "live",
            "gaps": body.get("gaps") or [],
            "landing": {
                "template": landing.get("template"),
                "sections": [
                    {
                        "i": i,
                        "type": s.get("type"),
                        **({"title": s.get("title")} if s.get("title") else {}),
                        **({"headline": s.get("headline")} if s.get("headline") else {}),
                        **({"pick": s.get("pick")} if s.get("pick") else {}),
                        **({"count": s.get("count")} if s.get("count") else {}),
                    }
                    for i, s in enumerate(landing.get("sections") or [])
                    if isinstance(s, dict)
                ],
            },
            "todos": (store.get("build") or {}).get("todos"),
        },
        ensure_ascii=False,
    )


async def _store_summary(slug: str) -> dict[str, Any]:
    """Products, currency and the admin link — what a reply wants to mention."""
    try:
        status, body = await _json_call("GET", f"/api/stores/{slug}")
    except Exception:  # noqa: BLE001 - the store exists either way
        return {}
    if status >= 400 or not isinstance(body, dict):
        return {}
    store = body.get("store") or {}
    medusa = store.get("medusa") or {}
    return {
        "name": store.get("name"),
        "template": (store.get("landing") or {}).get("template"),
        "currency": medusa.get("currency"),
        "adminUrl": medusa.get("adminUrl"),
        "products": [
            {"title": p.get("title"), "price": p.get("price"), "handle": p.get("handle")}
            for p in (store.get("products") or [])
        ],
    }


# ---------------------------------------------------------------------------
# get_store_stats
# ---------------------------------------------------------------------------


async def _get_store_stats(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    if not slug:
        return tool_error("`slug` is required.")
    days = args.get("days") or 7
    try:
        days = max(1, min(int(days), 90))
    except (TypeError, ValueError):
        return tool_error("`days` must be a number.")
    status, body = await _json_call("GET", f"/api/stores/{slug}/stats?days={days}")
    if status == 404:
        return tool_error(f"No store named {slug}.")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"stats failed ({status}): {_compact(body)}")
    traffic = body.get("traffic") or {}
    return json.dumps(
        {
            "slug": body.get("slug"),
            "range": body.get("range"),
            "visitors": traffic.get("visitors"),
            "pageviews": traffic.get("pageviews"),
            "sessions": traffic.get("sessions"),
            "topPaths": traffic.get("topPaths"),
            "topReferrers": traffic.get("topReferrers"),
            "funnel": body.get("funnel"),
            "revenue": body.get("revenue"),
        },
        ensure_ascii=False,
    )


# ---------------------------------------------------------------------------
# Lifecycle: status and the shelf of stores
# ---------------------------------------------------------------------------


async def _patch_store(tool: str, slug: str, payload: dict[str, Any]) -> tuple[bool, Any]:
    """PATCH the store's own record. Kay config only — Medusa is never touched."""
    status, body = await _json_call("PATCH", f"/api/stores/{slug}", payload)
    if status == 404:
        return False, tool_error(f"No store named {slug}.")
    if status >= 400 or not isinstance(body, dict):
        return False, tool_error(f"{tool} rejected ({status}): {_compact(body)}")
    return True, body


async def _set_store_status(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    status = str(args.get("status") or "").strip()
    if not slug or status not in ("draft", "live"):
        return tool_error("`slug` and `status` (draft | live) are required.")
    ok, body = await _patch_store("set_store_status", slug, {"status": status})
    if not ok:
        return body
    return json.dumps(
        {"ok": True, "slug": body.get("slug"), "status": body.get("status"), "changed": body.get("changed")},
        ensure_ascii=False,
    )


async def _list_stores(args: dict[str, Any], ctx: ToolContext) -> str:
    query: list[str] = []
    brand_id = _brand_id(args)
    if brand_id:
        query.append(f"brandId={brand_id}")
    status_filter = str(args.get("status") or "").strip()
    if status_filter:
        if status_filter not in ("draft", "live"):
            return tool_error("`status` must be draft or live.")
        query.append(f"status={status_filter}")
    path = "/api/stores" + (f"?{'&'.join(query)}" if query else "")
    status, body = await _json_call("GET", path)
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"list_stores failed ({status}): {_compact(body)}")
    return json.dumps(
        {
            "stores": [
                {
                    "slug": s.get("slug"),
                    "name": s.get("name"),
                    "status": s.get("status"),
                    "brandId": s.get("brandId"),
                    "products": s.get("products"),
                    "storefrontUrl": s.get("storefrontUrl"),
                    "createdAt": s.get("createdAt"),
                }
                for s in (body.get("stores") or [])
                if isinstance(s, dict)
            ]
        },
        ensure_ascii=False,
    )


# ---------------------------------------------------------------------------
# One product: copy on your own, price and visibility only when asked
# ---------------------------------------------------------------------------


async def _patch_product(
    tool: str, slug: str, handle: str, payload: dict[str, Any]
) -> tuple[bool, Any]:
    status, body = await _json_call(
        "PATCH", f"/api/stores/{slug}/products/{handle}", payload, timeout=_READ_TIMEOUT_S
    )
    if status == 404:
        return False, tool_error(
            f"{handle} is not in {slug}. "
            + f"Handles: {(body or {}).get('handles') if isinstance(body, dict) else ''}"
        )
    if status >= 400 or not isinstance(body, dict):
        return False, tool_error(f"{tool} failed ({status}): {_compact(body)}")
    return True, json.dumps(
        {
            "ok": True,
            "slug": body.get("slug"),
            "changed": body.get("changed"),
            "product": body.get("product"),
        },
        ensure_ascii=False,
    )


async def _edit_product_copy(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    handle = str(args.get("handle") or "").strip()
    if not slug or not handle:
        return tool_error("`slug` and `handle` are required.")
    payload: dict[str, Any] = {"by": "Kay"}
    title = str(args.get("title") or "").strip()
    if title:
        payload["title"] = title
    if isinstance(args.get("description"), str):
        payload["description"] = args["description"]
    if len(payload) == 1:
        return tool_error("Nothing to change: send `title` or `description`.")
    _, out = await _patch_product("edit_product_copy", slug, handle, payload)
    return out


async def _set_product_price(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    handle = str(args.get("handle") or "").strip()
    if not slug or not handle:
        return tool_error("`slug` and `handle` are required.")
    try:
        usd = float(args["usd"])
    except (KeyError, TypeError, ValueError):
        return tool_error("`usd` must be a number.")
    _, out = await _patch_product("set_product_price", slug, handle, {"by": "Kay", "usd": usd})
    return out


async def _set_product_visibility(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    handle = str(args.get("handle") or "").strip()
    if not slug or not handle:
        return tool_error("`slug` and `handle` are required.")
    hidden = args.get("hidden")
    if not isinstance(hidden, bool):
        return tool_error("`hidden` must be true or false.")
    _, out = await _patch_product(
        "set_product_visibility", slug, handle, {"by": "Kay", "hidden": hidden}
    )
    return out


async def _set_product_images(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    handle = str(args.get("handle") or "").strip()
    images = args.get("images")
    if not slug or not handle:
        return tool_error("`slug` and `handle` are required.")
    if not isinstance(images, list) or not images:
        return tool_error("`images` must be the full gallery, at least one URL. The first is the cover.")
    urls = [str(url).strip() for url in images if str(url).strip()]
    if not urls:
        return tool_error("`images` must be the full gallery, at least one URL. The first is the cover.")
    _, out = await _patch_product("set_product_images", slug, handle, {"by": "Kay", "images": urls})
    return out


async def _add_product(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    title = str(args.get("title") or "").strip()
    if not slug or not title:
        return tool_error("`slug` and `title` are required.")
    try:
        usd = float(args["usd"])
    except (KeyError, TypeError, ValueError):
        return tool_error("`usd` must be a number.")
    photos = args.get("photos") if isinstance(args.get("photos"), list) else []
    status, body = await _json_call(
        "POST",
        f"/api/stores/{slug}/products",
        {
            "title": title,
            "description": str(args.get("description") or ""),
            "usd": usd,
            "photos": [str(url) for url in photos if str(url).strip()],
            "by": "Kay",
        },
    )
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"add_product failed ({status}): {_compact(body)}")
    return json.dumps(
        {"ok": True, "slug": body.get("slug"), "product": body.get("product"), "products": body.get("products")},
        ensure_ascii=False,
    )


async def _remove_product(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    handle = str(args.get("handle") or "").strip()
    if not slug or not handle:
        return tool_error("`slug` and `handle` are required.")
    status, body = await _json_call("DELETE", f"/api/stores/{slug}/products/{handle}")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"remove_product failed ({status}): {_compact(body)}")
    return json.dumps(
        {"ok": True, "slug": body.get("slug"), "deleted": body.get("deleted"), "products": body.get("products")},
        ensure_ascii=False,
    )


async def _reorder_products(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    order = args.get("order")
    if not slug:
        return tool_error("`slug` is required.")
    if not isinstance(order, list) or not order:
        return tool_error("`order` must list every product handle, once.")
    handles = [str(handle).strip() for handle in order if str(handle).strip()]
    if not handles:
        return tool_error("`order` must list every product handle, once.")
    status, body = await _json_call("PATCH", f"/api/stores/{slug}/products", {"order": handles})
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"reorder_products failed ({status}): {_compact(body)}")
    return json.dumps({"ok": True, "slug": body.get("slug"), "order": body.get("order")}, ensure_ascii=False)


async def _set_scenes(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    if not slug:
        return tool_error("`slug` is required.")
    scenes = args.get("scenes")
    if scenes is None:
        return tool_error("`scenes` is a list of {url}. Send [] to clear.")
    if not isinstance(scenes, list):
        return tool_error("`scenes` is a list of {url}. Send [] to clear.")
    ok, body = await _patch_store("set_scenes", slug, {"scenes": scenes})
    if not ok:
        return body
    return json.dumps(
        {"ok": True, "slug": body.get("slug"), "changed": body.get("changed"), "scenes": body.get("scenes")},
        ensure_ascii=False,
    )


async def _set_links(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    links = args.get("links")
    if not slug:
        return tool_error("`slug` is required.")
    if not isinstance(links, list):
        return tool_error("`links` is a list of {label, href}. Send [] to clear the chips.")
    ok, body = await _patch_store("set_links", slug, {"links": links})
    if not ok:
        return body
    return json.dumps(
        {"ok": True, "slug": body.get("slug"), "changed": body.get("changed")},
        ensure_ascii=False,
    )


async def _set_product_group(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    handle = str(args.get("handle") or "").strip()
    if not slug or not handle:
        return tool_error("`slug` and `handle` are required.")
    if "group" not in args:
        return tool_error("`group` is the chip name, such as Serum. Send an empty string to clear it.")
    group = args.get("group")
    _, out = await _patch_product(
        "set_product_group", slug, handle, {"by": "Kay", "group": "" if group is None else str(group)}
    )
    return out


# ---------------------------------------------------------------------------
# Presentation: Kay config, no commerce
# ---------------------------------------------------------------------------


async def _set_store_copy(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    if not slug:
        return tool_error("`slug` is required.")
    payload: dict[str, Any] = {}
    name = str(args.get("name") or "").strip()
    if name:
        payload["name"] = name
    if args.get("tagline") is not None:
        payload["tagline"] = str(args["tagline"])
    if args.get("pitch") is not None:
        payload["pitch"] = str(args["pitch"])
    if not payload:
        return tool_error("Nothing to change: send `name`, `tagline` or `pitch`.")
    ok, body = await _patch_store("set_store_copy", slug, payload)
    if not ok:
        return body
    return json.dumps(
        {
            "ok": True,
            "slug": body.get("slug"),
            "changed": body.get("changed"),
            "name": body.get("name"),
            "tagline": body.get("tagline"),
            "pitch": body.get("pitch"),
        },
        ensure_ascii=False,
    )


async def _set_socials(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    if not slug:
        return tool_error("`slug` is required.")
    raw = args.get("socials")
    if not isinstance(raw, list):
        return tool_error("`socials` must be a list of {kind, url}. Send [] to clear.")
    ok, body = await _patch_store("set_socials", slug, {"socials": raw})
    if not ok:
        return body
    return json.dumps(
        {"ok": True, "slug": body.get("slug"), "changed": body.get("changed")},
        ensure_ascii=False,
    )


async def _refresh_brand_assets(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    if not slug:
        return tool_error("`slug` is required.")
    try:
        status, body = await _json_call(
            "POST", f"/api/stores/{slug}/assets", {}, timeout=_BUILD_TIMEOUT_S
        )
    except Exception as exc:  # noqa: BLE001
        return tool_error(f"refresh_brand_assets could not reach Kay: {exc}")
    if status >= 400 or not isinstance(body, dict) or body.get("ok") is False:
        return tool_error(str(body.get("error") if isinstance(body, dict) else body))
    return json.dumps(
        {
            "ok": True,
            "slug": body.get("slug"),
            "logo": body.get("logo"),
            "socials": body.get("socials"),
            "scenes": body.get("scenes"),
        },
        ensure_ascii=False,
    )


def _brief_id_for(url: str) -> str:
    import hashlib
    import re
    from urllib.parse import urlparse

    text = (url or "").strip()
    if not re.match(r"^https?://", text):
        text = f"https://{text}"
    parts = urlparse(text)
    host = (parts.hostname or "brand").lower().removeprefix("www.")
    canonical = f"https://{host}{(parts.path or '').rstrip('/')}"
    slug = re.sub(r"[^a-z0-9]+", "-", host).strip("-") or "brand"
    digest = hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:6]
    return f"{slug}-{digest}"


async def _get_brand_research(args: dict[str, Any], ctx: ToolContext) -> str:
    """Read the saved kit and brief. Does not write the shop."""
    import os
    from pathlib import Path

    slug = str(args.get("slug") or "").strip()
    if not slug:
        return tool_error("`slug` is required.")
    status, body = await _json_call("GET", f"/api/stores/{slug}")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"get_brand_research failed ({status})")
    store = body.get("store") or {}
    source = str(store.get("sourceUrl") or "").strip()
    if not source:
        return tool_error("This store has no source URL, so there is no research to look up.")
    brief_id = _brief_id_for(source)
    root = Path(__file__).resolve().parents[2]
    kit_path = Path(os.environ.get("MARKETING_KITS_DIR") or root / "tmp" / "marketing-kits") / f"{brief_id}.json"
    brief_path = Path(os.environ.get("MARKET_RESEARCH_DIR") or root / "tmp" / "market-research") / f"{brief_id}.json"
    if not kit_path.exists() and not brief_path.exists():
        return json.dumps({"ok": True, "found": False, "briefId": brief_id}, ensure_ascii=False)

    def load(path: Path) -> dict[str, Any]:
        if not path.exists():
            return {}
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return {}
        return raw if isinstance(raw, dict) else {}

    kit = load(kit_path)
    brief = load(brief_path)
    points = []
    for point in kit.get("selling_points") or []:
        if not isinstance(point, dict):
            continue
        points.append(
            {
                "name": point.get("name"),
                "point_en": point.get("point_en"),
                "avoid": point.get("avoid") or [],
            }
        )
    safe = []
    for claim in ((brief.get("compliance") or {}).get("claims") or []):
        if isinstance(claim, dict) and claim.get("safe_en"):
            safe.append({"safe_en": claim.get("safe_en"), "verdict": claim.get("verdict")})
    quotes = []
    for quote in (brief.get("voc") or [])[:3]:
        if isinstance(quote, dict) and quote.get("quote"):
            quotes.append({"quote": quote.get("quote"), "url": quote.get("url")})
    return json.dumps(
        {
            "ok": True,
            "found": True,
            "briefId": brief_id,
            "selling_points": points,
            "safe_claims": safe[:8],
            "quotes": quotes,
        },
        ensure_ascii=False,
    )


async def _set_hero(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    if not slug:
        return tool_error("`slug` is required.")
    image = str(args.get("image") or "").strip()
    has_color = "color" in args and args.get("color") is not None
    has_title = "title" in args and args.get("title") is not None
    has_ratio = args.get("ratio") is not None
    hero: Any
    if not image and not has_color and not has_title and not has_ratio:
        # Nothing to change = clear the choice: the shop shows its empty frame,
        # which is honest, instead of a picture nobody picked.
        hero = None
    else:
        hero = {}
        if image:
            hero["image"] = image
        if has_ratio:
            try:
                hero["ratio"] = float(args["ratio"])
            except (TypeError, ValueError):
                return tool_error("`ratio` must be a number (width ÷ height).")
        if has_title:
            hero["title"] = str(args.get("title") or "").strip()
        if has_color:
            hero["color"] = str(args.get("color") or "").strip()
    ok, body = await _patch_store("set_hero", slug, {"hero": hero})
    if not ok:
        return body
    return json.dumps(
        {"ok": True, "slug": body.get("slug"), "changed": body.get("changed"), "hero": body.get("hero")},
        ensure_ascii=False,
    )


async def _set_template(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    template = str(args.get("template") or "").strip()
    if not slug or not template:
        return tool_error("`slug` and `template` are required.")
    ok, body = await _patch_store("set_template", slug, {"template": template})
    if not ok:
        return body
    return json.dumps(
        {"ok": True, "slug": body.get("slug"), "template": body.get("template"), "changed": body.get("changed")},
        ensure_ascii=False,
    )


async def _set_theme(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    if not slug:
        return tool_error("`slug` is required.")
    theme: dict[str, Any] = {}
    for key in ("logo", "font", "radius", "background"):
        if args.get(key) is not None:
            theme[key] = str(args[key])
    if not theme:
        return tool_error("Nothing to change: send `logo`, `font`, `radius` or `background`.")
    ok, body = await _patch_store("set_theme", slug, {"theme": theme})
    if not ok:
        return body
    return json.dumps(
        {"ok": True, "slug": body.get("slug"), "theme": body.get("theme"), "changed": body.get("changed")},
        ensure_ascii=False,
    )


# ---------------------------------------------------------------------------
# The landing page, three ways
# ---------------------------------------------------------------------------


async def _patch_landing(tool: str, slug: str, payload: dict[str, Any]) -> str:
    status, body = await _json_call("PATCH", f"/api/stores/{slug}/landing", payload)
    if status == 404:
        return tool_error(f"No store named {slug}.")
    if status >= 400 or not isinstance(body, dict):
        # The rejection says what the renderer can't draw — worth reading, not
        # worth retrying blind.
        return tool_error(f"{tool} rejected ({status}): {_compact(body)}")
    landing = body.get("landing") or {}
    return json.dumps(
        {
            "ok": True,
            "slug": body.get("slug"),
            "changed": body.get("changed"),
            "template": landing.get("template"),
            "sections": body.get("sections"),
            "storefrontUrl": body.get("storefrontUrl"),
            "canUndo": body.get("canUndo"),
        },
        ensure_ascii=False,
    )


async def _set_landing_preset(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    preset = str(args.get("preset") or "").strip()
    if not slug or not preset:
        return tool_error("`slug` and `preset` are required.")
    return await _patch_landing("set_landing_preset", slug, {"preset": preset})


async def _replace_landing_sections(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    sections = args.get("sections")
    if not slug or not isinstance(sections, list) or not sections:
        return tool_error("`slug` and a non-empty `sections` list are required.")
    return await _patch_landing("replace_landing_sections", slug, {"sections": sections})


async def _patch_landing_section(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    if not slug:
        return tool_error("`slug` is required.")
    index = args.get("index")
    if not isinstance(index, int) or index < 0:
        return tool_error("`index` must be a section index from get_store.")
    patch = args.get("patch")
    if not isinstance(patch, dict) or not patch:
        return tool_error("`patch` must be an object of fields to change.")
    return await _patch_landing(
        "patch_landing_section", slug, {"patch": {"index": index, **patch}}
    )


# ---------------------------------------------------------------------------
# Commerce settings: inventory and shipping
# ---------------------------------------------------------------------------


async def _set_inventory(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    if not slug:
        return tool_error("`slug` is required.")
    payload: dict[str, Any] = {}
    handle = str(args.get("handle") or "").strip()
    if handle:
        payload["handle"] = handle
    if args.get("quantity") is not None:
        try:
            payload["quantity"] = int(args["quantity"])
        except (TypeError, ValueError):
            return tool_error("`quantity` must be a whole number.")
    if isinstance(args.get("backorder"), bool):
        payload["backorder"] = args["backorder"]
    if "quantity" not in payload and "backorder" not in payload:
        return tool_error("Nothing to change: send `quantity` and/or `backorder`.")
    status, body = await _json_call(
        "PATCH", f"/api/stores/{slug}/inventory", payload, timeout=_READ_TIMEOUT_S
    )
    if status == 404:
        return tool_error(f"No store named {slug}, or {handle} is not in it.")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"set_inventory failed ({status}): {_compact(body)}")
    return json.dumps(
        {
            "ok": True,
            "slug": body.get("slug"),
            "changed": body.get("changed"),
            "quantity": body.get("quantity"),
            "backorder": body.get("backorder"),
        },
        ensure_ascii=False,
    )


async def _set_shipping(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    if not slug:
        return tool_error("`slug` is required.")
    try:
        price = float(args["price"])
    except (KeyError, TypeError, ValueError):
        return tool_error("`price` must be a number.")
    payload: dict[str, Any] = {"price": price}
    label = str(args.get("label") or "").strip()
    if label:
        payload["label"] = label
    status, body = await _json_call(
        "PATCH", f"/api/stores/{slug}/shipping", payload, timeout=_READ_TIMEOUT_S
    )
    if status == 404:
        return tool_error(f"No store named {slug}.")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"set_shipping failed ({status}): {_compact(body)}")
    return json.dumps(
        {"ok": True, "slug": body.get("slug"), "changed": body.get("changed")},
        ensure_ascii=False,
    )


# ---------------------------------------------------------------------------
# list_orders
# ---------------------------------------------------------------------------


async def _list_orders(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    if not slug:
        return tool_error("`slug` is required.")
    days = args.get("days") or 7
    try:
        days = max(1, min(int(days), 90))
    except (TypeError, ValueError):
        return tool_error("`days` must be a number.")
    status, body = await _json_call("GET", f"/api/stores/{slug}/orders?days={days}")
    if status == 404:
        return tool_error(f"No store named {slug}.")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"list_orders failed ({status}): {_compact(body)}")
    return json.dumps(
        {
            "slug": body.get("slug"),
            "days": body.get("days"),
            "count": body.get("count"),
            "orders": body.get("orders"),
            **({"note": body["note"]} if body.get("note") else {}),
        },
        ensure_ascii=False,
    )


# ---------------------------------------------------------------------------
# get_order
# ---------------------------------------------------------------------------


async def _get_order(args: dict[str, Any], ctx: ToolContext) -> str:
    slug = str(args.get("slug") or "").strip()
    if not slug:
        return tool_error("`slug` is required.")
    order_id = str(args.get("orderId") or "").strip()
    if not order_id:
        return tool_error("`orderId` is required.")
    status, body = await _json_call("GET", f"/api/stores/{slug}/orders/{order_id}")
    if status == 404:
        return tool_error(f"No order {order_id} on store {slug}.")
    if status == 409:
        return tool_error(f"Store {slug} is not published yet, so it has no orders.")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"get_order failed ({status}): {_compact(body)}")
    return json.dumps(
        {"slug": body.get("slug"), "order": body.get("order")},
        ensure_ascii=False,
    )


_register(
    name="validate_brand_url",
    toolset="store",
    emoji="🔎",
    schema={
        "name": "validate_brand_url",
        "description": (
            "Check whether a brand URL can become a store, without building anything. "
            "Returns ok plus a reason when not: bad_url, unreachable, blocked, "
            "not_a_shop, no_price. Also reports the platform, how many products were "
            "found, the shop's currency and three sample products. Takes a few seconds."
        ),
        "parameters": {
            "type": "object",
            "properties": {"url": {"type": "string", "description": "Brand or shop URL."}},
            "required": ["url"],
        },
    },
    handler=_validate_brand_url,
)

_register(
    name="create_store",
    toolset="store",
    emoji="🏪",
    schema={
        "name": "create_store",
        "description": (
            "Build a store from a brand URL: read the catalog, translate the copy to "
            "English, create the sales channel and products, compose the landing page. "
            "Validates the URL first and stops with a reason if it can't be used. "
            "Calling it again for a brand that already has a shop rebuilds that shop — "
            "pass `brandId` from `get_store` so only that brand's previous shop is replaced. "
            "Takes 30-90 seconds. Returns the store slug, its public URL, a summary "
            "sentence and the work left for a person (payment, domain)."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "url": {"type": "string", "description": "Brand or shop URL."},
                "limit": {
                    "type": "integer",
                    "description": "How many products to put in the store. Defaults to the server setting (2).",
                },
                "name": {
                    "type": "string",
                    "description": "Override the store name. Defaults to the brand name found on the site.",
                },
                "brandId": {
                    "type": "string",
                    "description": "The Ascent brand that owns this shop. Set it when the chat has one.",
                },
            },
            "required": ["url"],
        },
    },
    handler=_create_store,
)

_register(
    name="open_store_draft",
    toolset="store",
    emoji="📋",
    schema={
        "name": "open_store_draft",
        "description": (
            "Stage 1 of building a store by hand: look at a brand URL and reserve a shop "
            "for it. Nothing is scraped and nothing is published — a draft is invisible to "
            "customers. Returns the slug every later stage needs, plus what the site looks "
            "like (platform, products found, currency, language). Stops with a reason when "
            "the URL can't become a store. Use this instead of `create_store` when the "
            "products, prices or layout need a decision; use `create_store` when they don't. "
            "A rebuild is this call again: pass the shop's `sourceUrl` and `brandId` from "
            "`get_store`. That replaces the brand's previous shop and gives it the brand's "
            "name as its address."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "url": {"type": "string", "description": "Brand or shop URL."},
                "limit": {
                    "type": "integer",
                    "description": "How many products the store should end up with. Defaults to the server setting (2).",
                },
                "name": {
                    "type": "string",
                    "description": "Override the store name. Defaults to the brand name found on the site.",
                },
                "brandId": {
                    "type": "string",
                    "description": "The Ascent brand that owns this shop. Set it when the chat has one.",
                },
            },
            "required": ["url"],
        },
    },
    handler=_open_store_draft,
)

_register(
    name="scrape_catalog",
    toolset="store",
    emoji="📦",
    schema={
        "name": "scrape_catalog",
        "description": (
            "Stage 2: read the brand's catalog into the draft — products, English copy, "
            "banner images. Returns one line per product found: handle, title, source "
            "price and currency, how many photos it has, whether it has a description, "
            "and `service: true` when it reads like returns coverage or a gift card rather "
            "than merchandise. Takes 20-60 seconds. Drafts only."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string", "description": "Draft slug from open_store_draft."},
                "limit": {
                    "type": "integer",
                    "description": "How many products to keep by default. Defaults to the draft's own limit.",
                },
            },
            "required": ["slug"],
        },
    },
    handler=_scrape_catalog,
)

_register(
    name="choose_products",
    toolset="store",
    emoji="✂️",
    schema={
        "name": "choose_products",
        "description": (
            "Stage 3: keep exactly these products, in this order. Handles come from "
            "scrape_catalog. Skip this call — the scrape already kept consumer SKUs "
            "and dropped wholesale case packs, samples and service items. Only call it "
            "when that default pick is wrong. Never keep wholesale, case-pack or sample "
            "listings when a retail SKU exists."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "keep": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Product handles to keep, in display order.",
                },
            },
            "required": ["slug", "keep"],
        },
    },
    handler=_choose_products,
)

_register(
    name="price_products",
    toolset="store",
    emoji="🏷",
    schema={
        "name": "price_products",
        "description": (
            "Stage 4: set US retail prices. These shops sell Korean brands to American "
            "shoppers, so the price is what the product is worth in that market, not the "
            "won price converted — the research compares it against US products. Returns "
            "each price with the reasoning behind it. Pass `overrides` only for prices a "
            "person actually named. Takes 10-30 seconds. Drafts only: once a store is "
            "live, `set_product_price` is the way to change a price."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "handles": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Only price these. Defaults to every product in the store.",
                },
                "overrides": {
                    "type": "object",
                    "description": "Prices a person decided: {handle: usd}. Skips the research for those.",
                    "additionalProperties": {"type": "number"},
                },
            },
            "required": ["slug"],
        },
    },
    handler=_price_products,
)

_register(
    name="publish_store",
    toolset="store",
    emoji="🚀",
    schema={
        "name": "publish_store",
        "description": (
            "Do not call this. The Publish button on the store screen is the only way "
            "a change reaches the public shop. Calling it returns an error on purpose."
        ),
        "parameters": {
            "type": "object",
            "properties": {"slug": {"type": "string"}},
            "required": ["slug"],
        },
    },
    handler=_publish_store,
)

_register(
    name="get_store",
    toolset="store",
    emoji="🔍",
    schema={
        "name": "get_store",
        "description": (
            "What this store is right now: status (draft or live), each build stage's last "
            "result, `productCount`, `catalog` (every product, one line each — when you ask "
            "which product, repeat `catalog` in full), every product with its US price, the "
            "landing page's sections with their index, each product's photos as "
            "{i, url} (1 is the cover), hero, logo, scenes, and `gaps`. A gap "
            "with owner `yours` is yours to close with its `tool`, then read "
            "again. `needs_person` waits for the person. `public` false means "
            "the host is not open yet. Also "
            "`sourceUrl` and `brandId`, which a rebuild passes straight back to "
            "`open_store_draft`. Read this before changing anything, and again after "
            "every edit until no `yours` gap is left."
        ),
        "parameters": {
            "type": "object",
            "properties": {"slug": {"type": "string"}},
            "required": ["slug"],
        },
    },
    handler=_get_store,
)

_register(
    name="get_store_stats",
    toolset="store",
    emoji="📈",
    schema={
        "name": "get_store_stats",
        "description": (
            "Visits, funnel and order totals for one store. Revenue is the sum of "
            "order totals from the commerce backend; `revenue.paymentConnected` false "
            "means no money moved yet, so never call it earnings."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string", "description": "Store slug, e.g. bord-62020b."},
                "days": {"type": "integer", "description": "Days back to count. Default 7."},
            },
            "required": ["slug"],
        },
    },
    handler=_get_store_stats,
)

_register(
    name="set_store_status",
    toolset="store",
    emoji="🚦",
    schema={
        "name": "set_store_status",
        "description": (
            "Take a store off the shelf or put it back: `live` is served to shoppers, "
            "`draft` is not. Taking a live shop down is a person's call — do it when "
            "they asked, not on a hunch."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "status": {"type": "string", "enum": ["draft", "live"]},
            },
            "required": ["slug", "status"],
        },
    },
    handler=_set_store_status,
)

_register(
    name="list_stores",
    toolset="store",
    emoji="🗂",
    schema={
        "name": "list_stores",
        "description": (
            "Every store, or one brand's stores: slug, name, status, product count and "
            "public URL. The way to find a shop when the chat doesn't already name one."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "brandId": {"type": "string", "description": "Only this brand's stores."},
                "status": {"type": "string", "enum": ["draft", "live"]},
            },
        },
    },
    handler=_list_stores,
)

_register(
    name="edit_product_copy",
    toolset="store",
    emoji="✏️",
    schema={
        "name": "edit_product_copy",
        "description": (
            "Fix one product's `title` or `description` — a Korean title that didn't "
            "translate, an empty description. Both the commerce backend and the store "
            "record are updated. Copy fixes you may make on your own judgment; price and "
            "visibility have their own tools because they are a person's call."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "handle": {"type": "string", "description": "Product handle from get_store."},
                "title": {"type": "string"},
                "description": {"type": "string"},
            },
            "required": ["slug", "handle"],
        },
    },
    handler=_edit_product_copy,
)

_register(
    name="set_product_price",
    toolset="store",
    emoji="💵",
    schema={
        "name": "set_product_price",
        "description": (
            "Move one product's price, in dollars. Only when a person asked and named "
            "the number — a shopper saw the old price. If you think a price is wrong, "
            "write a todo with the product, the number you'd set and why, and let them "
            "decide. The change is recorded as yours in the price's basis."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "handle": {"type": "string", "description": "Product handle from get_store."},
                "usd": {"type": "number", "description": "New price in dollars."},
            },
            "required": ["slug", "handle", "usd"],
        },
    },
    handler=_set_product_price,
)

_register(
    name="set_product_visibility",
    toolset="store",
    emoji="🫥",
    schema={
        "name": "set_product_visibility",
        "description": (
            "Hide one product from the shop, or show it again. Hiding is not a delete: "
            "the product keeps its price and its orders. Only when a person asked — if "
            "you think a product doesn't belong, write a todo and let them decide."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "handle": {"type": "string", "description": "Product handle from get_store."},
                "hidden": {"type": "boolean", "description": "True keeps it out of the shop."},
            },
            "required": ["slug", "handle", "hidden"],
        },
    },
    handler=_set_product_visibility,
)

_register(
    name="set_product_images",
    toolset="store",
    emoji="🖼️",
    schema={
        "name": "set_product_images",
        "description": (
            "Replace one product's gallery, in display order. The first URL is the "
            "cover on the home card. Send the full list: to add, append; to remove, "
            "omit that index from get_store; to reorder, send the new order. At least "
            "one image. URLs come from the chat's [photos] block or from get_store — "
            "never invent one. Works on a draft (the document) and on a live shop "
            "(the document and the commerce backend)."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "handle": {"type": "string"},
                "images": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Full gallery, first URL is the cover.",
                },
            },
            "required": ["slug", "handle", "images"],
        },
    },
    handler=_set_product_images,
)

_register(
    name="add_product",
    toolset="store",
    emoji="➕",
    schema={
        "name": "add_product",
        "description": (
            "Add one product. On a draft it lands in the document the preview reads. "
            "On a live shop it is also created in the commerce backend. `photos` are "
            "URLs from the chat's [photos] block. Only when a person asked."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "title": {"type": "string"},
                "description": {"type": "string"},
                "usd": {"type": "number"},
                "photos": {"type": "array", "items": {"type": "string"}},
            },
            "required": ["slug", "title", "usd"],
        },
    },
    handler=_add_product,
)

_register(
    name="remove_product",
    toolset="store",
    emoji="🗑️",
    schema={
        "name": "remove_product",
        "description": (
            "Delete one product. Past orders keep their line items. Only when a "
            "person asked — hiding is set_product_visibility."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "handle": {"type": "string"},
            },
            "required": ["slug", "handle"],
        },
    },
    handler=_remove_product,
)

_register(
    name="reorder_products",
    toolset="store",
    emoji="↕️",
    schema={
        "name": "reorder_products",
        "description": (
            "Set the column order. `order` is every product handle from get_store, "
            "once, in the order the shopper should see them. The sheet and the "
            "draft preview both follow this list."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "order": {"type": "array", "items": {"type": "string"}},
            },
            "required": ["slug", "order"],
        },
    },
    handler=_reorder_products,
)

_register(
    name="set_scenes",
    toolset="store",
    emoji="🌄",
    schema={
        "name": "set_scenes",
        "description": (
            "Pick the scene still under the product grid, or clear it with []. "
            "The sheet shows the first image that is not a video poster. A URL "
            "from the chat's [photos] block, or one already on the store."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "scenes": {
                    "type": "array",
                    "items": {"type": "object"},
                    "description": "[{url, width?, height?}]. [] clears.",
                },
            },
            "required": ["slug", "scenes"],
        },
    },
    handler=_set_scenes,
)

_register(
    name="set_links",
    toolset="store",
    emoji="🔗",
    schema={
        "name": "set_links",
        "description": (
            "Replace the chips on the hero. Each item is {label, href}. The list "
            "is the whole set, in order. Send [] to remove them. href is an http "
            "or mailto URL."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "links": {"type": "array", "items": {"type": "object"}},
            },
            "required": ["slug", "links"],
        },
    },
    handler=_set_links,
)

_register(
    name="set_product_group",
    toolset="store",
    emoji="🏷",
    schema={
        "name": "set_product_group",
        "description": (
            "Put a product in a shop filter chip, such as Serum or Suncream. "
            "Send an empty group to leave it under All only. The chip appears "
            "once any product has a group."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "handle": {"type": "string"},
                "group": {"type": "string"},
            },
            "required": ["slug", "handle", "group"],
        },
    },
    handler=_set_product_group,
)

_register(
    name="set_store_copy",
    toolset="store",
    emoji="🪧",
    schema={
        "name": "set_store_copy",
        "description": (
            "Rename the shop, rewrite its tagline, or set `pitch` — the one line under "
            "the tagline on a sheet home, why a shopper would buy. On `sheet`, pitch "
            "comes from `get_brand_research` (`point_en`), never from a phrase that "
            "point lists in `avoid`. Send tagline or pitch as an empty string to clear it."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "name": {"type": "string"},
                "tagline": {"type": "string"},
                "pitch": {"type": "string", "description": "Why to buy, one or two sentences. From research, not the source site's claims."},
            },
            "required": ["slug"],
        },
    },
    handler=_set_store_copy,
)

_register(
    name="set_socials",
    toolset="store",
    emoji="🔗",
    schema={
        "name": "set_socials",
        "description": (
            "Set the shop's social profile links, or clear them with an empty list. "
            "Each item is {kind, url}. `refresh_brand_assets` fills these from the "
            "brand site; use this when that pick is wrong."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "socials": {
                    "type": "array",
                    "items": {"type": "object"},
                },
            },
            "required": ["slug", "socials"],
        },
    },
    handler=_set_socials,
)

_register(
    name="refresh_brand_assets",
    toolset="store",
    emoji="🖼️",
    schema={
        "name": "refresh_brand_assets",
        "description": (
            "Re-read the brand's own site for a logo, social profile links and scene "
            "images that are not product photos. Does not change products or prices. "
            "Safe on a live shop."
        ),
        "parameters": {
            "type": "object",
            "properties": {"slug": {"type": "string"}},
            "required": ["slug"],
        },
    },
    handler=_refresh_brand_assets,
)

_register(
    name="get_brand_research",
    toolset="store",
    emoji="📚",
    schema={
        "name": "get_brand_research",
        "description": (
            "Read the saved marketing kit and research brief for this shop's source "
            "URL. Returns selling points (`point_en` and the phrases in `avoid`), "
            "safer claim rewrites, and a few customer quotes. Read only. Use a "
            "`point_en` as `pitch`, and never write a phrase that point lists in "
            "`avoid` or a claim the brief marked unsafe. Says found:false when no "
            "research was saved."
        ),
        "parameters": {
            "type": "object",
            "properties": {"slug": {"type": "string"}},
            "required": ["slug"],
        },
    },
    handler=_get_brand_research,
)

_register(
    name="set_hero",
    toolset="store",
    emoji="🖼",
    schema={
        "name": "set_hero",
        "description": (
            "Choose the storefront's hero — for when the automatic pick chose "
            "wrong. `image` is a photo URL, or an mp4 URL that plays muted and looping "
            "as the hero. `ratio` is width ÷ height so a photo is not cropped. "
            "`title` replaces the name drawn on the hero; omit it to keep the shop name. "
            "`color` is the color of that name, as #RGB or #RRGGBB (white and black work too). "
            "Send color or title alone to change the type without replacing the picture. "
            "Call with only the slug to clear the hero: the shop then shows an honest empty "
            "frame, never a product photo pretending to be a banner."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "image": {"type": "string", "description": "Hero photo or mp4 URL. Omit to keep the current picture."},
                "ratio": {"type": "number", "description": "Width ÷ height of the image."},
                "title": {"type": "string", "description": "Name drawn on the hero. Empty string returns to the shop name."},
                "color": {"type": "string", "description": "Color of the hero name, #RGB or #RRGGBB. Empty string returns to white."},
            },
            "required": ["slug"],
        },
    },
    handler=_set_hero,
)

_register(
    name="set_template",
    toolset="store",
    emoji="🧩",
    schema={
        "name": "set_template",
        "description": (
            "Switch which storefront design the shop renders with. `sheet` is the "
            "default: a narrow column of the selected products. `minimal` is the "
            "editorial home (hero, story, grids) and the way back to it."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "template": {"type": "string", "enum": ["sheet", "minimal"]},
            },
            "required": ["slug", "template"],
        },
    },
    handler=_set_template,
)

_register(
    name="set_theme",
    toolset="store",
    emoji="🎨",
    schema={
        "name": "set_theme",
        "description": (
            "Set the shop's logo, page background, font or corner radius. `sheet` shows "
            "`logo` above the brand name. `background` is the page color, #RGB or #RRGGBB "
            "(white and black work too); omit it and the page stays white. An empty "
            "background clears a custom color back to white. Font and radius are stored; "
            "no template reads them yet, so say so if a person asks for those."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "logo": {"type": "string", "description": "Logo image URL."},
                "background": {"type": "string", "description": "Page background, #RGB or #RRGGBB. Empty string returns to white."},
                "font": {"type": "string"},
                "radius": {"type": "string"},
            },
            "required": ["slug"],
        },
    },
    handler=_set_theme,
)

_register(
    name="set_landing_preset",
    toolset="store",
    emoji="🎛",
    schema={
        "name": "set_landing_preset",
        "description": (
            "Swap the landing page's whole layout: 'editorial' (banner, two grids, one "
            "story), 'catalog' (one big grid), 'single' (one or two products), or "
            "'previous' to undo the last landing change. Layout and copy can be looked "
            "at and undone, so this you may do on your own judgment."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "preset": {
                    "type": "string",
                    "enum": ["editorial", "catalog", "single", "previous"],
                },
            },
            "required": ["slug", "preset"],
        },
    },
    handler=_set_landing_preset,
)

_register(
    name="replace_landing_sections",
    toolset="store",
    emoji="📐",
    schema={
        "name": "replace_landing_sections",
        "description": (
            "Replace the landing page's section list outright. Section types the shop "
            "can draw: hero {variant: banner|split, image, headline, sub, cta{label,"
            "href}}, products {title, eyebrow, pick: 'auto' or [handles], count, skip, "
            "viewAll}, story {product, eyebrow, title, body, image, reverse}, quote "
            "{text, source}, gallery {images}, closing {href}. Anything else, or a "
            "product handle this store doesn't have, is rejected — read the error "
            "rather than retrying. For one section, use patch_landing_section."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "sections": {
                    "type": "array",
                    "items": {"type": "object"},
                    "description": "The full section list, replacing what's there.",
                },
            },
            "required": ["slug", "sections"],
        },
    },
    handler=_replace_landing_sections,
)

_register(
    name="patch_landing_section",
    toolset="store",
    emoji="🩹",
    schema={
        "name": "patch_landing_section",
        "description": (
            "Change one landing section in place — fields to change only, by the "
            "section's index from get_store. The smallest landing edit: a headline, a "
            "product count, a swapped image."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "index": {"type": "integer", "description": "Section index from get_store."},
                "patch": {"type": "object", "description": "Fields to change on that section."},
            },
            "required": ["slug", "index", "patch"],
        },
    },
    handler=_patch_landing_section,
)

_register(
    name="set_inventory",
    toolset="store",
    emoji="📦",
    schema={
        "name": "set_inventory",
        "description": (
            "Set what's in stock: `quantity` at the brand's own location, `backorder` "
            "for whether the shop sells past zero. One `handle`, or every product when "
            "omitted. Publish leaves everything at 0 with backorder on, which sells "
            "anything — turning backorder off makes zero a hard stop, which can empty "
            "the shop. A person's call: do it when they asked, with their numbers."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "handle": {
                    "type": "string",
                    "description": "One product. Omit to apply to every product.",
                },
                "quantity": {"type": "integer", "description": "Units in stock, 0 or more."},
                "backorder": {"type": "boolean", "description": "Sell past zero stock."},
            },
            "required": ["slug"],
        },
    },
    handler=_set_inventory,
)

_register(
    name="set_shipping",
    toolset="store",
    emoji="🚚",
    schema={
        "name": "set_shipping",
        "description": (
            "Change the store's flat shipping rate in dollars, and optionally what "
            "checkout calls it. Every store has one option (Standard Shipping, $10) on "
            "its own US zone. The number a shopper pays is a person's call — change it "
            "when they asked, with their number."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "price": {"type": "number", "description": "Flat rate in dollars."},
                "label": {"type": "string", "description": "What checkout calls it."},
            },
            "required": ["slug", "price"],
        },
    },
    handler=_set_shipping,
)

_register(
    name="list_orders",
    toolset="store",
    emoji="🧾",
    schema={
        "name": "list_orders",
        "description": (
            "The store's orders from the commerce backend: id, total, payment status, "
            "line items. What actually sold — `get_store_stats` for the aggregates, "
            "this for the list. When paymentConnected is false on stats, these orders "
            "moved no money yet."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "days": {"type": "integer", "description": "Days back to list. Default 7."},
            },
            "required": ["slug"],
        },
    },
    handler=_list_orders,
)

_register(
    name="get_order",
    toolset="store",
    emoji="🧾",
    schema={
        "name": "get_order",
        "description": (
            "One order's detail from the commerce backend: customer email, "
            "shipping address, payment and fulfillment status, tracking. What "
            "`list_orders` trims off — use this to answer where an order is."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "orderId": {"type": "string", "description": "The order id from list_orders."},
            },
            "required": ["slug", "orderId"],
        },
    },
    handler=_get_order,
)
