"""Ads tools — read one brand's Meta connection and the campaigns on it.

Every tool that touches Meta is a thin call to Kay's internal HTTP API
(``KAY_WEB_URL``, ``/api/internal/ads/*``), guarded by the same
``KAY_INTERNAL_TOKEN`` the store and inbox tools use. The access token stays on
Kay's side of that call: ``getMetaAdsCredentials`` is documented there as the
seam agent tooling goes through, and a second copy of the Graph client in
Python would be a second place for a token to leak.

The brand is never an argument. This chat threads on a brand id
(``thread_role: brand``), so ``ctx.thread_id`` is the tenant — letting the
model name a brand would let it name someone else's.

What this toolset can do: read the connection, read what is running, read what
it cost, point the brand at an ad account, and build a new ad. What it cannot
do: start one. Everything ``draft_ad`` creates is PAUSED, and there is no tool
here that sets a campaign ACTIVE or changes a budget — those live behind a
person's session on the Ads screen. The split is the inbox's: the agent writes
it, a person sends it.
"""

from __future__ import annotations

import json
import logging
import os
from typing import Any, Optional

import aiohttp

from ascent.tools.registry import ToolContext, tool_error

logger = logging.getLogger("ascent.ads_tools")

_TOOLS: list[dict] = []

_READ_TIMEOUT_S = 60


def _register(**kwargs):
    _TOOLS.append(kwargs)


def _kay_base() -> str:
    raw = (os.environ.get("KAY_WEB_URL") or "").strip().rstrip("/")
    if raw:
        return raw
    if os.environ.get("RAILWAY_ENVIRONMENT") or os.environ.get("RAILWAY_ENVIRONMENT_NAME"):
        raise RuntimeError("KAY_WEB_URL is not set; refusing to call localhost from Railway")
    return "http://localhost:3000"


def _headers() -> dict[str, str]:
    """Reaching the ad account is internal; the token is how Kay knows us."""
    out: dict[str, str] = {}
    token = (os.environ.get("KAY_INTERNAL_TOKEN") or "").strip()
    if token:
        out["x-kay-internal-token"] = token
    return out


def _compact(value: Any, limit: int = 400) -> Any:
    if isinstance(value, str) and len(value) > limit:
        return value[: limit - 1] + "…"
    return value


async def _json_call(
    method: str,
    path: str,
    payload: Optional[dict[str, Any]] = None,
) -> tuple[int, Any]:
    url = f"{_kay_base()}{path}"
    timeout = aiohttp.ClientTimeout(total=_READ_TIMEOUT_S)
    async with aiohttp.ClientSession(timeout=timeout) as session:
        async with session.request(method, url, json=payload, headers=_headers()) as res:
            try:
                body = await res.json(content_type=None)
            except Exception:  # noqa: BLE001 - HTML error page, empty body
                body = {"error": (await res.text())[:200]}
            return res.status, body


def _brand_id(ctx: ToolContext) -> str:
    """The brand this chat is about. Not an argument, on purpose."""
    return (getattr(ctx, "thread_id", None) or "").strip()


_NO_BRAND = (
    "No brand is bound to this chat, so there is no ad account to read. "
    "Say so — do not guess a brand."
)


# ---------------------------------------------------------------------------
# get_ads_connection
# ---------------------------------------------------------------------------


async def _get_ads_connection(args: dict[str, Any], ctx: ToolContext) -> str:
    brand_id = _brand_id(ctx)
    if not brand_id:
        return tool_error(_NO_BRAND)
    status, body = await _json_call("GET", f"/api/internal/ads/connection?brandId={brand_id}")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"get_ads_connection failed ({status}): {_compact(body)}")
    connection = body.get("connection")
    return json.dumps(
        {
            "connection": connection,
            "next_step": _connection_next_step(connection),
        },
        ensure_ascii=False,
        default=str,
    )


def _connection_next_step(connection: Any) -> str:
    """What the person has to do before anything can be read or spent."""
    if not isinstance(connection, dict) or not connection.get("connected"):
        return (
            "Meta is not connected for this brand. Connecting is a browser flow "
            "in settings — you cannot do it from here. Say that and stop."
        )
    if not connection.get("ready"):
        return (
            "Connected, but no ad account is selected, so nothing can be read or "
            "spent yet. Show `adAccounts` and ask which one; then call "
            "select_ad_account with the id they pick."
        )
    return "Ready. list_ad_campaigns reads what is on the selected account."


# ---------------------------------------------------------------------------
# list_ad_campaigns
# ---------------------------------------------------------------------------

