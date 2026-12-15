"""Inbox tools — read one campaign's threads and draft the next reply.

Every tool is a thin call to Kay's internal HTTP API (``KAY_WEB_URL``,
``/api/internal/inbox/*``), guarded by the same ``KAY_INTERNAL_TOKEN`` the store
tools use. The draft lifecycle (sync, interpret, compose, approve, send) lives
there, next to the Prisma schema and the Gmail client; a second copy in Python
would drift on the first change.

This toolset drafts and never sends. There is no ``approve`` and no ``send``
here on purpose: a person approves and sends from the inbox screen. The chat
that owns these tools threads on a campaign id, so ``ctx.campaign_id`` is the
default campaign — a tool argument overrides it only when explicitly given.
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

from ascent.tools.registry import ToolContext, tool_error

logger = logging.getLogger("ascent.inbox_tools")

_READ_TIMEOUT_S = 60
# The draft batch route caps one HTTP body. A longer list is paged inside
# this tool call, so the chat never has to stop and ask again.
_DRAFT_BATCH = 200


def _kay_base() -> str:
    raw = (os.environ.get("KAY_WEB_URL") or "").strip().rstrip("/")
    if raw:
        return raw
    if os.environ.get("RAILWAY_ENVIRONMENT") or os.environ.get("RAILWAY_ENVIRONMENT_NAME"):
        raise RuntimeError("KAY_WEB_URL is not set; refusing to call localhost from Railway")
    return "http://localhost:3000"


def _headers() -> dict[str, str]:
    """Reaching the inbox is internal; the token is how Kay knows us."""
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


def _campaign_id(args: dict[str, Any], ctx: ToolContext) -> str:
    """The campaign this call is about: an explicit arg, else the bound one."""
    explicit = str(args.get("campaignId") or "").strip()
    if explicit:
        return explicit
    return (ctx.campaign_id or "").strip()


# ---------------------------------------------------------------------------
# list_inbox
# ---------------------------------------------------------------------------


async def _list_inbox(args: dict[str, Any], ctx: ToolContext) -> str:
    campaign_id = _campaign_id(args, ctx)
    if not campaign_id:
        return tool_error("No campaign bound to this chat and no `campaignId` given.")
    status, body = await _json_call(
        "GET", f"/api/internal/inbox?campaignId={campaign_id}"
    )
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"list_inbox failed ({status}): {_compact(body)}")
    return json.dumps(
        {
            "campaignId": body.get("campaignId"),
            "pendingDrafts": body.get("pendingDrafts"),
            "messages": body.get("messages"),
        },
        ensure_ascii=False,
        default=str,
    )


# ---------------------------------------------------------------------------
# get_conversation
# ---------------------------------------------------------------------------


async def _get_conversation(args: dict[str, Any], ctx: ToolContext) -> str:
    campaign_id = _campaign_id(args, ctx)
    if not campaign_id:
        return tool_error("No campaign bound to this chat and no `campaignId` given.")
    ci_id = str(args.get("ciId") or "").strip()
    if not ci_id:
        return tool_error("`ciId` is required — the thread's campaign influencer id.")
    status, body = await _json_call(
        "GET",
        f"/api/internal/inbox/conversation?campaignId={campaign_id}&ciId={ci_id}",
    )
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"get_conversation failed ({status}): {_compact(body)}")
    return json.dumps(
        {"ciId": body.get("ciId"), "conversation": body.get("conversation")},
        ensure_ascii=False,
        default=str,
    )


# ---------------------------------------------------------------------------
# get_inbox_context
# ---------------------------------------------------------------------------


async def _get_inbox_context(args: dict[str, Any], ctx: ToolContext) -> str:
    campaign_id = _campaign_id(args, ctx)
    if not campaign_id:
        return tool_error("No campaign bound to this chat and no `campaignId` given.")
    ci_id = str(args.get("ciId") or "").strip()
    if not ci_id:
        return tool_error("`ciId` is required — the thread's campaign influencer id.")
    status, body = await _json_call(
        "GET",
        f"/api/internal/inbox/context?campaignId={campaign_id}&ciId={ci_id}",
    )
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"get_inbox_context failed ({status}): {_compact(body)}")
    return json.dumps(
        {"ciId": body.get("ciId"), "context": body.get("context")},
        ensure_ascii=False,
        default=str,
    )


# ---------------------------------------------------------------------------
# list_drafts
# ---------------------------------------------------------------------------


async def _list_drafts(args: dict[str, Any], ctx: ToolContext) -> str:
    campaign_id = _campaign_id(args, ctx)
    if not campaign_id:
        return tool_error("No campaign bound to this chat and no `campaignId` given.")
    status, body = await _json_call(
        "GET", f"/api/internal/inbox/drafts?campaignId={campaign_id}"
    )
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"list_drafts failed ({status}): {_compact(body)}")
    return json.dumps(
        {"campaignId": body.get("campaignId"), "drafts": body.get("drafts")},
        ensure_ascii=False,
        default=str,
    )


# ---------------------------------------------------------------------------
# create_draft
# ---------------------------------------------------------------------------


def _thread_mode(args: dict[str, Any]) -> tuple[str, Optional[str]]:
    thread = str(args.get("thread") or "").strip()
    if thread and thread not in ("new", "reply"):
        return "", tool_error('`thread` must be "new" or "reply".')
    return thread, None


def _instruction(args: dict[str, Any]) -> str:
    return str(args.get("instruction") or "").strip()


def _exact_words(args: dict[str, Any]) -> tuple[str, str]:
    return str(args.get("subject") or "").strip(), str(args.get("body") or "").strip()


async def _create_draft(args: dict[str, Any], ctx: ToolContext) -> str:
    campaign_id = _campaign_id(args, ctx)
    if not campaign_id:
        return tool_error("No campaign bound to this chat and no `campaignId` given.")
    who = str(args.get("creator") or args.get("ciId") or "").strip()
    if not who:
        return tool_error("`creator` is required — a handle, name, or campaign influencer id.")
    subject, body_text = _exact_words(args)
    instruction = _instruction(args)
    thread, err = _thread_mode(args)
    if err:
        return err
    if (subject or body_text) and not (subject and body_text):
        return tool_error("Pass both `subject` and `body`, or an `instruction` and neither.")
    if subject and body_text:
        # The user already wrote the email. Do not call the draft model.
        payload: dict[str, Any] = {
            "campaignId": campaign_id,
            "creator": who,
            "subject": subject,
            "body": body_text,
        }
        path = "/api/internal/inbox/drafts"
    elif instruction:
        payload = {
            "campaignId": campaign_id,
            "creator": who,
            "instruction": instruction,
        }
        path = "/api/internal/inbox/drafts/compose"
    else:
        return tool_error(
            "`instruction` is required — what this email must do — unless you pass the user's exact `subject` and `body`."
        )
    if thread:
        payload["thread"] = thread
    status, body = await _json_call("POST", path, payload)
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"create_draft failed ({status}): {_compact(body)}")
    return json.dumps(
        {"ok": True, "action": body.get("action"), "draft": body.get("draft")},
        ensure_ascii=False,
        default=str,
    )


# ---------------------------------------------------------------------------
# update_draft
# ---------------------------------------------------------------------------


async def _update_draft(args: dict[str, Any], ctx: ToolContext) -> str:
    campaign_id = _campaign_id(args, ctx)
    if not campaign_id:
        return tool_error("No campaign bound to this chat and no `campaignId` given.")
    draft_id = str(args.get("draftId") or "").strip()
    if not draft_id:
        return tool_error("`draftId` is required — which waiting draft to fix.")
    thread, err = _thread_mode(args)
    if err:
        return err
    subject = args.get("subject")
    body_text = args.get("body")
    has_subject = isinstance(subject, str) and bool(subject.strip())
    has_body = isinstance(body_text, str) and bool(body_text.strip())
    instruction = _instruction(args)
    if instruction and not has_subject and not has_body:
        payload = {
            "campaignId": campaign_id,
            "draftId": draft_id,
            "instruction": instruction,
        }
        if thread:
            payload["thread"] = thread
        status, body = await _json_call("POST", "/api/internal/inbox/drafts/compose", payload)
        if status >= 400 or not isinstance(body, dict):
            return tool_error(f"update_draft failed ({status}): {_compact(body)}")
        return json.dumps({"ok": True, "draft": body.get("draft")}, ensure_ascii=False, default=str)
    patch: dict[str, Any] = {"campaignId": campaign_id}
    if has_subject:
        patch["subject"] = subject.strip()
    if has_body:
        patch["body"] = body_text.strip()
    if thread:
        patch["thread"] = thread
    if "subject" not in patch and "body" not in patch and "thread" not in patch:
        # The words can stay. The chat still places an attached file on this id.
        return json.dumps(
            {
                "ok": True,
                "unchanged": True,
                "draft": {"id": draft_id},
                "note": "The words are unchanged. A file attached in this turn is placed on this draft.",
            },
            ensure_ascii=False,
        )
    status, body = await _json_call(
        "PATCH", f"/api/internal/inbox/drafts/{draft_id}", patch
    )
    if status >= 400 or not isinstance(body, dict):
        return tool_error(f"update_draft failed ({status}): {_compact(body)}")
    return json.dumps({"ok": True, "draft": body.get("draft")}, ensure_ascii=False, default=str)


# ---------------------------------------------------------------------------
# create_drafts
# ---------------------------------------------------------------------------


async def _stage_mixed_drafts(campaign_id: str, drafts: list[dict[str, str]]) -> str:
    """Stage a list where at least one email is written from an instruction.

    Exact subject/body rows still skip the draft model. One failure does not
    drop the rest.
    """
    staged: list[Any] = []
    missing: list[Any] = []
    for item in drafts:
        creator = item["creator"]
        if "instruction" in item:
            payload: dict[str, Any] = {
                "campaignId": campaign_id,
                "creator": creator,
                "instruction": item["instruction"],
            }
            path = "/api/internal/inbox/drafts/compose"
        else:
            payload = {
                "campaignId": campaign_id,
                "creator": creator,
                "subject": item["subject"],
                "body": item["body"],
            }
            path = "/api/internal/inbox/drafts"
        if item.get("thread"):
            payload["thread"] = item["thread"]
        status, body = await _json_call("POST", path, payload)
        if status >= 400 or not isinstance(body, dict):
            reason = body.get("error") if isinstance(body, dict) else None
            missing.append(
                {
                    "creator": creator,
                    "reason": reason or _compact(body) if isinstance(body, dict) else f"failed ({status})",
                }
            )
            continue
        draft = body.get("draft")
        draft_id = draft.get("id") if isinstance(draft, dict) else None
        staged.append(
            {
                "creator": creator,
                "draftId": draft_id,
                "action": body.get("action"),
                "draft": draft,
            }
        )
    return json.dumps(
        {"ok": True, "staged": staged, "missing": missing},
        ensure_ascii=False,
        default=str,
    )


async def _create_drafts(args: dict[str, Any], ctx: ToolContext) -> str:
    campaign_id = _campaign_id(args, ctx)
    if not campaign_id:
        return tool_error("No campaign bound to this chat and no `campaignId` given.")
    raw = args.get("drafts")
    if not isinstance(raw, list) or len(raw) == 0:
        return tool_error("`drafts` must list at least one email.")
    drafts: list[dict[str, str]] = []
    for item in raw:
        if not isinstance(item, dict):
            return tool_error("Each draft must be an object with creator, and either instruction or subject and body.")
        creator = str(item.get("creator") or item.get("ciId") or "").strip()
        subject = str(item.get("subject") or "").strip()
        body_text = str(item.get("body") or "").strip()
        instruction = str(item.get("instruction") or "").strip()
        thread = str(item.get("thread") or "").strip()
        if not creator:
            return tool_error("Each draft needs a `creator`.")
        if (subject or body_text) and not (subject and body_text):
            return tool_error("Each draft needs both `subject` and `body`, or an `instruction` and neither.")
        if not (subject and body_text) and not instruction:
            return tool_error(
                "Each draft needs an `instruction`, or the user's exact `subject` and `body`."
            )
        if thread and thread not in ("new", "reply"):
            return tool_error('`thread` must be "new" or "reply".')
        one: dict[str, str] = {"creator": creator}
        if subject and body_text:
            one["subject"] = subject
            one["body"] = body_text
        else:
            one["instruction"] = instruction
        if thread:
            one["thread"] = thread
        drafts.append(one)
    if any("instruction" in item for item in drafts):
        return await _stage_mixed_drafts(campaign_id, drafts)
    staged: list[Any] = []
    missing: list[Any] = []
    for start in range(0, len(drafts), _DRAFT_BATCH):
        batch = drafts[start : start + _DRAFT_BATCH]
        status, body = await _json_call(
            "POST",
            "/api/internal/inbox/drafts/batch",
            {"campaignId": campaign_id, "drafts": batch},
        )
        if status >= 400 or not isinstance(body, dict):
            done = f" after staging {len(staged)}" if staged else ""
            return tool_error(f"create_drafts failed ({status}){done}: {_compact(body)}")
        got_staged = body.get("staged")
        got_missing = body.get("missing")
        if isinstance(got_staged, list):
            staged.extend(got_staged)
        if isinstance(got_missing, list):
            missing.extend(got_missing)
    return json.dumps(
        {"ok": True, "staged": staged, "missing": missing},
        ensure_ascii=False,
        default=str,
    )


# ---------------------------------------------------------------------------
# registration
# ---------------------------------------------------------------------------


_CAMPAIGN_ARG = {
    "type": "string",
    "description": "Campaign id. Defaults to the campaign bound to this chat.",
}

_register(
    name="list_inbox",
    toolset="inbox",
    emoji="📥",
    schema={
        "name": "list_inbox",
        "description": (
            "The campaign's inbox: the drafts waiting for approval and the recent "
            "messages. Lead with who is waiting for an answer."
        ),
        "parameters": {
            "type": "object",
            "properties": {"campaignId": _CAMPAIGN_ARG},
            "required": [],
        },
    },
    handler=_list_inbox,
)

_register(
    name="get_conversation",
    toolset="inbox",
    emoji="💬",
    schema={
        "name": "get_conversation",
        "description": (
            "One thread's full message history, by campaign influencer id. Read "
            "this before drafting — never repeat what was already said."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "ciId": {"type": "string", "description": "Campaign influencer (thread) id."},
                "campaignId": _CAMPAIGN_ARG,
            },
            "required": ["ciId"],
        },
    },
    handler=_get_conversation,
)

_register(
    name="get_inbox_context",
    toolset="inbox",
    emoji="🧾",
    schema={
        "name": "get_inbox_context",
        "description": (
            "The brief and deal snapshot for one thread — the fee rules, timeline, "
            "products, and signup link you may use in a reply. Use only what is here."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "ciId": {"type": "string", "description": "Campaign influencer (thread) id."},
                "campaignId": _CAMPAIGN_ARG,
            },
            "required": ["ciId"],
        },
    },
    handler=_get_inbox_context,
)

_register(
    name="list_drafts",
    toolset="inbox",
    emoji="📝",
    schema={
        "name": "list_drafts",
        "description": "The drafts waiting for approval on this campaign.",
        "parameters": {
            "type": "object",
            "properties": {"campaignId": _CAMPAIGN_ARG},
            "required": [],
        },
    },
    handler=_list_drafts,
)

_register(
    name="create_draft",
    toolset="inbox",
    emoji="✍️",
    schema={
        "name": "create_draft",
        "description": (
            "Stage one email draft for one creator. Nothing is sent; it lands in "
            "Emails to review. Pass `instruction` — what this email must do, facts "
            "it must include, and any sentence the user dictated. Do not write the "
            "subject or body yourself. Pass `subject` and `body` only when the user "
            "gave the exact email to send. `creator` is a handle, a name, or a "
            "campaign influencer id. `thread` is \"new\" for its own email — a "
            "separate draft and its own row, not part of the existing thread — or "
            "\"reply\" to join the thread already open with them. A reply updates "
            "the draft already waiting. A new email is always another draft."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "creator": {
                    "type": "string",
                    "description": "Handle, name, or campaign influencer id.",
                },
                "ciId": {
                    "type": "string",
                    "description": "Deprecated alias of creator.",
                },
                "instruction": {
                    "type": "string",
                    "description": (
                        "What this email must do. Not the email itself. Omit when "
                        "passing the user's exact subject and body."
                    ),
                },
                "subject": {
                    "type": "string",
                    "description": "Only when the user wrote the exact subject.",
                },
                "body": {
                    "type": "string",
                    "description": "Only when the user wrote the exact body.",
                },
                "thread": {
                    "type": "string",
                    "enum": ["new", "reply"],
                    "description": "new = its own email. reply = the existing Gmail thread.",
                },
                "campaignId": _CAMPAIGN_ARG,
            },
            "required": ["creator"],
        },
    },
    handler=_create_draft,
)

_register(
    name="create_drafts",
    toolset="inbox",
    emoji="✍️",
    schema={
        "name": "create_drafts",
        "description": (
            "Stage one email draft per creator. Nothing is sent; each lands in "
            "Emails to review. Pass `instruction` per person — what that email "
            "must do — not the subject and body. Pass subject and body only when "
            "the user gave that exact email. Someone who is not on the campaign "
            "is skipped and the rest are still staged. Pass every draft in one "
            "call. thread \"reply\" updates a waiting draft. thread \"new\" adds "
            "another draft and another row, and does not join the existing thread."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "drafts": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "creator": {"type": "string"},
                            "instruction": {
                                "type": "string",
                                "description": "What this person's email must do. Not the email itself.",
                            },
                            "subject": {"type": "string"},
                            "body": {"type": "string"},
                            "thread": {"type": "string", "enum": ["new", "reply"]},
                        },
                        "required": ["creator"],
                    },
                },
                "campaignId": _CAMPAIGN_ARG,
            },
            "required": ["drafts"],
        },
    },
    handler=_create_drafts,
)

_register(
    name="update_draft",
    toolset="inbox",
    emoji="✏️",
    schema={
        "name": "update_draft",
        "description": (
            "Change a waiting draft. Pass `instruction` to have the email rewritten. "
            "Pass `subject` and `body` only when the user wrote the exact words. "
            "Pass only draftId when the words stay and this turn is attaching a file to that draft. "
            "Refused once the draft has been sent."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "draftId": {"type": "string", "description": "The waiting draft's id."},
                "instruction": {
                    "type": "string",
                    "description": "What the rewritten email must do. Omit when passing exact words or only attaching a file.",
                },
                "subject": {"type": "string"},
                "body": {"type": "string"},
                "thread": {
                    "type": "string",
                    "enum": ["new", "reply"],
                    "description": "new = its own email. reply = the existing Gmail thread.",
                },
                "campaignId": _CAMPAIGN_ARG,
            },
            "required": ["draftId"],
        },
    },
    handler=_update_draft,
)
