"""creator-ops tools — the campaign board, and thin adapters over Kay's ops routes.

Every tool is an HTTP call to Kay (``KAY_WEB_URL``, ``/api/internal/...``)
carrying ``x-kay-internal-token``, the same pattern the inbox and logistics
tools use. The board derivation (`deriveCreatorOps` + `deriveTurn`) lives in
the web app in TypeScript; nothing here recomputes lifecycle state, so the
chat and the screen always name the same people in the same columns.

Two rules hold across the whole set:

- **Reads are free; writes are drafts.** ``create_draft`` (inbox toolset),
  ``reminder_schedule``, ``deal_update``, ``requirements_verify`` and
  ``content_request_changes`` write to our tables. Nothing here sends an
  email, pays anyone, selects a candidate, approves content, or creates a
  shipment — those are a person's buttons on the board.
- **The bound campaign is the default.** ``ctx.campaign_id`` is what the
  chat threads on; an explicit ``campaignId`` argument overrides it only when
  the user named another campaign.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
from typing import Any, Optional
from urllib.parse import quote

import aiohttp

from ascent.kay_http import kay_headers
from ascent.tools.registry import ToolContext, tool_error

logger = logging.getLogger("ascent.creator_ops_tools")

_TOOLS: list[dict] = []
TOOLSET = "creator_ops"

_READ_TIMEOUT_S = 60
_WRITE_TIMEOUT_S = 300  # drafting a batch calls the LLM per creator
# The creator lookup route caps one HTTP body. A longer list is paged inside
# this tool call, so the chat never has to stop and ask again.
_LOOKUP_BATCH = 200


def _register(**kwargs):
    kwargs.setdefault("toolset", TOOLSET)
    _TOOLS.append(kwargs)


# ---------------------------------------------------------------------------
# HTTP plumbing
# ---------------------------------------------------------------------------


def _kay_base() -> str:
    raw = (os.environ.get("KAY_WEB_URL") or "").strip().rstrip("/")
    if raw:
        return raw
    if os.environ.get("RAILWAY_ENVIRONMENT") or os.environ.get("RAILWAY_ENVIRONMENT_NAME"):
        raise RuntimeError("KAY_WEB_URL is not set; refusing to call localhost from Railway")
    return "http://localhost:3000"


def _headers() -> dict[str, str]:
    return kay_headers()


_QUOTE_SPLIT = re.compile(
    r"\n\s*(On .+wrote:|-{2,}\s*Original Message|_{5,})",
    re.IGNORECASE,
)


def _creator_written(body: Any) -> str:
    """Same cut as the board: drop the Gmail quote, keep the new line."""
    text = body if isinstance(body, str) else ""
    if not text:
        return ""
    head = _QUOTE_SPLIT.split(text, maxsplit=1)[0]
    return "\n".join(line for line in head.splitlines() if not line.lstrip().startswith(">")).strip()


def _compact(value: Any, limit: int = 400) -> Any:
    if isinstance(value, str) and len(value) > limit:
        return value[: limit - 1] + "…"
    if isinstance(value, dict):
        text = json.dumps(value, ensure_ascii=False, default=str)
        return text if len(text) <= limit else text[: limit - 1] + "…"
    return value


async def _json_call(
    method: str,
    path: str,
    payload: Optional[dict[str, Any]] = None,
    *,
    timeout_s: int = _READ_TIMEOUT_S,
) -> tuple[int, Any]:
    url = f"{_kay_base()}{path}"
    timeout = aiohttp.ClientTimeout(total=timeout_s)
    async with aiohttp.ClientSession(timeout=timeout) as session:
        async with session.request(method, url, json=payload, headers=_headers()) as res:
            try:
                body = await res.json(content_type=None)
            except Exception:  # noqa: BLE001 - HTML error page, empty body
                body = {"error": (await res.text())[:200]}
            return res.status, body


def _dump(payload: Any) -> str:
    return json.dumps(payload, ensure_ascii=False, default=str)


def _campaign_id(args: dict[str, Any], ctx: ToolContext) -> str:
    explicit = str(args.get("campaignId") or "").strip()
    if explicit:
        return explicit
    return (ctx.campaign_id or "").strip()


def _need_campaign(args: dict[str, Any], ctx: ToolContext) -> tuple[str, Optional[str]]:
    cid = _campaign_id(args, ctx)
    if not cid:
        return "", tool_error("No campaign bound to this chat and no `campaignId` given.")
    return cid, None


_CAMPAIGN_ARG = {
    "type": "string",
    "description": "Campaign id. Defaults to the campaign bound to this chat.",
}

# The board's own two vocabularies, copied verbatim. They stay in English
# inside a Korean sentence on purpose: these are the campaign's fixed terms,
# and the screen prints exactly these words — translating them here would
# have Kaya name a chip the user cannot find.
_STATUS_LABEL = {
    "not_contacted": "Long list",
    "awaiting_reply": "Awaiting reply",
    "accepted": "Accepted",
    "shipped": "Shipped",
    "delivered": "Delivered",
    "posted": "Posted",
    "completed": "Completed",
    "closed": "Closed",
}
_ACTION_LABEL = {
    "select": "Creator selection",
    "send_outreach": "Outreach to send",
    "review_reply": "Emails to review",
    "ship": "Ready to ship",
    "confirm_post": "Post check",
    "approve_payment": "Payment approval",
}
_ACTION_ORDER = ("select", "send_outreach", "review_reply", "ship", "confirm_post", "approve_payment")
_TURN_LABEL = {"user": "내 차례", "them": "기다림", "done": "완료"}


def _board_summary(board: dict[str, Any]) -> str:
    """`내 차례 7 · 기다림 11 · 완료 4 · 발송 대기 85 — Outreach to send 2 · Emails to review 1`.

    ``queued`` and ``drafting`` have to be in here. Both are creators who are
    deliberately not board rows — one has mail approved and waiting on the send
    worker, the other is having that mail written. Left out of the summary, a
    campaign with eighty people still to reach reads as one with nothing left
    to do.
    """
    by_turn = board.get("byTurn") or {}
    counts = board.get("actionCounts") or {}
    labels = dict(_ACTION_LABEL)
    review = board.get("reviewLabel")
    if isinstance(review, str) and review.strip():
        labels["review_reply"] = review.strip()
    head = " · ".join(f"{_TURN_LABEL[t]} {int(by_turn.get(t) or 0)}" for t in ("user", "them", "done"))
    queued = int(board.get("queued") or 0)
    if queued:
        head += f" · 발송 대기 {queued}"
    drafting = int(board.get("drafting") or 0)
    if drafting:
        head += f" · 초안 쓰는 중 {drafting}"
    sends = board.get("sendsToday") or {}
    sent = int(sends.get("total") or 0)
    first = int(sends.get("firstTouch") or 0)
    replies = int(sends.get("replies") or 0)
    limit = int(sends.get("firstTouchLimit") or 15)
    head += f" · 오늘 발송 {sent} (첫 메일 {first}/{limit}"
    if replies:
        head += f" · 답장 {replies}"
    head += ")"
    people = board.get("people") or []
    drafted_reviews = sum(1 for p in people if p.get("action") == "review_reply" and p.get("drafted"))
    needed_replies = sum(1 for p in people if p.get("action") == "review_reply" and not p.get("drafted"))
    open_actions = []
    for action in _ACTION_ORDER:
        if action == "review_reply" and people and not (isinstance(review, str) and review.strip()):
            if needed_replies:
                open_actions.append(f"Reply needed {needed_replies}")
            if drafted_reviews:
                open_actions.append(f"{labels[action]} {drafted_reviews}")
            continue
        if int(counts.get(action) or 0) > 0:
            open_actions.append(f"{labels[action]} {int(counts.get(action) or 0)}")
    return head + (" — " + " · ".join(open_actions) if open_actions else "")


def _board_next_step(board: dict[str, Any], summary: str, queued: int) -> str:
    """What Kaya should do after reading the board.

    Outreach to send is a person clicking Approve. Telling the model it is
    the most urgent decision made it end the turn.
    """
    user_count = int((board.get("byTurn") or {}).get("user") or 0)
    stage = str(board.get("campaignStage") or "")
    if stage not in ("", "draft", "recruiting"):
        return (
            "Draft first. For every person whose action is review_reply and who "
            "has no waiting draft, call creator_get and create_draft with an "
            "instruction. Reply needed is not a finished draft. Do not end the "
            "turn after reading the board. "
            f"After those drafts are written, say in one line: {summary}. "
            "If asked how many emails went out, the number is 오늘 발송 — say it. "
            "Never say you cannot see it. Do not paste the list. "
            "Outreach to send is the user's button, not yours — never skip work or "
            "end the turn because those rows exist. This board already includes "
            "replies Gmail push has written. create_draft only for a fresh "
            "inbound with no reply draft."
        )
    if user_count:
        return (
            f"Say in one line: {summary}. Do not paste the list into chat — the board "
            "shows it. If something is on the user's side, name the single most "
            "urgent decision."
        )
    if queued:
        return (
            f"Say in one line: {summary}. Nothing needs a decision right now; {queued} "
            "approved emails are waiting on the send worker and go out as the day's "
            "quota allows."
        )
    return f"Say in one line: {summary}. Nothing is waiting on the user right now."


# ---------------------------------------------------------------------------
# campaign_board_get
# ---------------------------------------------------------------------------


async def _campaign_board_get(args: dict[str, Any], ctx: ToolContext) -> str:
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    status, body = await _json_call("GET", f"/api/internal/campaigns/{quote(cid)}/board")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"campaign_board_get failed ({status}): {_compact(body)}")

    turn_filter = str(args.get("turn") or "").strip()
    status_filter = str(args.get("status") or "").strip()
    if status_filter and status_filter not in _STATUS_LABEL:
        return tool_error(
            f"`status` must be one of {', '.join(_STATUS_LABEL)}. "
            "Shipped is the database column, not a carrier lookup."
        )
    people = body.get("people") or []
    if turn_filter in ("user", "them", "done"):
        people = [p for p in people if p.get("turn") == turn_filter]
    if status_filter:
        people = [p for p in people if p.get("status") == status_filter]

    summary = _board_summary(body)
    queued = int(body.get("queued") or 0)
    # A column list is handles. The rest of the board — emails, send totals,
    # every other person — is what made the model scan hundreds of rows to
    # answer "who is in Shipped".
    if status_filter:
        label = _STATUS_LABEL[status_filter]
        return _dump(
            {
                "campaignId": body.get("campaignId"),
                "status": status_filter,
                "statusLabel": label,
                "count": len(people),
                "handles": [p.get("handle") for p in people if p.get("handle")],
                "next_step": (
                    f"{len(people)} people are in {label}. Name these handles. "
                    "This is the database column. Do not call track_shipments."
                ),
            }
        )
    next_step = _board_next_step(body, summary, queued)
    return _dump(
        {
            "campaignId": body.get("campaignId"),
            "campaignStage": body.get("campaignStage"),
            "updatedAt": body.get("updatedAt"),
            "summary": summary,
            "byTurn": body.get("byTurn"),
            # Where everyone stands, and separately what is owed. A person can
            # be Awaiting reply with nothing for us to do, or Accepted with a parcel to
            # send — one number cannot say both.
            "statusCounts": body.get("statusCounts"),
            "actionCounts": body.get("actionCounts"),
            # Approved and waiting on the send worker. Not a board row: the
            # email exists and nobody has a decision left to take on it.
            "queued": queued,
            # Approved replies, which skip the quota and leave within seconds.
            "immediateQueue": body.get("immediateQueue"),
            # Selected, email being written. Gone by the next cycle.
            "drafting": body.get("drafting"),
            "sendsToday": body.get("sendsToday"),
            "sentHistory": body.get("sentHistory"),
            "people": [
                {
                    "id": p.get("id"),
                    "kind": p.get("kind"),
                    "handle": p.get("handle"),
                    "status": p.get("status"),
                    "statusLabel": _STATUS_LABEL.get(str(p.get("status")), p.get("status")),
                    "action": p.get("action"),
                    "actionLabel": (
                        "Reply needed" if p.get("action") == "review_reply" and not p.get("drafted")
                        else _ACTION_LABEL.get(str(p.get("action"))) if p.get("action") else None
                    ),
                    "drafted": bool(p.get("drafted")),
                    "turn": p.get("turn"),
                    "since": p.get("since"),
                    "next": p.get("next"),
                    "meta": p.get("meta"),
                    "email": p.get("email"),
                    "alert": bool(p.get("alert")),
                }
                for p in people
            ],
            "next_step": next_step,
        }
    )


_register(
    name="campaign_board_get",
    emoji="🗂️",
    schema={
        "name": "campaign_board_get",
        "description": (
            "The campaign board: every creator on this campaign with the column "
            "they sit in and whose move it is (user / them / done). Rows come "
            "from the database. A list of who is in a column — Shipped, "
            "Delivered, Posted — is this tool with `status`. That call returns "
            "only the handles in that column. Name them. Do not call "
            "track_shipments for that list; that tool asks a carrier whether a "
            "parcel arrived. Without `status`, reply with the one-line summary, "
            "not the whole board."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "campaignId": _CAMPAIGN_ARG,
                "turn": {
                    "type": "string",
                    "enum": ["user", "them", "done"],
                    "description": "Only rows on this side of the board.",
                },
                "status": {
                    "type": "string",
                    "enum": list(_STATUS_LABEL),
                    "description": (
                        "Only people in this column. shipped is who the board "
                        "already counts as Shipped. Not a carrier lookup."
                    ),
                },
            },
            "required": [],
        },
    },
    handler=_campaign_board_get,
)


# ---------------------------------------------------------------------------
# creator_get
# ---------------------------------------------------------------------------


async def _creator_get(args: dict[str, Any], ctx: ToolContext) -> str:
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    who = str(args.get("creator") or args.get("ciId") or args.get("handle") or "").strip()
    if not who:
        return tool_error("`creator` is required — a handle, campaign influencer id, or candidate id.")
    status, body = await _json_call(
        "GET", f"/api/internal/campaigns/{quote(cid)}/creators/{quote(who, safe='')}"
    )
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"creator_get failed ({status}): {_compact(body)}")

    person = body.get("person") or {}
    thread = body.get("thread") or []
    return _dump(
        {
            "person": person,
            # Where a send would go. The chat should be able to answer "who does
            # this actually email" without the user opening the screen.
            "email": body.get("email"),
            "status": body.get("status"),
            "statusDetail": body.get("statusDetail"),
            "ciId": (body.get("ci") or {}).get("id"),
            "influencer": (body.get("ci") or {}).get("influencer"),
            "candidate": body.get("candidate"),
            "thread": [
                {
                    "direction": m.get("direction"),
                    "at": m.get("receivedAt"),
                    "subject": m.get("subject"),
                    "body": _compact(_creator_written(m.get("bodyText")) or m.get("bodyText"), 600),
                }
                for m in thread[-8:]
            ],
            "pendingDraft": (
                {
                    "id": (body.get("pendingDraft") or {}).get("id"),
                    "subject": (body.get("pendingDraft") or {}).get("subject"),
                    "body": _compact((body.get("pendingDraft") or {}).get("body"), 800),
                    "uiGroup": (body.get("pendingDraft") or {}).get("uiGroup"),
                }
                if body.get("pendingDraft")
                else None
            ),
            "deal": body.get("deal"),
            "requirements": body.get("requirements"),
            "shipment": body.get("shipment"),
            "posts": body.get("posts"),
            "payment": body.get("payment"),
            "next_step": (
                f"This person is at {_STATUS_LABEL.get(str(person.get('status')), '?')}"
                + (
                    f", and we owe them {_ACTION_LABEL[str(person.get('action'))]}"
                    if person.get("action") in _ACTION_LABEL
                    else ""
                )
                + f" ({_TURN_LABEL.get(str(person.get('turn')), '?')}). "
                + (
                    "It is the user's move: say what the decision is in one line."
                    if person.get("turn") == "user"
                    else "It is the creator's move: say what we are waiting for; do not invent a reply."
                )
            ),
        }
    )


_register(
    name="creator_get",
    emoji="👤",
    schema={
        "name": "creator_get",
        "description": (
            "Everything about one creator on the campaign: their board row, the "
            "email thread, the waiting draft, deal facts, requirements, shipment, "
            "content posts, payment. Read this before drafting to them or "
            "answering a question about them."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "creator": {
                    "type": "string",
                    "description": "Handle (with or without @), campaign influencer id, or candidate id.",
                },
                "campaignId": _CAMPAIGN_ARG,
            },
            "required": ["creator"],
        },
    },
    handler=_creator_get,
)


# ---------------------------------------------------------------------------
# creators_get
# ---------------------------------------------------------------------------


async def _creators_get(args: dict[str, Any], ctx: ToolContext) -> str:
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    raw = args.get("creators")
    if isinstance(raw, str):
        creators = [part.strip() for part in raw.split(",") if part.strip()]
    elif isinstance(raw, list):
        creators = [str(part).strip() for part in raw if str(part).strip()]
    else:
        creators = []
    if not creators:
        return tool_error("`creators` must list handles or names.")
    found: list[Any] = []
    for start in range(0, len(creators), _LOOKUP_BATCH):
        batch = creators[start : start + _LOOKUP_BATCH]
        status, body = await _json_call(
            "POST",
            f"/api/internal/campaigns/{quote(cid)}/creators/lookup",
            {"creators": batch},
        )
        if status >= 400 or not isinstance(body, dict):
            return tool_error(f"creators_get failed ({status}): {_compact(body)}")
        rows = body.get("creators")
        if isinstance(rows, list):
            found.extend(rows)
    return _dump({"creators": found})


_register(
    name="creators_get",
    emoji="👥",
    schema={
        "name": "creators_get",
        "description": (
            "Look up every creator on this campaign that you were given, before "
            "writing each of them an email. Pass the whole list in one call. "
            "Returns each person's thread summary, whether a Gmail thread already "
            "exists, and the id of a draft already waiting. Someone who is not on "
            "the campaign comes back as not found."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "creators": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Handles or names, with or without @.",
                },
                "campaignId": _CAMPAIGN_ARG,
            },
            "required": ["creators"],
        },
    },
    handler=_creators_get,
)


# ---------------------------------------------------------------------------
# board_stale_list
# ---------------------------------------------------------------------------


async def _board_stale_list(args: dict[str, Any], ctx: ToolContext) -> str:
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    try:
        days = int(args.get("days") or 5)
    except (TypeError, ValueError):
        return tool_error("`days` must be a number.")
    status, body = await _json_call(
        "GET", f"/api/internal/campaigns/{quote(cid)}/board?staleDays={days}"
    )
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"board_stale_list failed ({status}): {_compact(body)}")
    people = body.get("people") or []
    return _dump(
        {
            "days": days,
            "count": len(people),
            "people": [
                {
                    "id": p.get("id"),
                    "handle": p.get("handle"),
                    "status": p.get("status"),
                    "statusLabel": _STATUS_LABEL.get(str(p.get("status")), p.get("status")),
                    "since": p.get("since"),
                    "next": p.get("next"),
                }
                for p in people
            ],
            "next_step": (
                "Silence is not a reason to write. Do not create_draft a chase and do not "
                "reminder_schedule a follow_up. Wait for them, or for a real inbound."
                if people
                else "Nobody has waited that long. Nothing to nudge."
            ),
        }
    )


_register(
    name="board_stale_list",
    emoji="⏳",
    schema={
        "name": "board_stale_list",
        "description": (
            "Rows whose turn is the creator's and who have waited at least N days "
            "(default 5): silent outreach, late content, unposted approvals. The "
            "list a reminder pass starts from."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "days": {"type": "integer", "minimum": 0, "description": "Minimum days waiting. Default 5."},
                "campaignId": _CAMPAIGN_ARG,
            },
            "required": [],
        },
    },
    handler=_board_stale_list,
)


# ---------------------------------------------------------------------------
# candidate_explain
# ---------------------------------------------------------------------------


async def _candidate_explain(args: dict[str, Any], ctx: ToolContext) -> str:
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    who = str(args.get("handle") or args.get("creator") or "").strip()
    if not who:
        return tool_error("`handle` is required.")
    status, body = await _json_call(
        "GET", f"/api/internal/campaigns/{quote(cid)}/creators/{quote(who, safe='')}"
    )
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"candidate_explain failed ({status}): {_compact(body)}")

    candidate = body.get("candidate")
    influencer = (body.get("ci") or {}).get("influencer") or {}
    person = body.get("person") or {}

    if candidate:
        source = str(candidate.get("source") or "")
        found_by = candidate.get("comboLabel") or (source.split(":", 1)[1] if ":" in source else source)
        facts = {
            "handle": candidate.get("handle"),
            "platform": candidate.get("platform"),
            "followers": candidate.get("followers"),
            "engagementRate": candidate.get("engagementRate"),
            "tier": person.get("tier"),
            "metro": person.get("metro") or candidate.get("city") or candidate.get("metro"),
            "tags": candidate.get("tags"),
            "foundBy": found_by,
            "hasEmail": bool(body.get("email")) or candidate.get("emailStatus") == "found",
            "swipe": candidate.get("swipe"),
        }
    else:
        facts = {
            "handle": influencer.get("handle"),
            "platform": influencer.get("platform"),
            "followers": influencer.get("followers"),
            "engagementRate": influencer.get("engagementRate"),
            "tier": person.get("tier"),
            "metro": person.get("metro"),
            "tags": influencer.get("niche"),
            "foundBy": None,
            "hasEmail": bool(influencer.get("email")),
            "swipe": None,
        }

    return _dump(
        {
            "facts": facts,
            "next_step": (
                "Explain in two sentences why this person fits: name the keyword that "
                "found them (`foundBy`), the tier against the brief's budget, and the "
                "market. If a fact is missing, say it is unknown — do not invent views "
                "or content details the data does not carry."
            ),
        }
    )


# ---------------------------------------------------------------------------
# Ops adapters — each one is a Kay route with an internal identity. The
# Python side only names the action and shapes the reply.
# ---------------------------------------------------------------------------


async def _ops(
    method: str,
    cid: str,
    action: str,
    payload: Optional[dict[str, Any]] = None,
    *,
    timeout_s: int = _READ_TIMEOUT_S,
) -> tuple[int, Any]:
    return await _json_call(
        method,
        f"/api/internal/campaigns/{quote(cid)}/ops/{action}",
        payload,
        timeout_s=timeout_s,
    )


def _ci_arg(args: dict[str, Any]) -> str:
    return str(args.get("ciId") or args.get("campaignInfluencerId") or "").strip()


_CI_ARG = {
    "type": "string",
    "description": "Campaign influencer id (from campaign_board_get / creator_get).",
}


# -- outreach_start ----------------------------------------------------------


async def _outreach_start(args: dict[str, Any], ctx: ToolContext) -> str:
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    status, body = await _ops("POST", cid, "outreach/start", timeout_s=_WRITE_TIMEOUT_S)
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"outreach_start failed ({status}): {_compact(body)}")
    return _dump(
        {
            "promoted": body.get("promoted"),
            "added": body.get("added"),
            "withoutEmail": body.get("withoutEmail"),
            "drafted": body.get("drafted"),
            "batchSize": body.get("batchSize"),
            "next_step": (
                f"{body.get('drafted', 0)} first-touch drafts are waiting for approval on the board. "
                "Nothing was sent. Tell the user in one line and stop."
            ),
        }
    )


_register(
    name="outreach_start",
    emoji="🚀",
    schema={
        "name": "outreach_start",
        "description": (
            "Start the campaign: promote the selected candidates onto the campaign, "
            "move it out of recruiting, and stage the first batch of email drafts. "
            "Sends nothing — every draft waits for a person. Call only when the "
            "user says to start the campaign and the board's selection target is "
            "met; refused otherwise."
        ),
        "parameters": {"type": "object", "properties": {"campaignId": _CAMPAIGN_ARG}, "required": []},
    },
    handler=_outreach_start,
)


# -- outreach_next_batch -----------------------------------------------------


async def _outreach_next_batch(args: dict[str, Any], ctx: ToolContext) -> str:
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    status, body = await _ops("POST", cid, "outreach/next-batch", timeout_s=_WRITE_TIMEOUT_S)
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"outreach_next_batch failed ({status}): {_compact(body)}")
    return _dump(
        {
            "drafted": body.get("drafted"),
            "batchSize": body.get("batchSize"),
            "next_step": (
                f"{body.get('drafted', 0)} new drafts (replies first, then cold) are on the board "
                "waiting for approval. Nothing was sent."
            ),
        }
    )


_register(
    name="outreach_next_batch",
    emoji="✉️",
    schema={
        "name": "outreach_next_batch",
        "description": (
            "Pull replies from Gmail, then stage the next batch of drafts — answers "
            "to people who wrote back first, then cold first-touch for untouched "
            "creators, up to what the mailboxes can send today. Sends nothing. "
            "The usual move when the user asks for 'next drafts' or on a scheduled turn."
        ),
        "parameters": {"type": "object", "properties": {"campaignId": _CAMPAIGN_ARG}, "required": []},
    },
    handler=_outreach_next_batch,
)


# -- outreach_pulse_get ------------------------------------------------------


async def _outreach_pulse_get(args: dict[str, Any], ctx: ToolContext) -> str:
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    status, body = await _ops("GET", cid, "outreach/pulse")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"outreach_pulse_get failed ({status}): {_compact(body)}")
    counts = body.get("counts") or {}
    inbound = body.get("inbound") or []
    sent = body.get("sent") or []
    awaiting = body.get("awaitingReply") or []
    names_in = ", ".join(str(m.get("handle") or "") for m in inbound if m.get("handle")) or "없음"
    names_out = ", ".join(str(m.get("handle") or "") for m in sent if m.get("handle")) or "없음"
    names_wait = ", ".join(str(m.get("handle") or "") for m in awaiting if m.get("handle")) or "없음"
    return _dump(
        {
            "counts": counts,
            "sent": sent,
            "inbound": inbound,
            "awaitingReply": awaiting,
            "pendingDrafts": body.get("pendingDrafts"),
            "next_step": (
                f"오늘 보낸 메일 {int(counts.get('sent') or 0)}통 "
                f"(첫 메일 {int(counts.get('firstTouch') or 0)}, "
                f"답장 발송 {int(counts.get('repliesSent') or 0)}). "
                f"우리 DB에 들어온 답장 {int(counts.get('inbound') or 0)}통 — {names_in}. "
                f"보냈는데 아직 답장 없는 사람 {int(counts.get('awaitingReply') or 0)}명 — {names_wait}. "
                f"우리가 보낸 사람: {names_out}. "
                "These counts are the database. Gmail push writes a reply when "
                "it arrives. "
                "Answer the user's question from these names and counts. "
                "Never say names are hidden or that you cannot see them. "
                "Do not offer to draft unless they asked."
            ),
        }
    )


_register(
    name="outreach_pulse_get",
    emoji="📡",
    schema={
        "name": "outreach_pulse_get",
        "description": (
            "Who we emailed and who wrote back in the last 24 hours, with "
            "handles, counts, and a one-line read of each reply (accepted / "
            "question / counter). Use this for any how-many / who / what-"
            "came-in question. Do not guess from the board summary."
        ),
        "parameters": {"type": "object", "properties": {"campaignId": _CAMPAIGN_ARG}, "required": []},
    },
    handler=_outreach_pulse_get,
)


# -- outreach_capacity_get ---------------------------------------------------


async def _outreach_capacity_get(args: dict[str, Any], ctx: ToolContext) -> str:
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    status, body = await _ops("GET", cid, "outreach/capacity")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"outreach_capacity_get failed ({status}): {_compact(body)}")
    remaining = int(body.get("remainingToday") or 0)
    queued = int(body.get("queuedFirstTouch") or 0)
    sent = int(body.get("firstTouchSentToday") or 0)
    return _dump(
        {
            "mailboxes": body.get("mailboxes"),
            "dailyLimitPerMailbox": body.get("dailyLimitPerMailbox"),
            "remainingToday": remaining,
            "queuedFirstTouch": queued,
            "firstTouchSentToday": sent,
            "next_step": (
                f"오늘 첫 메일 {sent}통 보냄. 한도 {body.get('dailyLimitPerMailbox', 15)}통, "
                f"오늘 더 나갈 수 있는 수 {remaining}. 발송 대기 {queued}. "
                "Drafts do not spend the day — only sent and queued mail does. "
                "Asked how many went out? Lead with the sent number. "
                "Do not infer sent from remaining."
            ),
        }
    )


_register(
    name="outreach_capacity_get",
    emoji="📮",
    schema={
        "name": "outreach_capacity_get",
        "description": (
            "Today's send count and leftover first-touch slots (15 cold "
            "sends per mailbox). Use this when asked how many emails went "
            "out today. Replies do not use the 15."
        ),
        "parameters": {"type": "object", "properties": {"campaignId": _CAMPAIGN_ARG}, "required": []},
    },
    handler=_outreach_capacity_get,
)


# -- deal_get / deal_update --------------------------------------------------


async def _deal_get(args: dict[str, Any], ctx: ToolContext) -> str:
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    ci = _ci_arg(args)
    if not ci:
        status, body = await _ops("GET", cid, "deals")
        if status >= 400 or not isinstance(body, dict):
            return tool_error(f"deal_get failed ({status}): {_compact(body)}")
        return _dump({"deals": body.get("deals")})
    status, body = await _ops("GET", cid, f"deal/{quote(ci, safe='')}")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"deal_get failed ({status}): {_compact(body)}")
    return _dump({"ciId": ci, "deal": body.get("deal")})


_register(
    name="deal_get",
    emoji="🤝",
    schema={
        "name": "deal_get",
        "description": (
            "Deal facts — agreement status, offered and negotiated compensation, "
            "form sent/completed, timeline. One creator with `ciId`, or every "
            "creator on the campaign without it."
        ),
        "parameters": {
            "type": "object",
            "properties": {"ciId": _CI_ARG, "campaignId": _CAMPAIGN_ARG},
            "required": [],
        },
    },
    handler=_deal_get,
)


_DEAL_FIELDS = (
    "agreementStatus",
    "offeredCompensation",
    "negotiatedCompensation",
    "formUrl",
    "formSentAt",
    "formCompletedAt",
    "timelineOk",
    "timelineNote",
    "callScheduledAt",
)


async def _deal_update(args: dict[str, Any], ctx: ToolContext) -> str:
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    ci = _ci_arg(args)
    if not ci:
        return tool_error("`ciId` is required.")
    patch = {k: args[k] for k in _DEAL_FIELDS if k in args}
    if not patch:
        return tool_error("Nothing to record — pass at least one deal field.")
    status, body = await _ops("PATCH", cid, f"deal/{quote(ci, safe='')}", patch)
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"deal_update failed ({status}): {_compact(body)}")
    return _dump(
        {
            "ciId": ci,
            "deal": body.get("deal"),
            "next_step": "Recorded. Say what changed in one line; the board row moves on its own.",
        }
    )


_register(
    name="deal_update",
    emoji="📝",
    schema={
        "name": "deal_update",
        "description": (
            "Record a deal fact the user confirmed, or a yes the creator wrote "
            "(signed up, I'm in, I accept). Bookkeeping, not an offer: never set "
            "a fee the user did not state, and never invent a yes they did not write."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "ciId": _CI_ARG,
                "agreementStatus": {
                    "type": "string",
                    "enum": ["none", "negotiating", "agreed", "declined", "unsubscribed"],
                },
                "offeredCompensation": {"description": "What we offered (number or short text)."},
                "negotiatedCompensation": {"description": "What was agreed (number or short text)."},
                "formUrl": {"type": "string"},
                "formSentAt": {"type": "string", "description": "ISO timestamp."},
                "formCompletedAt": {"type": "string", "description": "ISO timestamp."},
                "timelineOk": {"type": "boolean"},
                "timelineNote": {"type": "string"},
                "callScheduledAt": {"type": "string", "description": "ISO timestamp."},
                "campaignId": _CAMPAIGN_ARG,
            },
            "required": ["ciId"],
        },
    },
    handler=_deal_update,
)


# -- requirements_get / requirements_verify / request_info -------------------


async def _requirements_get(args: dict[str, Any], ctx: ToolContext) -> str:
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    status, body = await _ops("GET", cid, "requirements")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"requirements_get failed ({status}): {_compact(body)}")
    rows = body.get("requirements") or []
    ci = _ci_arg(args)
    if ci:
        rows = [r for r in rows if r.get("campaignInfluencerId") == ci]
    return _dump({"requirements": rows})


_register(
    name="requirements_get",
    emoji="📋",
    schema={
        "name": "requirements_get",
        "description": (
            "The signup checklist per creator — form, address, agreement, payout, tax — "
            "each missing / submitted / verified. One creator with `ciId` or all."
        ),
        "parameters": {
            "type": "object",
            "properties": {"ciId": _CI_ARG, "campaignId": _CAMPAIGN_ARG},
            "required": [],
        },
    },
    handler=_requirements_get,
)


async def _requirements_verify(args: dict[str, Any], ctx: ToolContext) -> str:
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    ci = _ci_arg(args)
    key = str(args.get("key") or "").strip()
    status_value = str(args.get("status") or "verified").strip()
    if not ci or not key:
        return tool_error("`ciId` and `key` are required.")
    if status_value not in ("missing", "submitted", "verified"):
        return tool_error("`status` must be missing, submitted or verified.")
    status, body = await _ops(
        "PATCH", cid, f"requirements/{quote(ci, safe='')}", {"key": key, "status": status_value}
    )
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"requirements_verify failed ({status}): {_compact(body)}")
    return _dump({"ciId": ci, "items": body.get("items")})


_register(
    name="requirements_verify",
    emoji="☑️",
    schema={
        "name": "requirements_verify",
        "description": (
            "Set one checklist item's status for a creator. Use `verified` only when "
            "the user confirmed the information is good; `submitted` when it arrived "
            "and still needs a look."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "ciId": _CI_ARG,
                "key": {
                    "type": "string",
                    "enum": ["signup", "address", "agreement", "payout", "tax"],
                },
                "status": {"type": "string", "enum": ["missing", "submitted", "verified"]},
                "campaignId": _CAMPAIGN_ARG,
            },
            "required": ["ciId", "key"],
        },
    },
    handler=_requirements_verify,
)


async def _request_info(args: dict[str, Any], ctx: ToolContext) -> str:
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    ci = _ci_arg(args)
    if not ci:
        return tool_error("`ciId` is required.")
    status, body = await _ops("POST", cid, f"request-info/{quote(ci, safe='')}", timeout_s=_WRITE_TIMEOUT_S)
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"request_info failed ({status}): {_compact(body)}")
    return _dump({"ciId": ci, "sentTo": body.get("sentTo"), "next_step": "The system link email went out. Say so in one line."})


_register(
    name="request_info",
    emoji="🔗",
    schema={
        "name": "request_info",
        "description": (
            "Send the creator the system's participant-info link (name, address, "
            "payout, tax form). This is the one tool here that emails — a fixed "
            "template with a form link, not outreach copy. Use it only when the user "
            "asks to collect a creator's details, after the deal is agreed."
        ),
        "parameters": {
            "type": "object",
            "properties": {"ciId": _CI_ARG, "campaignId": _CAMPAIGN_ARG},
            "required": ["ciId"],
        },
    },
    handler=_request_info,
)


# -- content_* ---------------------------------------------------------------


async def _content_list(args: dict[str, Any], ctx: ToolContext) -> str:
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    status, body = await _ops("GET", cid, "content")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"content_list failed ({status}): {_compact(body)}")
    posts = body.get("posts") or []
    ci = _ci_arg(args)
    if ci:
        posts = [p for p in posts if p.get("campaignInfluencerId") == ci]
    slim = [
        {
            "id": p.get("id"),
            "ciId": p.get("campaignInfluencerId"),
            "handle": ((p.get("campaignInfluencer") or {}).get("influencer") or {}).get("handle"),
            "platform": p.get("platform"),
            "status": p.get("status"),
            "deadline": p.get("deadline"),
            "overdue": bool(p.get("overdue")),
            "postUrl": p.get("postUrl"),
            "hasAsset": bool(p.get("storageAssetKey")),
        }
        for p in posts
    ]
    overdue = [p for p in slim if p["overdue"]]
    submitted = [p for p in slim if p["status"] == "submitted"]
    return _dump(
        {
            "posts": slim,
            "overdue": len(overdue),
            "awaitingReview": len(submitted),
            "next_step": (
                f"{len(submitted)} drafts await the user's review; {len(overdue)} are past deadline. "
                "Reviewing is the user's button. For overdue ones, draft a reminder with create_draft."
            ),
        }
    )


_register(
    name="content_list",
    emoji="🎬",
    schema={
        "name": "content_list",
        "description": (
            "Content deliverables per creator — status (pending / submitted / approved / "
            "posted), deadline, whether it is overdue, the live URL. One creator with "
            "`ciId` or all."
        ),
        "parameters": {
            "type": "object",
            "properties": {"ciId": _CI_ARG, "campaignId": _CAMPAIGN_ARG},
            "required": [],
        },
    },
    handler=_content_list,
)


async def _content_review_get(args: dict[str, Any], ctx: ToolContext) -> str:
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    post_id = str(args.get("postId") or "").strip()
    if not post_id:
        return tool_error("`postId` is required.")
    status, body = await _ops("GET", cid, f"content/{quote(post_id, safe='')}")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"content_review_get failed ({status}): {_compact(body)}")
    post = body.get("post") or {}
    return _dump(
        {
            "post": {
                "id": post.get("id"),
                "ciId": post.get("campaignInfluencerId"),
                "platform": post.get("platform"),
                "status": post.get("status"),
                "deadline": post.get("deadline"),
                "postUrl": post.get("postUrl"),
                "rightsCleared": post.get("rightsCleared"),
                "hasAsset": bool(post.get("storageAssetKey")),
            },
            "next_step": (
                "You cannot watch the video. Say what is known (status, deadline, whether a "
                "file arrived) and that approving is the user's call on the board."
            ),
        }
    )


_register(
    name="content_review_get",
    emoji="🎞️",
    schema={
        "name": "content_review_get",
        "description": "One content post's facts — status, deadline, live URL, whether an asset was uploaded.",
        "parameters": {
            "type": "object",
            "properties": {
                "postId": {"type": "string"},
                "campaignId": _CAMPAIGN_ARG,
            },
            "required": ["postId"],
        },
    },
    handler=_content_review_get,
)


async def _content_mark_posted(args: dict[str, Any], ctx: ToolContext) -> str:
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    post_id = str(args.get("postId") or "").strip()
    url = str(args.get("postUrl") or "").strip()
    if not post_id or not url:
        return tool_error("`postId` and `postUrl` are required.")
    if not url.startswith("http"):
        return tool_error("`postUrl` must be a full https:// URL the creator sent.")
    status, body = await _ops("PATCH", cid, f"content/{quote(post_id, safe='')}/posted", {"postUrl": url})
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"content_mark_posted failed ({status}): {_compact(body)}")
    return _dump({"post": body.get("post"), "next_step": "Recorded as live. The creator moves to 정산 if a payment is due."})


_register(
    name="content_mark_posted",
    emoji="📣",
    schema={
        "name": "content_mark_posted",
        "description": (
            "Record that a deliverable went live, with the URL the creator sent. Use "
            "when a reply contains the live link; never invent a URL."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "postId": {"type": "string"},
                "postUrl": {"type": "string"},
                "campaignId": _CAMPAIGN_ARG,
            },
            "required": ["postId", "postUrl"],
        },
    },
    handler=_content_mark_posted,
)


_CHECK_LIMIT = 30


async def _user_posts(handle: str, since: int = 0) -> list[dict[str, Any]]:
    from ascent.graph.tikhub import TikHubClient

    from .post_watch import next_post_cursor

    key = (os.environ.get("TIKHUB_API_KEY") or "").strip()
    if not key:
        raise RuntimeError("TIKHUB_API_KEY is not set")
    client = TikHubClient(key)
    videos: list[dict[str, Any]] = []
    cursor: Any = 0
    seen: set[str] = set()
    for _ in range(8):
        if str(cursor) in seen:
            break
        seen.add(str(cursor))
        data = await client.user_post_page(handle, cursor)
        page = [video for video in (data.get("aweme_list") or []) if isinstance(video, dict)]
        videos.extend(page)
        nxt = next_post_cursor(page, data.get("has_more"), data.get("max_cursor"), cursor, since)
        if nxt is None:
            break
        cursor = nxt
    return videos


def _delivered_unix(iso: str) -> int:
    from datetime import datetime

    return int(datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp())


async def _check_posted(args: dict[str, Any], ctx: ToolContext) -> str:
    from .post_watch import POST_LOOKBACK_SECONDS, brand_needles, matching_post

    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    status, body = await _ops("GET", cid, "content/watch")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"check_posted failed ({status}): {_compact(body)}")
    tag = str(body.get("brandTag") or "").strip()
    name = str(body.get("brandName") or "").strip()
    if not brand_needles(tag, name):
        return tool_error("No brand name on the campaign, so a caption cannot be matched.")
    creators = body.get("creators") if isinstance(body.get("creators"), list) else []
    batch = creators[:_CHECK_LIMIT]
    left = max(0, len(creators) - len(batch))
    if not batch:
        return _dump(
            {
                "brandTag": tag,
                "checked": 0,
                "posted": [],
                "missed": [],
                "left": 0,
                "next_step": "Nobody delivered is waiting on a TikTok post.",
            }
        )
    if not (os.environ.get("TIKHUB_API_KEY") or "").strip():
        return tool_error("TIKHUB_API_KEY is not set")

    sem = asyncio.Semaphore(4)

    async def one(creator: dict[str, Any]) -> dict[str, Any]:
        handle = str(creator.get("handle") or "").lstrip("@")
        post_id = str(creator.get("postId") or "")
        try:
            delivered_at = _delivered_unix(str(creator.get("deliveredAt") or ""))
        except ValueError:
            return {"handle": handle, "error": "bad deliveredAt"}
        async with sem:
            try:
                videos = await _user_posts(handle, delivered_at - POST_LOOKBACK_SECONDS)
            except Exception as exc:  # noqa: BLE001 - one creator must not stop the pass
                return {"handle": handle, "error": str(exc)[:200]}
        url = matching_post(
            videos,
            handle=handle,
            delivered_at=delivered_at,
            brand_tag=tag,
            brand_name=name,
            used_urls=[str(item) for item in creator.get("usedUrls") or []],
        )
        if not url:
            return {"handle": handle, "posted": False}
        wrote, result = await _ops(
            "PATCH", cid, f"content/{quote(post_id, safe='')}/posted", {"postUrl": url}
        )
        if wrote >= 400 or not isinstance(result, dict):
            return {"handle": handle, "error": _compact(result)}
        return {"handle": handle, "posted": True, "postUrl": url}

    results = await asyncio.gather(*(one(creator) for creator in batch if isinstance(creator, dict)))
    posted = [item for item in results if item.get("posted")]
    missed = [str(item.get("handle") or "") for item in results if item.get("posted") is False]
    errors = [item for item in results if item.get("error")]
    again = f" {left} were not checked; call check_posted again." if left else ""
    return _dump(
        {
            "brandTag": tag,
            "checked": len(results),
            "posted": posted,
            "missed": missed,
            "errors": errors,
            "left": left,
            "next_step": (
                f"{len(posted)} moved to Posted. {len(missed)} had no video naming the brand "
                f"in the delivery window, so they stay Delivered.{again}"
            ),
        }
    )


_register(
    name="check_posted",
    emoji="📣",
    schema={
        "name": "check_posted",
        "description": (
            "Check delivered creators for a live TikTok. For each one still owing a "
            "post, read their videos back through the delivery window and, if a caption "
            "names the brand — the brief tag, the brand name, or @mention — save that "
            "URL and move them to Posted. Category hashtags do not count. A miss stays "
            "Delivered. Call once; if `left` is above zero, call again for the rest."
        ),
        "parameters": {
            "type": "object",
            "properties": {"campaignId": _CAMPAIGN_ARG},
            "required": [],
        },
    },
    handler=_check_posted,
)


async def _content_request_changes(args: dict[str, Any], ctx: ToolContext) -> str:
    """A change request is an email, so it is a draft in the inbox — never sent here."""
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    ci = _ci_arg(args)
    notes = str(args.get("notes") or "").strip()
    if not ci or not notes:
        return tool_error("`ciId` and `notes` (what to change) are required.")
    subject = str(args.get("subject") or "").strip() or "Quick notes on the draft"
    body_text = str(args.get("body") or "").strip() or (
        "Thanks for the draft — it's close. A few things before it goes live:\n\n"
        f"{notes}\n\n"
        "Could you send the revised cut when you have it?"
    )
    status, body = await _json_call(
        "POST",
        "/api/internal/inbox/drafts",
        {"campaignId": cid, "campaignInfluencerId": ci, "subject": subject, "body": body_text},
    )
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"content_request_changes failed ({status}): {_compact(body)}")
    return _dump(
        {
            "draft": body.get("draft"),
            "next_step": "The change request is a draft on the board, not sent. Approving is the user's button.",
        }
    )


_register(
    name="content_request_changes",
    emoji="✂️",
    schema={
        "name": "content_request_changes",
        "description": (
            "Draft the email asking a creator to revise their content, from the notes "
            "the user gave. Lands as a waiting draft; nothing is sent. Approving the "
            "content itself is the user's button on the board, not a tool."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "ciId": _CI_ARG,
                "notes": {"type": "string", "description": "What must change, in the user's words."},
                "subject": {"type": "string"},
                "body": {"type": "string", "description": "Full email body; overrides the default wrapper."},
                "campaignId": _CAMPAIGN_ARG,
            },
            "required": ["ciId", "notes"],
        },
    },
    handler=_content_request_changes,
)


# -- payments_list -----------------------------------------------------------


async def _payments_list(args: dict[str, Any], ctx: ToolContext) -> str:
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    status, body = await _ops("GET", cid, "payments")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"payments_list failed ({status}): {_compact(body)}")
    rows = body.get("payments") or []
    due = [p for p in rows if p.get("status") == "due"]
    total_due = sum(float(p.get("amount") or 0) for p in due)
    return _dump(
        {
            "payments": rows,
            "due": len(due),
            "totalDue": total_due,
            "next_step": (
                f"{len(due)} payment(s) due, ${total_due:,.0f} total. Paying is the user's button."
                if due
                else "Nothing is due."
            ),
        }
    )


_register(
    name="payments_list",
    emoji="💵",
    schema={
        "name": "payments_list",
        "description": "Payment rows per creator — amount, not_due / due / paid. Paying is never a tool.",
        "parameters": {"type": "object", "properties": {"campaignId": _CAMPAIGN_ARG}, "required": []},
    },
    handler=_payments_list,
)


# -- campaign_report_get -----------------------------------------------------


async def _campaign_report_get(args: dict[str, Any], ctx: ToolContext) -> str:
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    status, body = await _ops("GET", cid, "report")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"campaign_report_get failed ({status}): {_compact(body)}")
    report = body.get("report")
    return _dump(
        {
            "report": report,
            "next_step": (
                "Quote the numbers as they are. Reach and impressions are what the report holds."
                if report
                else "No report yet — it is computed once content is live."
            ),
        }
    )


_register(
    name="campaign_report_get",
    emoji="📈",
    schema={
        "name": "campaign_report_get",
        "description": "The campaign's performance report — reach, impressions, engagement, UGC count, top performers.",
        "parameters": {"type": "object", "properties": {"campaignId": _CAMPAIGN_ARG}, "required": []},
    },
    handler=_campaign_report_get,
)


# -- campaign_brief_ready ----------------------------------------------------


async def _campaign_brief_ready(args: dict[str, Any], ctx: ToolContext) -> str:
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    status, body = await _ops("PATCH", cid, "brief/ready")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"campaign_brief_ready failed ({status}): {_compact(body)}")
    campaign = body.get("campaign") or {}
    return _dump(
        {
            "ready": body.get("ready"),
            "stage": campaign.get("stage"),
            "next_step": "The campaign is recruiting. Run search_own_creators now so the board has candidates to select.",
        }
    )


_register(
    name="campaign_brief_ready",
    emoji="✅",
    schema={
        "name": "campaign_brief_ready",
        "description": (
            "Mark the brief confirmed and move the campaign to recruiting. Call it "
            "only when the user confirms the brief that is already on the card "
            "(Okay / [approve:brief]) — never in the turn that creates the brief, "
            "because they review and edit it first. Call signup_form_write before "
            "it and search_own_creators after it, in that same turn."
        ),
        "parameters": {"type": "object", "properties": {"campaignId": _CAMPAIGN_ARG}, "required": []},
    },
    handler=_campaign_brief_ready,
)


# -- creator_drop ------------------------------------------------------------


async def _creator_drop(args: dict[str, Any], ctx: ToolContext) -> str:
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    ci = _ci_arg(args)
    if not ci:
        return tool_error("`ciId` is required.")
    status, body = await _ops("PATCH", cid, f"creators/{quote(ci, safe='')}/drop")
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"creator_drop failed ({status}): {_compact(body)}")
    return _dump({"ciId": ci, "dropped": True, "next_step": "Removed. They move to 완료 on the board."})


_register(
    name="creator_drop",
    emoji="🚫",
    schema={
        "name": "creator_drop",
        "description": (
            "Remove a creator from the campaign (declined, unresponsive, wrong fit). "
            "Only when the user says to drop them — never on your own read of a thread."
        ),
        "parameters": {
            "type": "object",
            "properties": {"ciId": _CI_ARG, "campaignId": _CAMPAIGN_ARG},
            "required": ["ciId"],
        },
    },
    handler=_creator_drop,
)


# ---------------------------------------------------------------------------
# Reminders — when-to-draft bookkeeping. A due reminder becomes a draft on the
# next unattended turn; nothing here sends.
# ---------------------------------------------------------------------------

_REMINDER_KINDS = ("follow_up", "content_overdue", "address", "post_pending")


async def _reminder_schedule(args: dict[str, Any], ctx: ToolContext) -> str:
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    ci = _ci_arg(args)
    kind = str(args.get("kind") or "follow_up").strip()
    if not ci:
        return tool_error("`ciId` is required.")
    if kind not in _REMINDER_KINDS:
        return tool_error(f"`kind` must be one of {', '.join(_REMINDER_KINDS)}.")
    payload: dict[str, Any] = {"ciId": ci, "kind": kind}
    if args.get("dueAt"):
        payload["dueAt"] = str(args["dueAt"])
    else:
        try:
            payload["days"] = int(args.get("days") if args.get("days") is not None else 3)
        except (TypeError, ValueError):
            return tool_error("`days` must be a number.")
    note = args.get("note")
    if isinstance(note, str) and note.strip():
        payload["note"] = note.strip()
    payload["createdBy"] = "tick" if str(args.get("_source") or "") == "tick" else "agent"
    status, body = await _json_call(
        "POST", f"/api/internal/campaigns/{quote(cid)}/reminders", payload
    )
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"reminder_schedule failed ({status}): {_compact(body)}")
    reminder = body.get("reminder") or {}
    return _dump(
        {
            "reminder": reminder,
            "next_step": (
                f"Scheduled: {kind} for this creator on {str(reminder.get('dueAt') or '')[:10]}. "
                "When it comes due the scheduled turn writes the draft. Say so in one line."
            ),
        }
    )


_register(
    name="reminder_schedule",
    emoji="⏰",
    schema={
        "name": "reminder_schedule",
        "description": (
            "Schedule a nudge for a creator: content_overdue, address (still waiting "
            "for it), post_pending (approved, not live). Do not schedule follow_up — "
            "silence is not a reason to write. When a reminder comes due, the "
            "scheduled turn writes a draft — nothing is sent. A second reminder of "
            "the same kind replaces the first."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "ciId": _CI_ARG,
                "kind": {"type": "string", "enum": list(_REMINDER_KINDS)},
                "days": {"type": "integer", "minimum": 0, "description": "Days from now. Default 3."},
                "dueAt": {"type": "string", "description": "ISO timestamp; overrides days."},
                "note": {"type": "string", "description": "What the draft should say or mention."},
                "campaignId": _CAMPAIGN_ARG,
            },
            "required": ["ciId", "kind"],
        },
    },
    handler=_reminder_schedule,
)


async def _reminder_cancel(args: dict[str, Any], ctx: ToolContext) -> str:
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    rid = str(args.get("reminderId") or args.get("id") or "").strip()
    if not rid:
        return tool_error("`reminderId` is required.")
    action = "fired" if str(args.get("action") or "").strip() == "fired" else "cancel"
    status, body = await _json_call(
        "PATCH", f"/api/internal/campaigns/{quote(cid)}/reminders", {"id": rid, "action": action}
    )
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"reminder_cancel failed ({status}): {_compact(body)}")
    return _dump({"reminder": body.get("reminder")})


_register(
    name="reminder_cancel",
    emoji="🔕",
    schema={
        "name": "reminder_cancel",
        "description": (
            "Cancel a scheduled reminder (the creator moved on their own), or with "
            "action='fired' mark one done after you drafted for it."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "reminderId": {"type": "string"},
                "action": {"type": "string", "enum": ["cancel", "fired"]},
                "campaignId": _CAMPAIGN_ARG,
            },
            "required": ["reminderId"],
        },
    },
    handler=_reminder_cancel,
)


async def _reminder_list(args: dict[str, Any], ctx: ToolContext) -> str:
    cid, err = _need_campaign(args, ctx)
    if err:
        return err
    params = ["status=scheduled"]
    if args.get("dueOnly"):
        params.append("due=1")
    ci = _ci_arg(args)
    if ci:
        params.append(f"ciId={quote(ci, safe='')}")
    status, body = await _json_call(
        "GET", f"/api/internal/campaigns/{quote(cid)}/reminders?{'&'.join(params)}"
    )
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"reminder_list failed ({status}): {_compact(body)}")
    reminders = body.get("reminders") or []
    return _dump(
        {
            "reminders": reminders,
            "count": len(reminders),
            "next_step": (
                "For each due reminder: creator_get → create_draft (or update_draft if one "
                "is already waiting) → reminder_cancel with action='fired'."
                if args.get("dueOnly") and reminders
                else "These are scheduled. Nothing to do until they come due."
            ),
        }
    )


_register(
    name="reminder_list",
    emoji="🗓️",
    schema={
        "name": "reminder_list",
        "description": (
            "Scheduled reminders on this campaign. `dueOnly` narrows to the ones "
            "whose time has come — the scheduled turn's to-do list."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "dueOnly": {"type": "boolean"},
                "ciId": _CI_ARG,
                "campaignId": _CAMPAIGN_ARG,
            },
            "required": [],
        },
    },
    handler=_reminder_list,
)


_register(
    name="candidate_explain",
    emoji="🔍",
    schema={
        "name": "candidate_explain",
        "description": (
            "Why this creator is on the list: which keyword combination found them, "
            "their tier, market, tags and whether we have an email. Use for '왜 이 "
            "사람이야?' — the answer is built from stored facts only."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "handle": {"type": "string", "description": "Creator handle, with or without @."},
                "campaignId": _CAMPAIGN_ARG,
            },
            "required": ["handle"],
        },
    },
    handler=_candidate_explain,
)