#: Why a read was refused, and what to say about it. Kay reports the reason
#: rather than an empty list, because "no campaigns" and "we cannot look" are
#: opposite answers and only one of them is about the ad account.
_REFUSAL_NEXT_STEP = {
    "not_connected": (
        "Meta is not connected for this brand, so there is nothing to read. "
        "Connecting is a browser flow in settings — say so and stop."
    ),
    "no_account_selected": (
        "Meta is connected but no ad account is selected. Call "
        "get_ads_connection, show the accounts, and ask which one to use."
    ),
    "token_unusable": (
        "The stored Meta token cannot be used (expired, revoked, or the key "
        "rotated). Tell the person to reconnect Meta in settings. Do not "
        "report this as 'no campaigns'."
    ),
}


async def _list_ad_campaigns(args: dict[str, Any], ctx: ToolContext) -> str:
    brand_id = _brand_id(ctx)
    if not brand_id:
        return tool_error(_NO_BRAND)
    status, body = await _json_call("GET", f"/api/internal/ads/campaigns?brandId={brand_id}")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"list_ad_campaigns failed ({status}): {_compact(body)}")

    if not body.get("ok"):
        reason = str(body.get("reason") or "unavailable")
        return json.dumps(
            {
                "available": False,
                "reason": reason,
                "next_step": _REFUSAL_NEXT_STEP.get(
                    reason,
                    "The ad account could not be read. Say what is missing rather "
                    "than reporting zero campaigns.",
                ),
            },
            ensure_ascii=False,
        )

    return json.dumps(
        {
            "available": True,
            "adAccountId": body.get("adAccountId"),
            "adAccountName": body.get("adAccountName"),
            "currency": body.get("currency"),
            # "dev" means no Meta app is configured, so the list is empty
            # because nothing was asked — not because the account is empty.
            "mode": body.get("mode") or "live",
            "campaigns": body.get("campaigns"),
            "next_step": (
                "Report what is running in plain numbers. Budgets are in the "
                "account currency's minor unit (cents). There is no tool here "
                "to create, pause, or change any of this."
            ),
        },
        ensure_ascii=False,
        default=str,
    )


# ---------------------------------------------------------------------------
# select_ad_account
# ---------------------------------------------------------------------------


async def _select_ad_account(args: dict[str, Any], ctx: ToolContext) -> str:
    brand_id = _brand_id(ctx)
    if not brand_id:
        return tool_error(_NO_BRAND)
    ad_account_id = str(args.get("adAccountId") or "").strip()
    if not ad_account_id:
        return tool_error(
            "`adAccountId` is required — one of the ids from get_ads_connection."
        )
    status, body = await _json_call(
        "POST",
        "/api/internal/ads/account",
        {"brandId": brand_id, "adAccountId": ad_account_id},
    )
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"select_ad_account failed ({status}): {_compact(body)}")
    return json.dumps(
        {"ok": True, "connection": body.get("connection")},
        ensure_ascii=False,
        default=str,
    )


# ---------------------------------------------------------------------------
# list_ad_pages / select_ad_page
# ---------------------------------------------------------------------------

_PAGE_NEXT = {
    "not_connected": (
        "Meta is not connected. Connecting is a browser flow in settings — "
        "say so and stop."
    ),
    "pages_not_granted": (
        "This Meta connection cannot see Pages. The person has to reconnect "
        "Meta in settings so the page permission is granted. You cannot grant "
        "it from here."
    ),
}


def _pages_next_step(body: dict[str, Any]) -> str:
    if not body.get("ok"):
        reason = str(body.get("reason") or "")
        return _PAGE_NEXT.get(
            reason,
            "The page list could not be read. Say that, and do not invent a page.",
        )
    pages = body.get("pages") if isinstance(body.get("pages"), list) else []
    if not pages:
        return (
            "This connection can see no Pages, including ones owned by a "
            "Business Manager. Logging in again does not create a Page, and "
            "neither does a checkbox in Facebook's window. If they have none, send "
            "them to https://www.facebook.com/pages/create. The Ads screen "
            "lists any Page this connection can already see, so do not invent one."
        )
    if len(pages) == 1:
        return (
            "There is one Page. Name it and call select_ad_page with its id. "
            "Do not ask them to open settings."
        )
    return (
        "Name the pages and call select_ad_page only with the id they choose. "
        "Do not pick one they did not name."
    )


async def _list_ad_pages(args: dict[str, Any], ctx: ToolContext) -> str:
    brand_id = _brand_id(ctx)
    if not brand_id:
        return tool_error(_NO_BRAND)
    status, body = await _json_call("GET", f"/api/internal/ads/pages?brandId={brand_id}")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"list_ad_pages failed ({status}): {_compact(body)}")
    return json.dumps(
        {
            "ok": bool(body.get("ok")),
            "reason": body.get("reason"),
            "pages": body.get("pages") or [],
            "pageId": body.get("pageId"),
            "pageName": body.get("pageName"),
            "next_step": _pages_next_step(body),
        },
        ensure_ascii=False,
        default=str,
    )


async def _select_ad_page(args: dict[str, Any], ctx: ToolContext) -> str:
    brand_id = _brand_id(ctx)
    if not brand_id:
        return tool_error(_NO_BRAND)
    page_id = str(args.get("pageId") or "").strip()
    if not page_id:
        return tool_error("`pageId` is required — one of the ids from list_ad_pages.")
    status, body = await _json_call(
        "POST",
        "/api/internal/ads/page",
        {"brandId": brand_id, "pageId": page_id},
    )
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"select_ad_page failed ({status}): {_compact(body)}")
    if body.get("ok") is False:
        return json.dumps(
            {
                "ok": False,
                "reason": body.get("reason"),
                "next_step": _pages_next_step(body),
            },
            ensure_ascii=False,
        )
    connection = body.get("connection") if isinstance(body.get("connection"), dict) else {}
    return json.dumps(
        {
            "ok": True,
            "pageId": connection.get("pageId"),
            "pageName": connection.get("pageName"),
            "next_step": (
                "The Page is selected. Say its name. A sales ad still needs a "
                "pixel if one is not selected; that is created in Events Manager "
                "and chosen in settings."
            ),
        },
        ensure_ascii=False,
        default=str,
    )


_register(
    name="get_ads_connection",
    toolset="ads",
    emoji="🔌",
    schema={
        "name": "get_ads_connection",
        "description": (
            "Whether this brand's Meta ads account is connected, which ad account "
            "is selected, and which ones could be. Your Environment block already "
            "has the summary — call this when it may have just changed, such as "
            "the person saying they connected Meta. `connected` without `ready` "
            "means an account still has to be picked."
        ),
        "parameters": {"type": "object", "properties": {}, "required": []},
    },
    handler=_get_ads_connection,
)

_register(
    name="list_ad_campaigns",
    toolset="ads",
    emoji="📊",
    schema={
        "name": "list_ad_campaigns",
        "description": (
            "The Meta ad campaigns on this brand's selected ad account: name, "
            "status, objective and budget. Read-only. When `available` is false, "
            "`reason` says why the account could not be read — never report that "
            "as zero campaigns."
        ),
        "parameters": {"type": "object", "properties": {}, "required": []},
    },
    handler=_list_ad_campaigns,
)

# ---------------------------------------------------------------------------
# draft_ad
# ---------------------------------------------------------------------------

#: Why an ad could not be built. Each needs a different sentence from the bot,
#: and three of the five are things only a person can fix.
_BLOCKED_NEXT_STEP = {
    "not_connected": (
        "Meta is not connected for this brand. Connecting is a browser flow in "
        "settings — say so and stop."
    ),
    "no_account_selected": (
        "Meta is connected but no ad account is selected. Show the accounts "
        "from get_ads_connection and ask which one."
    ),
    "no_page_selected": (
        "No Facebook Page is selected. Call list_ad_pages. If it returns one "
        "page, name it and call select_ad_page. If it returns several, name "
        "them and select the one the person chooses. If it returns none, they "
        "have to create the Page on Facebook — you cannot create one. If the "
        "reason is pages_not_granted, they must reconnect Meta in settings."
    ),
    "no_pixel_selected": (
        "No pixel is selected, so a sales campaign has nothing to optimise "
        "against. It is chosen in settings, after being created in Meta's "
        "Events Manager. Say that and stop."
    ),
    "token_unusable": (
        "The stored Meta token cannot be used (expired, revoked, or the key "
        "rotated). Tell the person to reconnect Meta in settings."
    ),
}


async def _draft_ad(args: dict[str, Any], ctx: ToolContext) -> str:
    brand_id = _brand_id(ctx)
    if not brand_id:
        return tool_error(_NO_BRAND)

    slug = str(args.get("slug") or "").strip()
    if not slug:
        return tool_error("`slug` is required — which shop the ad sends people to.")
    name = str(args.get("name") or "").strip()
    if not name:
        return tool_error("`name` is required — what to call this campaign.")
    headline = str(args.get("headline") or "").strip()
    if not headline:
        return tool_error("`headline` is required — the line a person reads first.")
    creative_url = str(args.get("creativeUrl") or "").strip()
    if not creative_url:
        return tool_error(
            "`creativeUrl` is required — a photo or clip from the shop's "
            "creations. Do not invent one."
        )
    try:
        budget = int(args.get("dailyBudgetMinor"))
    except (TypeError, ValueError):
        return tool_error(
            "`dailyBudgetMinor` is required, in the account currency's minor "
            "unit (cents): 2000 means $20.00 a day."
        )

    payload: dict[str, Any] = {
        "brandId": brand_id,
        "slug": slug,
        "name": name,
        "headline": headline,
        "body": str(args.get("body") or "").strip(),
        "dailyBudgetMinor": budget,
        "creativeUrl": creative_url,
    }
    for key in ("linkUrl", "objective", "callToAction"):
        value = str(args.get(key) or "").strip()
        if value:
            payload[key] = value
    countries = args.get("countries")
    if isinstance(countries, list) and countries:
        payload["countries"] = [str(c).strip().upper() for c in countries if str(c).strip()]

    status, body = await _json_call("POST", "/api/internal/ads/draft", payload)
    if status >= 400 or not isinstance(body, dict):
        raw = body.get("error") if isinstance(body, dict) else None
        error = str(_compact(str(raw))) if raw else f"draft_ad failed ({status})"
        if "development mode" in error.lower():
            next_step = (
                "Nothing was left in the ad account. Meta refuses ad creatives "
                "from an app still in Development mode. Someone with admin on "
                "the Meta app has to switch it to Live (developers.facebook.com, "
                "the app, App Mode). That is not something you or the person's "
                "ad settings can change. Say that in one or two sentences."
            )
        else:
            next_step = (
                "Meta rejected the draft. Say the error plainly and stop. Do not "
                "switch the objective to traffic, and do not invent a bid "
                "amount or a ROAS target."
            )
        return json.dumps(
            {"created": False, "error": error, "next_step": next_step},
            ensure_ascii=False,
        )

    if not body.get("ok"):
        reason = str(body.get("reason") or "unavailable")
        if reason == "no_public_link":
            brand_site = body.get("brandSite")
            return json.dumps(
                {
                    "created": False,
                    "reason": reason,
                    "tried": body.get("tried"),
                    "brandSite": brand_site,
                    "next_step": (
                        "Nothing was created. The shop only runs on this "
                        "computer, so there is no public page for the ad's "
                        "click to open. The photo is fine; this is about where "
                        "the click goes. "
                        + (
                            f"Ask whether clicks should go to {brand_site}. If "
                            "they agree, call draft_ad again with the same fields "
                            "and linkUrl set to it."
                            if brand_site
                            else "Ask for the public page clicks should go to, then "
                            "call draft_ad again with it as linkUrl."
                        )
                    ),
                },
                ensure_ascii=False,
            )
        return json.dumps(
            {
                "created": False,
                "reason": reason,
                "next_step": _BLOCKED_NEXT_STEP.get(
                    reason, "The ad could not be built. Say what is missing."
                ),
            },
            ensure_ascii=False,
        )

    return json.dumps(
        {
            "created": True,
            "draft": body.get("draft"),
            "next_step": (
                "Built and PAUSED — nothing is spending. Tell the person it is "
                "waiting in the Ads screen and that they start it there. You "
                "have no tool to start it, and saying you will is wrong."
            ),
        },
        ensure_ascii=False,
        default=str,
    )


# ---------------------------------------------------------------------------
# get_ad_insights
# ---------------------------------------------------------------------------


async def _get_ad_insights(args: dict[str, Any], ctx: ToolContext) -> str:
    brand_id = _brand_id(ctx)
    if not brand_id:
        return tool_error(_NO_BRAND)
    preset = str(args.get("datePreset") or "").strip() or "last_7d"
    status, body = await _json_call(
        "GET", f"/api/internal/ads/insights?brandId={brand_id}&datePreset={preset}"
    )
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"get_ad_insights failed ({status}): {_compact(body)}")

    if not body.get("ok"):
        reason = str(body.get("reason") or "unavailable")
        return json.dumps(
            {
                "available": False,
                "reason": reason,
                "next_step": _BLOCKED_NEXT_STEP.get(
                    reason, "Performance could not be read. Say what is missing."
                ),
            },
            ensure_ascii=False,
        )

    return json.dumps(
        {
            "available": True,
            "datePreset": preset,
            "rows": body.get("rows"),
            "next_step": (
                "Report spend and purchases in plain numbers. `spend` and "
                "`purchaseValue` are in the account currency (major units); "
                "`purchases` is Meta's attributed conversion count. If "
                "purchases are zero while spend is not, check the pixel before "
                "calling the ads a failure — an unconfigured pixel looks "
                "exactly like a shop nobody buys from."
            ),
        },
        ensure_ascii=False,
        default=str,
    )


_register(
    name="select_ad_account",
    toolset="ads",
    emoji="🎯",
    schema={
        "name": "select_ad_account",
        "description": (
            "Point this brand at one of its Meta ad accounts. Only do this when "
            "the person names the account — it decides where future spend would "
            "go. Ids come from get_ads_connection (`act_...` form). This does not "
            "connect Meta; that is a browser flow in settings."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "adAccountId": {
                    "type": "string",
                    "description": "One of `adAccounts[].id` from get_ads_connection.",
                }
            },
            "required": ["adAccountId"],
        },
    },
    handler=_select_ad_account,
)

_register(
    name="list_ad_pages",
    toolset="ads",
    emoji="📄",
    schema={
        "name": "list_ad_pages",
        "description": (
            "The Facebook Pages this brand can run ads as. Call this when no "
            "Page is selected. You cannot create a Page. One result: select it. "
            "Several: name them and wait for which. None: they create it on "
            "Facebook. pages_not_granted: they reconnect Meta in settings."
        ),
        "parameters": {"type": "object", "properties": {}, "required": []},
    },
    handler=_list_ad_pages,
)

_register(
    name="select_ad_page",
    toolset="ads",
    emoji="📄",
    schema={
        "name": "select_ad_page",
        "description": (
            "Point this brand's ads at one Facebook Page, by an id from "
            "list_ad_pages. This does not spend money. Do not invent an id. "
            "When there is only one page, select it. When there are several, "
            "select only the one the person named."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "pageId": {
                    "type": "string",
                    "description": "A page id returned by list_ad_pages.",
                },
            },
            "required": ["pageId"],
        },
    },
    handler=_select_ad_page,
)

_register(
    name="draft_ad",
    toolset="ads",
    emoji="🧱",
    schema={
        "name": "draft_ad",
        "description": (
            "Build a Meta ad from a photo or clip the shop already has. "
            "Creates the campaign, ad set, creative and ad in one go, all "
            "PAUSED — nothing spends until a person starts it in the Ads "
            "screen, and you have no tool that starts it. Use a `creativeUrl` "
            "the shop actually has (from its creations or uploads); never "
            "invent one. When `created` is false, `reason` says what a person "
            "has to set up first."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {
                    "type": "string",
                    "description": "The shop the ad sends people to, and whose photos it uses.",
                },
                "name": {"type": "string", "description": "Campaign name, for the operator."},
                "headline": {
                    "type": "string",
                    "description": "The short line a person reads first. English for a US audience.",
                },
                "body": {"type": "string", "description": "The body copy under the headline."},
                "dailyBudgetMinor": {
                    "type": "integer",
                    "description": (
                        "Daily budget in the AD ACCOUNT's currency, minor unit: "
                        "2000 = $20.00 on a USD account. Never pass whole "
                        "dollars, and never convert from a currency the person "
                        "named — if they said an amount in another currency, "
                        "ask for it in the account's currency instead. A "
                        "guessed exchange rate here overspends by multiples."
                    ),
                },
                "creativeUrl": {
                    "type": "string",
                    "description": "URL of a photo or clip the shop has (a creation or upload).",
                },
                "linkUrl": {
                    "type": "string",
                    "description": (
                        "Where the click goes, a public https page. Defaults to "
                        "the shop's own page when that is public."
                    ),
                },
                "objective": {
                    "type": "string",
                    "enum": ["OUTCOME_SALES", "OUTCOME_TRAFFIC"],
                    "description": "Sales needs a pixel; traffic does not. Defaults to sales.",
                },
                "countries": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Two-letter country codes. Defaults to US.",
                },
                "callToAction": {
                    "type": "string",
                    "description": "Button, e.g. SHOP_NOW or LEARN_MORE. Defaults to SHOP_NOW.",
                },
            },
            "required": ["slug", "name", "headline", "dailyBudgetMinor", "creativeUrl"],
        },
    },
    handler=_draft_ad,
)

_register(
    name="get_ad_insights",
    toolset="ads",
    emoji="📈",
    schema={
        "name": "get_ad_insights",
        "description": (
            "What the money bought, per campaign: spend, impressions, clicks, "
            "attributed purchases and their value. Read-only. Zero purchases "
            "against real spend can mean the ads are not working OR that no "
            "pixel is reporting — check which before saying either."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "datePreset": {
                    "type": "string",
                    "description": "Meta window: today, yesterday, last_7d, last_30d. Default last_7d.",
                }
            },
            "required": [],
        },
    },
    handler=_get_ad_insights,
)
