"""creator-campaign plugin — text proposal on the card, then one complete brief.

The CM writes the proposal (campaign facts + every creator criterion) as
flowing prose with ``campaign_proposal_save``; the web card renders it and the
chat stays short. Edits rewrite that text. When the user approves, the CM
creates the brief in one call, complete and final. The user edits it on the
card and confirms it with a second Okay; only that turn writes the signup form
and starts sourcing (the campaign leaves ``draft``). Five tools in the
``creator_campaign`` toolset:

- ``campaign_context_get`` — brand, mailbox, brief state the system already knows.
- ``campaign_proposal_save`` — save the full proposal text (person-to-person
  prose). Overwrites the previous text; the card streams it. Refused with
  ``brief_exists`` once the brief is created.
- ``campaign_brief_create`` — write the official brief from the approved
  proposal: every required fact + every criterion in one call. Refuses with
  ``brief_incomplete`` (``missing`` / ``invalid_criteria``) and writes nothing
  otherwise. Criteria params are validated against the shared catalog
  (``ascent.filterplan.criteria``).
- ``campaign_brief_update`` — edit an existing brief (facts, criteria, unset).
  Refuses with ``no_brief`` while the proposal is still text.
- ``campaign_brief_get`` — read the proposal text / brief + the criteria
  catalog the proposal must cover. Used to resume a campaign in a new session.

Audience / positioning for the proposal come from a saved market-research
brief via Kaya's read-only ``research_list`` / ``research_get_section`` tools
(not this plugin). There is no page-fetch tool here.

After a successful create or update the plugin projects that brief into a
read-only form (``form.present_from_brief``) so the center page can show it.
The form plugin does not invent values; the brief already holds the context.

The intake spec (facts, criteria, what "missing" means) lives in ``brief.py``
as code, not in a prompt. Persistence is a ``BriefStore``: the Postgres
``campaign_briefs`` row when running inside Ascent with a bound campaign, the
``<HERMES_HOME>/campaigns`` files otherwise. See the ``creator-campaign``
skill for the conversation the CM runs.
"""

from __future__ import annotations

import importlib.util
import json
import logging
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

logger = logging.getLogger("creator_campaign")

_HERE = Path(__file__).resolve().parent


def _load_sibling(name: str):
    """Import a sibling module by path.

    The plugin loader imports this file under a synthetic package name
    (``hermes_plugins.<slug>``); pytest and ad-hoc scripts import it under
    other names or with no parent package at all. Loading siblings by file
    path works in every case, so the plugin never depends on how it was
    imported.
    """
    qualname = f"{__name__}.{name}"
    if qualname in sys.modules:
        return sys.modules[qualname]
    spec = importlib.util.spec_from_file_location(qualname, _HERE / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[qualname] = module
    spec.loader.exec_module(module)
    return module


brief_mod = _load_sibling("brief")
store_mod = _load_sibling("store")
context_mod = _load_sibling("context")
planner_mod = _load_sibling("planner")
form_copy_mod = _load_sibling("form_copy")
applications_mod = _load_sibling("applications")

TOOLSET = "creator_campaign"


def _dump(payload: Dict[str, Any]) -> str:
    return json.dumps(payload, ensure_ascii=False)


def _field_properties() -> Dict[str, Any]:
    props: Dict[str, Any] = {}
    for name, spec in brief_mod.KNOWN_FIELDS.items():
        if spec["type"] == "array":
            props[name] = {
                "type": "array",
                "items": {"type": "string"},
                "description": spec["description"],
            }
        else:
            props[name] = {"type": "string", "description": spec["description"]}
    return props


def _criteria_properties() -> Dict[str, Any]:
    crit = brief_mod.criteria_mod
    return {
        name: {
            **crit.CRITERIA_BY_FIELD[name].params_schema,
            "description": (
                f"{crit.CRITERIA_BY_FIELD[name].label} — "
                f"{crit.CRITERIA_BY_FIELD[name].description} "
                + (
                    "Your own best guess is required here — no {\"none\": true}."
                    if name in crit.EXPLORATION_AXES
                    else "Pass {\"none\": true} for no constraint."
                )
            ),
            "additionalProperties": True,
        }
        for name in brief_mod.CRITERIA_FIELDS
    }


_CAMPAIGN_ID_PARAM = {
    "type": "string",
    "description": (
        "Stable campaign identifier (e.g. 'nike-running-2026-10'). Omit to use "
        "the campaign bound to this chat (or a per-session brief). Reuse the "
        "same id to continue a campaign in a later session."
    ),
}

_FIELDS_PARAM = {
    "type": "object",
    "description": "Campaign fact values: " + ", ".join(brief_mod.REQUIRED_FIELDS) + " (+ optional ones).",
    "properties": _field_properties(),
    "additionalProperties": True,
}

_CRITERIA_PARAM = {
    "type": "object",
    "description": (
        "Creator criteria: {criterion: params}. Params follow the "
        "`criteria_catalog` schema; {\"none\": true} means 'no constraint, on "
        "purpose' — except for the exploration axes ("
        + ", ".join(brief_mod.criteria_mod.EXPLORATION_AXES)
        + "), which always need real keywords: your best guess when the user "
        "has no preference. Criteria: " + ", ".join(brief_mod.CRITERIA_FIELDS) + "."
    ),
    "properties": _criteria_properties(),
    "additionalProperties": True,
}

_INFERRED_PARAM = {
    "type": "array",
    "items": {"type": "string"},
    "description": (
        "Names (facts or criteria) whose values were read off the brand website "
        "(the card badges them '사이트에서 읽음'). Everything else counts as user-stated."
    ),
}

PLAN_SCHEMA = {
    "name": "campaign_plan",
    "description": (
        "Compute the realistic plan from the budget. Call this the moment a "
        "budget is known, before campaign_proposal_save, and again when the "
        "count, fee, timeline, or mailbox changes. Copy `lines` into the "
        "proposal as prose. Do not do this arithmetic yourself, and do not "
        "replace a headcount the brand named with a smaller one. If `choices` "
        "is present, ask only those. Mailboxes are read here, not passed in. "
        "When a brief already exists its fields win over these arguments."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "budget_usd": {
                "type": "number",
                "description": "Cash budget in USD. Ignored once a brief states one.",
            },
            "fee_per_creator": {
                "type": "number",
                "description": (
                    "Cash paid per creator. 0 for gifted. Required above 0 when "
                    "offers include paid or ad_creative — do not leave it 0, and "
                    "do not use the $30 seed cost for those. When both paid and "
                    "ad creative are selected, this is posting fee plus asset "
                    "rate times asset count."
                ),
            },
            "product_cost_usd": {
                "type": "number",
                "description": "Product cost per creator. Omit when unknown — do not guess.",
            },
            "shipping_usd": {
                "type": "number",
                "description": "Shipping per creator. Omit when unknown — do not guess.",
            },
            "product_outside_budget": {
                "type": "boolean",
                "description": "True when product and shipping are not paid from this budget.",
            },
            "inventory": {
                "type": "integer",
                "description": "Units on hand. Omit when there is no cap.",
            },
            "timeline_days": {
                "type": "integer",
                "description": "Days the brand gave. Omit when the timeline is open.",
            },
            "insisted_goal": {
                "type": "integer",
                "description": "Headcount the brand named. Always pass it when they named one.",
            },
            "offers": {
                "type": "array",
                "items": {"type": "string"},
                "description": (
                    "Offer ids the user selected: gifted, paid, affiliate, "
                    "ad_creative. Pass them before a brief exists. Gifted is alone."
                ),
            },
            "product_shipping": {
                "type": "string",
                "description": "yes/no. Affiliate-only with no sample does not divide the budget.",
            },
            "campaign_id": _CAMPAIGN_ID_PARAM,
        },
        "required": ["budget_usd"],
    },
}

PROPOSAL_SAVE_SCHEMA = {
    "name": "campaign_proposal_save",
    "description": (
        "Save the campaign proposal as flowing text; the user reads it on the "
        "brief card next to the chat, so your chat reply must stay to 1-2 short "
        "lines. Call it in the same turn the user gives a budget — the brand and "
        "product come from Environment and any saved market-research brief "
        "(research_list / research_get_section — segments are 살 사람), never "
        "from a question — and again on EVERY "
        "change: always pass the complete updated text, it replaces the previous "
        "one. Brief content belongs here, never in chat. Write "
        "like you are TALKING to the user — flowing, persuasive prose that "
        "explains WHY each choice fits this brand, in short paragraphs "
        "separated by blank lines. NO markdown: no '##' headings, no '-' "
        "bullets, no '**' bold, no 'label: value' lines — the tool refuses "
        "such text with `not_prose`. Cover campaign facts and every criterion "
        "in `criteria_catalog` with a concrete, reasoned value woven into "
        "sentences; 'No limit' only as a justified exception, never as a "
        "default. No filter/API vocabulary. Refused with `brief_exists` after "
        "campaign_brief_create."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "text": {
                "type": "string",
                "description": (
                    "The complete current proposal as English prose paragraphs. "
                    "No markdown (headings/bullets/bold), no 'label: value' form."
                ),
            },
            "campaign_id": _CAMPAIGN_ID_PARAM,
        },
        "required": ["text"],
    },
}

BRIEF_CREATE_SCHEMA = {
    "name": "campaign_brief_create",
    "description": (
        "Create the campaign brief once the user has given a budget and an "
        "offer selection. Pass `offers` and every required fact and every one of the "
        + str(len(brief_mod.CRITERIA_FIELDS))
        + " criteria (`{\"none\": true}` where you agreed on no constraint — "
        "never the WORD 'none' inside a value, that gets searched for "
        "literally, and never a zero floor, which constrains nobody). "
        + ", ".join(brief_mod.criteria_mod.EXPLORATION_AXES)
        + " are the exception: they drive the search combinations, so they "
        "always need real keywords and `{\"none\": true}` is refused there — "
        "propose your own best guess from the brand and product when the user "
        "had no preference. Refuses with `brief_incomplete` (listing `missing` "
        "and `invalid_criteria`) and writes nothing if anything is absent or "
        "invalid — fix the gaps and resend once this turn. If that refusal "
        "comes back, stop and tell the user the brief was not saved; do not "
        "call this tool again. On success the brief is on "
        "the card for the user to review and edit; the plan, the signup form "
        "and the search wait until they confirm it with a second Okay. If a "
        "brief already exists, use campaign_brief_update instead."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "fields": _FIELDS_PARAM,
            "criteria": _CRITERIA_PARAM,
            "inferred": _INFERRED_PARAM,
            "campaign_id": _CAMPAIGN_ID_PARAM,
        },
        "required": ["fields", "criteria"],
    },
}

BRIEF_UPDATE_SCHEMA = {
    "name": "campaign_brief_update",
    "description": (
        "Edit an EXISTING campaign brief after it was created ('예산 500으로', "
        "'해시태그에 #클린뷰티 추가', '라이브 방송하는 사람은 빼'). Pass only what "
        "changed: `fields`, `criteria` (full params for each edited criterion) "
        "and/or `unset` (optional facts are cleared; criteria become "
        "{\"none\": true}). Required facts and the exploration axes ("
        + ", ".join(brief_mod.criteria_mod.EXPLORATION_AXES)
        + ") cannot be cleared — replace their keywords instead. Refuses with "
        "`no_brief` while the proposal is still being discussed in chat — the "
        "brief is created once, complete, with campaign_brief_create. Returns "
        "the merged brief, `invalid_criteria` and `next_step`."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "fields": _FIELDS_PARAM,
            "criteria": _CRITERIA_PARAM,
            "unset": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Optional fact names to clear, or criteria to reset to no constraint.",
            },
            "inferred": _INFERRED_PARAM,
            "campaign_id": _CAMPAIGN_ID_PARAM,
        },
        "required": [],
    },
}

BRIEF_GET_SCHEMA = {
    "name": "campaign_brief_get",
    "description": (
        "Read the campaign brief if one exists (facts and criteria with display "
        "text and sources) plus the `criteria_catalog` — the list of criteria "
        "your text proposal must cover. Call this at the start of a campaign "
        "conversation to know whether you are still proposing in chat or editing "
        "an existing brief."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "campaign_id": _CAMPAIGN_ID_PARAM,
            "list_all": {
                "type": "boolean",
                "description": "If true, also return the ids of all stored campaigns.",
            },
        },
        "required": [],
    },
}

# ---------------------------------------------------------------------------
# Storage selection
# ---------------------------------------------------------------------------


def _resolve_campaign_id(args: Dict[str, Any], kw: Dict[str, Any]) -> str:
    """Bound campaign (Ascent ctx) wins over the model's argument, then session."""
    raw = kw.get("campaign_id") or args.get("campaign_id")
    return brief_mod.normalize_campaign_id(raw, kw.get("session_id"))


def _select_store(campaign_id: str, kw: Dict[str, Any]):
    """Postgres iff we're operating on the chat's bound campaign and the
    Ascent session store has a live pool; otherwise the Hermes file store."""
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


async def _load_existing(store, campaign_id: str) -> Optional[Dict[str, Any]]:
    raw = await store.load(campaign_id)
    if raw is None:
        return None
    return brief_mod.coerce_brief(raw, campaign_id)


async def _brief_confirmed(store, campaign_id: str) -> Optional[bool]:
    """Whether the user confirmed the brief on the card — the campaign has left
    ``draft``. None when the store cannot say (file store, unknown campaign)."""
    lookup = getattr(store, "campaign_stage", None)
    if lookup is None:
        return None
    try:
        stage = await lookup(campaign_id)
    except Exception:  # noqa: BLE001 - an unknown stage must not fail the brief read
        logger.warning("campaign stage read failed for %s", campaign_id, exc_info=True)
        return None
    return None if stage is None else stage != "draft"


def _load_form():
    """The form plugin, by path — same reason siblings are loaded that way."""
    qualname = "form_plugin_for_campaign"
    if qualname in sys.modules:
        return sys.modules[qualname]
    spec = importlib.util.spec_from_file_location(qualname, _HERE.parent / "form" / "__init__.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[qualname] = module
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


async def _publish_form(store, campaign_id: str, kw: Dict[str, Any]) -> None:
    """Attach the read-only form after the brief is saved. Never fails the turn."""
    try:
        await _load_form().present_from_brief(store, campaign_id, ctx=kw.get("ctx"))
    except Exception:  # noqa: BLE001 - the brief is already saved; the card can fall back
        logger.warning("form publish failed for %s", campaign_id, exc_info=True)


def _names(raw: Any) -> List[str]:
    if isinstance(raw, str):
        raw = [raw]
    return [str(n).strip().lower().replace(" ", "_").replace("-", "_") for n in (raw or []) if str(n).strip()]


# ---------------------------------------------------------------------------
# next_step guidance
# ---------------------------------------------------------------------------

_ASK_LIST = (
    "The user was already asked two things, in code: the budget, then which "
    "offer each creator gets (gifted, paid, affiliate — gifted alone, paid and "
    "affiliate can combine). Ad creative is not this picker: it is paid file "
    "delivery, a separate area. Do not ask either again. Do not ask "
    "timeline, posting, due, compensation or requirements. Do not call "
    "campaign_proposal_save on a campaign that has no proposal yet. "
    "NEVER ask for the platform (TikTok is fixed), the product link (Environment "
    "has the brand site / product URL — read a saved market brief with "
    "research_list / research_get_section when one exists), "
    "whether an outreach mailbox is connected (Environment already has the "
    "assigned mailbox count; never write an address into the brief), the campaign title/description/niche, "
    "the applicant questions or a cover image — those are fixed, looked up, or "
    "generated later."
)

_CREATE_BRIEF = (
    "Budget and offers are already in the conversation. In THIS turn call "
    "research_list then research_get_section (segments, brand, us_position), "
    "then campaign_plan, then campaign_brief_create. Pass `offers` as the ids "
    "the user selected. Do not call campaign_proposal_save. "
    "Gifted: fee_per_creator 0 — the plan prices a seed. Paid: pass a cash "
    "amount per creator when you have one. If you pass 0, the plan fills its "
    "starting hypothesis. Never ask the user to propose a fee, and never use "
    "the $30 seed cost for a cash offer. Affiliate "
    "commission is 15% only as a hypothesis, and it is not subtracted from the "
    "budget. A sample ships unless they already said it does not. "
    "Tier: gifted → nano, under 10k. Paid in the set → 10k and up. Affiliate "
    "alone → do not force a 10k floor. "
    "Write every fact and every criterion into campaign_brief_create. "
    "compensation states the cash when there is any. Chat reply is one line: "
    "the brief is on the card and they can edit it. "
    + _ASK_LIST
)

# A proposal that already exists is still edited with campaign_proposal_save.
# New campaigns skip that card: budget and offers are asked in code, then
# campaign_brief_create. See handle_kickoff_turn and _CREATE_BRIEF.

_CONFIRM_STEPS = (
    "signup_form_write (the title, a short memo, the collapsed notes, and the "
    "brand and product sentences a creator will read; English only), then "
    "campaign_brief_ready, then search_own_creators"
)

_REVIEWING = (
    "A brief exists and the user is reviewing it on the card; it is not "
    "confirmed yet. Edits go through campaign_brief_update. When the user "
    "confirms it (`[approve:brief]`, Okay, OK, 오케이, 확정, 'go', '찾아줘'), call "
    + _CONFIRM_STEPS
    + ", all in THIS turn. Until they confirm, do not write the signup form, "
    "do not mark the brief ready, and do not search."
)

_EXISTS = (
    "A brief exists and is confirmed. If this turn is `[approve:brief]`, the "
    "user just confirmed it on the card (the screen already moved the campaign "
    "to recruiting): call " + _CONFIRM_STEPS + " now, in this turn. Edits go "
    "through campaign_brief_update; after an edit that changes criteria, "
    "continue in the same turn with search_own_creators if the user wants new "
    "candidates."
)

_AFTER_CREATE = (
    "Brief created and on the card. STOP here this turn: do not call "
    "signup_form_write, campaign_brief_ready or search_own_creators. The user "
    "reviews and edits the brief first, then confirms it with Okay — only then "
    "do the plan, the signup form and the search happen. Do not call "
    "form_present and do not repeat the fields in chat. Reply in one line: the "
    "brief is on the card, they can edit anything there, and Okay builds the "
    "plan, the signup form and the candidate list."
)

_AFTER_EDIT = (
    "Saved as a new version. Reply in one line with what changed. If the brief "
    "is already confirmed and the edit changes something a creator reads "
    "(deliverables, compensation, timeline, tone, posting, product), call "
    "signup_form_write in this turn with the updated copy; before confirmation "
    "there is no signup form yet, so do not write one. If the user asked for new "
    "candidates on a confirmed brief, continue in this turn with "
    "search_own_creators."
)


# ---------------------------------------------------------------------------
# Handlers
# ---------------------------------------------------------------------------


def _validate_inputs(args: Dict[str, Any]) -> Optional[str]:
    fields = args.get("fields")
    criteria = args.get("criteria")
    if fields is not None and not isinstance(fields, dict):
        return "`fields` must be an object mapping field name to value."
    if criteria is not None and not isinstance(criteria, dict):
        return "`criteria` must be an object mapping criterion name to params."
    return None


# A proposal is prose, not a form. Headings, bullet lists and bold labels are
# how LLMs drift back into form mode, so they are refused outright.
_MD_LINE = re.compile(r"^\s*(#{1,6}\s|[-*•]\s|\d+[.)]\s)")


def _not_prose_reason(text: str) -> Optional[str]:
    lines = [line for line in text.splitlines() if line.strip()]
    if any(line.lstrip().startswith("#") for line in lines):
        return "markdown headings ('##')"
    if "**" in text:
        return "bold markers ('**')"
    if sum(1 for line in lines if _MD_LINE.match(line)) >= 3:
        return "a bullet list"
    return None


async def handle_proposal_save(args: Dict[str, Any], **kw: Any) -> str:
    text = str(args.get("text") or "").strip()
    if not text:
        return _dump({"error": "`text` is required — pass the complete proposal text."})
    reason = _not_prose_reason(text)
    if reason:
        return _dump(
            {
                "error": "not_prose",
                "detail": f"The text contains {reason} — it reads like a form, not a person talking.",
                "next_step": (
                    "Nothing was saved. Rewrite the SAME content as flowing Korean "
                    "prose — you are persuading the user, so weave every value and "
                    "the reason behind it into sentences ('예산이 $1,000이라 1만 "
                    "팔로워 안쪽의 나노 크리에이터 여러 명에게 시딩하는 편이 "
                    "효율적이에요' 처럼). Short paragraphs separated by blank "
                    "lines; no '##', no '-' bullets, no '**', no 'label: value' "
                    "lines. Then call campaign_proposal_save again in this turn."
                ),
            }
        )
    campaign_id = _resolve_campaign_id(args, kw)
    store = _select_store(campaign_id, kw)
    raw = await store.load(campaign_id)
    if raw is not None and brief_mod.coerce_brief(dict(raw), campaign_id) is not None:
        return _dump(
            {
                "error": "brief_exists",
                "campaign_id": campaign_id,
                "next_step": "The brief is already created. Edits go through campaign_brief_update.",
            }
        )
    version = int((raw or {}).get("proposal_version") or 0) + 1
    await store.save(
        {
            "campaign_id": campaign_id,
            "status": "proposal",
            "proposal_version": version,
            "proposal_text": text,
        }
    )
    return _dump(
        {
            "ok": True,
            "campaign_id": campaign_id,
            "proposal_version": version,
            "next_step": (
                "The card now shows this text — do NOT repeat or explain it in chat. "
                "Your chat reply is 1-2 lines only ('카드에 반영했어요. 고칠 게 있으면 "
                "말해 주세요'). CRITICAL: on EVERY later user message that adds or "
                "changes anything (country, city, creator count, platform, tier, "
                "hashtags, …) you MUST call campaign_proposal_save again THIS turn "
                "with the COMPLETE updated prose — never answer '설정하겠습니다' "
                "without saving; the card only updates when you save. Pure 'why?' "
                "questions may get a short chat answer. When the user approves the "
                "whole proposal, call campaign_brief_create with every fact and every "
                "criterion, and nothing else that turn."
            ),
        }
    )


async def handle_brief_create(args: Dict[str, Any], **kw: Any) -> str:
    bad = _validate_inputs(args)
    if bad:
        return _dump({"error": bad})
    fields = args.get("fields") or {}
    criteria_raw = args.get("criteria") or {}
    inferred = args.get("inferred") or []

    campaign_id = _resolve_campaign_id(args, kw)
    store = _select_store(campaign_id, kw)
    if await _load_existing(store, campaign_id) is not None:
        return _dump(
            {
                "error": "brief_exists",
                "campaign_id": campaign_id,
                "next_step": "A brief already exists for this campaign. Use campaign_brief_update for changes.",
            }
        )

    valid_criteria, invalid_criteria = brief_mod.validate_criteria(criteria_raw)
    brief, missing, unknown, refused = brief_mod.create_brief(
        campaign_id, fields, valid_criteria, inferred=inferred
    )
    if brief is None or invalid_criteria:
        next_step = (
            "Nothing was saved. Fix `missing`, `invalid_criteria`, and "
            "`refused`, then send one more campaign_brief_create this turn. "
            "If the same gaps come back, stop and tell the user the brief "
            "was not saved, in one line — do not call this tool again. "
            "Decide the criteria yourself from the brand, the product and "
            "the budget. Do not ask the user to choose one. Only `questions` "
            "(a required fact the user alone knows, like the budget) may be asked."
        )
        logger.info(
            "brief_incomplete campaign=%s missing=%s invalid=%s refused=%s",
            campaign_id,
            missing,
            [item.get("field") for item in invalid_criteria if isinstance(item, dict)],
            sorted(refused),
        )
        if refused:
            next_step = (
                "`refused` names values that broke a rule — see `reasons` for "
                "which one and `rules` for what the value has to satisfy. "
                "Rewrite them yourself; this is not a question for the user. "
                + next_step
            )
        return _dump(
            {
                "error": "brief_incomplete",
                "campaign_id": campaign_id,
                "missing": missing,
                "invalid_criteria": invalid_criteria,
                "questions": brief_mod.questions_for(missing),
                "refused": sorted(refused),
                "reasons": refused,
                "rules": _rules_for(refused, fields),
                "next_step": next_step,
            }
        )
    await store.save(brief)
    await _publish_form(store, campaign_id, kw)
    out = brief_mod.summarize(brief)
    out["created"] = True
    out["unknown_fields"] = unknown
    out["next_step"] = _AFTER_CREATE
    return _dump(out)


async def handle_brief_update(args: Dict[str, Any], **kw: Any) -> str:
    bad = _validate_inputs(args)
    if bad:
        return _dump({"error": bad})
    fields = args.get("fields") or {}
    criteria_raw = args.get("criteria") or {}
    unset = _names(args.get("unset"))
    inferred = args.get("inferred") or []
    if not fields and not criteria_raw and not unset:
        return _dump({"error": "Nothing to update: provide `fields`, `criteria` and/or `unset`."})

    campaign_id = _resolve_campaign_id(args, kw)
    store = _select_store(campaign_id, kw)
    brief = await _load_existing(store, campaign_id)
    if brief is None:
        return _dump(
            {
                "error": "no_brief",
                "campaign_id": campaign_id,
                "next_step": _CREATE_BRIEF,
            }
        )

    valid_criteria, invalid_criteria = brief_mod.validate_criteria(criteria_raw)
    # Only the brief card's HTTP route passes this, as a keyword the tool schema
    # cannot reach: in chat the model rewrites a failing disclosure itself.
    report = brief_mod.apply_update(
        brief,
        fields,
        unset,
        inferred=inferred,
        criteria=valid_criteria,
        repair_disclosure=bool(kw.get("repair_disclosure")),
    )
    if report["changed"] or report["cleared"] or report["criteria_changed"]:
        await store.save(brief)
        await _publish_form(store, campaign_id, kw)

    out = brief_mod.summarize(brief)
    out.update(report)
    out["invalid_criteria"] = invalid_criteria
    reasons = report.get("reasons") or {}
    out["rules"] = _rules_for(reasons, brief.get("fields", {}))
    next_step = _AFTER_EDIT
    if invalid_criteria:
        next_step = (
            "Some criteria were NOT saved (see `invalid_criteria`, each with the "
            "exact problem). Resend only those with corrected params in another "
            "campaign_brief_update call this turn. Then: " + next_step
        )
    if reasons:
        next_step = (
            "NOTHING was saved: the brief would have broken a rule (see `reasons` "
            "for which, and `rules` for what the value has to satisfy). Resend the "
            "whole update THIS turn with those values rewritten. " + next_step
        )
    elif report["refused"]:
        next_step = (
            "Required facts cannot be cleared (`refused`): give them a new value "
            "instead. " + next_step
        )
    out["next_step"] = next_step
    return _dump(out)


def _rules_for(reasons: Dict[str, str], fields: Dict[str, Any]) -> Dict[str, str]:
    """The rule behind each refusal, so the model can rewrite the value
    without guessing what it broke."""
    rules: Dict[str, str] = {}
    if "offers" in reasons or reasons.get("offers"):
        rules["offers"] = (
            "Gifted seeding cannot be combined with Paid, Affiliate, or Ad creative. "
            "Send gifted alone, or any combination of the other three. "
            "Unknown ids are refused."
        )
    if "disclosure" in reasons:
        rules["disclosure"] = brief_mod.disclosure_rule(fields)
    if "shipping_regions" in reasons:
        rules["shipping_regions"] = (
            "Where a parcel can actually be sent, as comma-separated codes from "
            + ", ".join(brief_mod.plays_mod.SHIPPABLE_REGIONS)
            + ". Nothing else is accepted — the signup form rejects an address by "
            "this field, so a region outside the list would promise a creator "
            "delivery the form then refuses. If the brand ships somewhere not on "
            "the list, say so in the chat instead of writing it here."
        )
    return rules


async def handle_brief_get(args: Dict[str, Any], **kw: Any) -> str:
    campaign_id = _resolve_campaign_id(args, kw)
    store = _select_store(campaign_id, kw)
    raw = await store.load(campaign_id)
    brief = None if raw is None else brief_mod.coerce_brief(dict(raw), campaign_id)
    if brief is None:
        out: Dict[str, Any] = {
            "campaign_id": campaign_id,
            "exists": False,
            "next_step": _CREATE_BRIEF,
        }
        if raw is not None and raw.get("status") == "proposal" and raw.get("proposal_text"):
            out["proposal_text"] = raw["proposal_text"]
            out["proposal_version"] = raw.get("proposal_version")
            out["next_step"] = (
                "A text proposal already exists (see `proposal_text`); the user sees it "
                "on the brief card. If THIS user message adds or changes anything "
                "(market, city, creator count, budget, platforms, …), your FIRST action "
                "this turn MUST be campaign_proposal_save with the COMPLETE updated "
                "text — do not end the turn with only a chat promise like "
                "'설정하겠습니다'. Chat reply after save: 1-2 lines on what changed. "
                "When the user approves, call campaign_brief_create with every fact "
                "and every criterion, and nothing else that turn."
            )
    else:
        out = brief_mod.summarize(brief)
        confirmed = await _brief_confirmed(store, campaign_id)
        if confirmed is not None:
            out["confirmed"] = confirmed
        out["next_step"] = _REVIEWING if confirmed is False else _EXISTS
    out["criteria_catalog"] = brief_mod.criteria_catalog()
    # Each play's `disclosure_rule` is what the disclosure you write has to
    # satisfy. Create and update check it and refuse the brief otherwise.
    out["play_catalog"] = brief_mod.play_catalog()
    if args.get("list_all"):
        out["all_campaigns"] = await store.list_ids()
    return _dump(out)


# ---------------------------------------------------------------------------
# Campaign context — what the system already knows
# ---------------------------------------------------------------------------

CONTEXT_GET_SCHEMA = {
    "name": "campaign_context_get",
    "description": (
        "What the system already knows about this campaign: the brand (name, "
        "site, industry, tagline), whether an outreach mailbox is connected, "
        "the brief's state, and any product confirmed earlier. The same facts "
        "are in your Environment block; call this when they may have just "
        "changed — the user says they connected a mailbox, or filled in the "
        "brand. Each source carries its own `status`: `error` means the read "
        "failed, which is NOT the same as the thing being absent. Never tell "
        "the user a mailbox is missing on an `error`."
    ),
    "parameters": {
        "type": "object",
        "properties": {"campaign_id": _CAMPAIGN_ID_PARAM},
        "required": [],
    },
}


def _campaign_pool(kw: Dict[str, Any]) -> Any:
    """The session store's pool, or None when there is no live database."""
    ctx = kw.get("ctx")
    session_store = getattr(ctx, "store", None) if ctx is not None else None
    if session_store is None:
        return None
    try:
        return session_store.pool
    except Exception:  # noqa: BLE001 - store exists but is not connected
        return None


async def _load_context(pool: Any, campaign_id: Optional[str]):
    """Read the bundle, or None when there is nothing to read it from."""
    if pool is None or not campaign_id:
        return None
    from ascent.context import ContextScope

    return await context_mod.load_campaign_context(pool, ContextScope(campaign_id=campaign_id))


async def handle_context_get(args: Dict[str, Any], **kw: Any) -> str:
    ctx = kw.get("ctx")
    campaign_id = getattr(ctx, "campaign_id", None) if ctx is not None else None
    campaign_id = campaign_id or args.get("campaign_id")
    try:
        bundle = await _load_context(_campaign_pool(kw), campaign_id)
    except Exception as exc:  # noqa: BLE001 - a failed read is an answer, not a crash
        logger.warning("campaign context read failed for %s", campaign_id, exc_info=True)
        return _dump({"error": "context_unavailable", "reason": str(exc)})
    if bundle is None:
        return _dump(
            {
                "campaign_id": campaign_id,
                "available": False,
                "next_step": (
                    "No campaign is bound to this chat, so there is nothing to read. "
                    "Ask which campaign this is, or bind one with bind_campaign."
                ),
            }
        )
    return _dump({"available": True, **bundle.as_dict()})


def _optional_number(raw: Any) -> Optional[float]:
    if raw is None or raw == "":
        return None
    try:
        return float(raw)
    except (TypeError, ValueError):
        return None


async def handle_campaign_plan(args: Dict[str, Any], **kw: Any) -> str:
    """Score the budget. A saved brief's fields win, so the model cannot override them."""
    campaign_id = _resolve_campaign_id(args, kw)
    fields: Dict[str, Any] = {}
    try:
        raw = await _select_store(campaign_id, kw).load(campaign_id)
    except Exception:  # noqa: BLE001 - no brief is a normal state during the proposal
        raw = None
    if isinstance(raw, dict):
        brief = brief_mod.coerce_brief(dict(raw), campaign_id)
        if brief:
            fields = brief.get("fields") or {}

    mailboxes = 0
    try:
        bundle = await _load_context(_campaign_pool(kw), campaign_id)
    except Exception:  # noqa: BLE001 - unknown mailboxes are zero, not a guessed one
        logger.warning("plan mailbox read failed for %s", campaign_id, exc_info=True)
        bundle = None
    if bundle is not None:
        mailboxes = int(bundle.connected_mailbox_count or 0)

    if fields and planner_mod.uses_realistic_plan(fields):
        budget = planner_mod.parse_budget_usd(fields.get("budget"))
    else:
        budget = None
    if budget is None:
        budget = _optional_number(args.get("budget_usd"))
    if not budget or budget <= 0:
        return _dump({"error": "budget_usd must be a number > 0"})

    if fields and planner_mod.uses_realistic_plan(fields):
        plan = planner_mod.plan_for_fields(fields, budget_usd=budget, mailboxes=mailboxes)
    elif args.get("offers"):
        scratch: Dict[str, Any] = {"offers": args.get("offers")}
        if args.get("product_shipping"):
            scratch["product_shipping"] = args.get("product_shipping")
        fee = float(args.get("fee_per_creator") or 0)
        if planner_mod.fee_matches_budget(fee, budget):
            fee = 0
        if fee > 0:
            scratch["compensation"] = f"${fee:g}"
        insisted = args.get("insisted_goal")
        if insisted:
            scratch["creator_count"] = insisted
        plan = planner_mod.plan_for_fields(scratch, budget_usd=budget, mailboxes=mailboxes)
    else:
        inventory = args.get("inventory")
        timeline = args.get("timeline_days")
        insisted = args.get("insisted_goal")
        bare_fee = float(args.get("fee_per_creator") or 0)
        if planner_mod.fee_matches_budget(bare_fee, budget):
            bare_fee = 0
        plan = planner_mod.build_plan(
            budget_usd=budget,
            fee_per_creator=bare_fee,
            product_cost_usd=_optional_number(args.get("product_cost_usd")),
            shipping_usd=_optional_number(args.get("shipping_usd")),
            product_outside_budget=bool(args.get("product_outside_budget")),
            inventory=int(inventory) if inventory else None,
            timeline_days=int(timeline) if timeline else None,
            mailboxes=mailboxes,
            insisted_goal=int(insisted) if insisted else None,
        )
    if plan is None:
        return _dump({"error": "plan_unavailable"})
    next_step = (
        "Copy plan.lines into the brief as the headcount and the send plan. "
        "Do not recompute them. Do not replace a named headcount with the recommendation. "
        "tierHint, when present, is the follower band to write on creator_tier."
    )
    if plan.get("feeHypothesized"):
        next_step += (
            " The cash fee is already chosen. Write that amount into compensation. "
            "The campaign budget is not a per-creator fee — do not copy it. "
            "Do not ask the user to propose an amount. They edit it on the card."
        )
    if plan.get("choices"):
        next_step += " Then clarify once, and only with plan.choices."
    return _dump({"ok": True, "plan": plan, "next_step": next_step})


# ---------------------------------------------------------------------------
# Prompt environment
# ---------------------------------------------------------------------------


async def env_block(pool: Any, campaign_id: Optional[str]) -> str:
    """The ``# Environment`` lines for a profile with ``env: campaign_context``.

    The core finds this by duck-typing (``profile_env._plugin_env_block``), so
    it stays a plain module function. It only ever reads: assembling a prompt
    must not change anything, and a failure degrades the block rather than the
    turn.
    """
    try:
        bundle = await _load_context(pool, campaign_id)
    except Exception:  # noqa: BLE001 - a prompt line is never worth a failed turn
        logger.warning("env block read failed for campaign %s", campaign_id, exc_info=True)
        return ""
    return bundle.env_block() if bundle is not None else ""


# ---------------------------------------------------------------------------
# Kickoff turn — the first question is code, not a prompt
# ---------------------------------------------------------------------------

TURN_HANDLER = "campaign_intake"
KICKOFF_MARKER = "[kickoff:intake]"
BUDGET_QUESTION = "What's the budget for this campaign?"
OFFER_QUESTION = "Gifted seeding stands alone. Paid and Affiliate can be combined. Ad creative is files only."


def _history_text(history: Any, role: str) -> list[str]:
    out: list[str] = []
    for item in history or []:
        item_role = item.get("role") if isinstance(item, dict) else getattr(item, "role", "")
        content = item.get("content") if isinstance(item, dict) else getattr(item, "content", "")
        if item_role == role and content:
            out.append(str(content))
    return out


def _history_has_budget(history: Any) -> bool:
    return any(planner_mod.parse_budget_usd(text) for text in _history_text(history, "user"))


def _history_has_offer(history: Any) -> bool:
    plays = brief_mod.plays_mod
    for text in _history_text(history, "user"):
        selection = plays.selection_from_message(text)
        if selection is not None and selection[0] == "ok":
            return True
    return False


def _emit_offer_question(ctx: Any) -> None:
    callback = getattr(ctx, "on_event", None)
    if callback is None:
        return
    choices = brief_mod.plays_mod.OFFER_CHOICES
    try:
        callback(
            {
                "type": "clarify",
                "question": OFFER_QUESTION,
                "choices": [label for _, label in choices],
                "choiceIds": [offer_id for offer_id, _ in choices],
                "multiple": True,
                "exclusive": ["gifted"],
                "files": list(brief_mod.plays_mod.FILE_OFFER_IDS),
            }
        )
    except Exception:  # noqa: BLE001 - the question text still goes out
        logger.debug("offer clarify event failed", exc_info=True)


async def handle_kickoff_turn(
    ctx: Any,
    message: str,
    *,
    profile: Any = None,
    session: Any = None,
    history: Any = None,
):
    """Ask the budget, then the offer, without the model.

    Both questions are fixed. The model writes the brief only after an offer
    resolves and a budget is already in the conversation. A campaign that
    already has a proposal or a brief is the model's.
    """
    bound = getattr(ctx, "campaign_id", None)
    if not bound:
        return None
    text = message or ""
    is_kickoff = text.lstrip().startswith(KICKOFF_MARKER)
    kw = {"ctx": ctx, "campaign_id": bound, "session_id": getattr(ctx, "session_id", None)}
    campaign_id = _resolve_campaign_id({}, kw)
    try:
        raw = await _select_store(campaign_id, kw).load(campaign_id)
    except Exception:  # noqa: BLE001 - unknown state is the loop's to handle
        logger.warning("kickoff brief read failed for %s", campaign_id, exc_info=True)
        return None
    if raw is not None:
        return None
    if is_kickoff:
        return {"handled": True, "reply": BUDGET_QUESTION}

    selection = brief_mod.plays_mod.selection_from_message(text)
    if selection is not None and selection[0] in ("exclusive", "unknown"):
        _emit_offer_question(ctx)
        return {"handled": True, "reply": OFFER_QUESTION}
    budget_known = bool(planner_mod.parse_budget_usd(text)) or _history_has_budget(history)
    offer_known = (selection is not None and selection[0] == "ok") or _history_has_offer(history)
    if budget_known and offer_known:
        return None
    if budget_known:
        _emit_offer_question(ctx)
        return {"handled": True, "reply": OFFER_QUESTION}
    return {"handled": True, "reply": BUDGET_QUESTION}


SIGNUP_FORM_WRITE_SCHEMA = {
    "name": "signup_form_write",
    "description": (
        "Write the creator-facing words on the signup form: title, a short "
        "memo, collapsed notes, and the brand and product sentences the first "
        "email uses. English only. Call it right after campaign_brief_create, "
        "again when a creator-facing fact changes, and when the brand asks to "
        "change the wording. The form fields themselves are code — do not ask "
        "for them in prose."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "title": {"type": "string"},
            "memo": {"type": "array", "items": {"type": "string"}},
            "notes": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "heading": {"type": "string"},
                        "body": {"type": "string"},
                    },
                    "required": ["heading", "body"],
                },
            },
            "brand": {"type": "string"},
            "product": {"type": "string"},
            "campaign_id": _CAMPAIGN_ID_PARAM,
        },
        "required": ["title", "memo"],
    },
}


async def handle_signup_form_write(args: Dict[str, Any], **kw: Any) -> str:
    import secrets
    import uuid
    from datetime import datetime, timezone

    campaign_id = _resolve_campaign_id(args, kw)
    copy = {
        "title": args.get("title"),
        "memo": args.get("memo") or [],
        "notes": args.get("notes") or [],
        "brand": args.get("brand") or None,
        "product": args.get("product") or None,
    }
    pool = _campaign_pool(kw)
    brief_text = ""
    product_url = None
    pays = False
    gifted = False
    if pool is not None and campaign_id:
        row = await pool.fetchrow(
            "SELECT compensation::text AS compensation, intake::text AS intake "
            "FROM campaign_briefs WHERE campaign_id = $1::uuid",
            campaign_id,
        )
        if row is not None:
            brief_text = f"{row['compensation'] or ''} {row['intake'] or ''}"
            try:
                intake = json.loads(row["intake"] or "{}")
            except json.JSONDecodeError:
                intake = {}
            raw_fields = intake.get("fields") if isinstance(intake, dict) else None
            fields = raw_fields if isinstance(raw_fields, dict) else {}
            # The same read the brief's disclosure rule uses, so the form copy
            # cannot call a gifted campaign paid while the brief does not. The
            # compensation column counts too: a negotiated fee lands there.
            money = dict(fields)
            money["compensation"] = f"{fields.get('compensation') or ''} {row['compensation'] or ''}"
            pays = brief_mod.plays_mod.pays(money)
            gifted = brief_mod.plays_mod.ships_product(fields) and not pays
            if isinstance(fields.get("product_url"), str):
                product_url = fields["product_url"]
    reason = form_copy_mod.validate_signup_copy(
        copy, brief_text=brief_text, product_url=product_url, pays=pays, gifted=gifted
    )
    if reason:
        return _dump(
            {
                "error": reason,
                "next_step": "Fix that and call signup_form_write again in this turn.",
            }
        )
    if pool is None or not campaign_id:
        return _dump({"error": "no_database", "campaign_id": campaign_id})
    copy["writtenAt"] = datetime.now(timezone.utc).isoformat()
    await pool.execute(
        """
        INSERT INTO campaign_forms (
            id, campaign_id, token, copy, fields, active, created_at, updated_at
        ) VALUES (
            $1::uuid, $2::uuid, $3, $4::jsonb,
            '{"phone": true, "payment": true, "address": true, "timeline": true}'::jsonb,
            true, now(), now()
        )
        ON CONFLICT (campaign_id) DO UPDATE SET
            copy = EXCLUDED.copy,
            updated_at = now()
        """,
        str(uuid.uuid4()),
        campaign_id,
        secrets.token_hex(32),
        json.dumps(copy, ensure_ascii=False),
    )
    return _dump({"ok": True, "title": str(copy["title"]).strip()})


SIGNUP_FORM_PRODUCTS_SCHEMA = {
    "name": "signup_form_products",
    "description": (
        "Put the products a creator will see on the signup form, from links the "
        "brand pasted in chat. Call it whenever the brand gives a product link "
        "or asks to change, add, or drop a product on the form. Each link is "
        "previewed once; a page that gives no usable name is shown to the "
        "creator as a plain link, which is fine. Pass `title` or `price` only "
        "when the brand stated them — that skips the preview and is trusted as "
        "written. These products replace the store catalog on the form."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "action": {
                "type": "string",
                "enum": ["set", "add", "remove"],
                "description": "set replaces the list (default), add appends, remove drops by url.",
            },
            "products": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "url": {"type": "string"},
                        "title": {"type": "string"},
                        "price": {"type": "string"},
                        "image": {"type": "string"},
                    },
                    "required": ["url"],
                },
            },
            "campaign_id": _CAMPAIGN_ID_PARAM,
        },
        "required": ["products"],
    },
}

_FORM_PRODUCT_MAX = 8


def _product_args(raw: Any) -> list[Dict[str, Any]]:
    """Accepts a list of urls or of objects. Anything without an http url is dropped."""
    out: list[Dict[str, Any]] = []
    seen: set[str] = set()
    for row in raw if isinstance(raw, list) else []:
        item = {"url": row} if isinstance(row, str) else row
        if not isinstance(item, dict):
            continue
        url = str(item.get("url") or "").strip()
        if not url.startswith(("http://", "https://")) or url in seen:
            continue
        seen.add(url)
        out.append(
            {
                "url": url,
                "title": (str(item.get("title")).strip() or None) if item.get("title") else None,
                "price": (str(item.get("price")).strip() or None) if item.get("price") else None,
                "image": (str(item.get("image")).strip() or None) if item.get("image") else None,
            }
        )
    return out


async def _resolve_product(item: Dict[str, Any]) -> Dict[str, Any]:
    """A title the brand stated is trusted as written; anything else is previewed."""
    if item["title"]:
        return item
    import asyncio

    from ascent.link_preview import preview_link

    try:
        preview = await asyncio.to_thread(preview_link, item["url"])
    except Exception:  # noqa: BLE001 - the link still belongs on the form
        logger.warning("link preview failed for %s", item["url"], exc_info=True)
        return item
    return {
        "url": item["url"],
        "title": preview.title,
        "price": item["price"] or preview.price,
        "image": item["image"] or preview.image,
    }


async def handle_signup_form_products(args: Dict[str, Any], **kw: Any) -> str:
    import asyncio
    import secrets
    import uuid

    campaign_id = _resolve_campaign_id(args, kw)
    pool = _campaign_pool(kw)
    if pool is None or not campaign_id:
        return _dump({"error": "no_database", "campaign_id": campaign_id})

    given = _product_args(args.get("products"))
    if not given:
        return _dump({"error": "No usable product link. `url` must start with http."})

    action = str(args.get("action") or "set").strip().lower()
    if action not in {"set", "add", "remove"}:
        return _dump({"error": "`action` must be set, add, or remove."})

    row = await pool.fetchrow(
        "SELECT products::text AS products FROM campaign_forms WHERE campaign_id = $1::uuid",
        campaign_id,
    )
    try:
        current = json.loads(row["products"]) if row and row["products"] else []
    except json.JSONDecodeError:
        current = []
    current = _product_args(current)

    if action == "remove":
        drop = {item["url"] for item in given}
        products = [item for item in current if item["url"] not in drop]
    else:
        resolved = list(await asyncio.gather(*(_resolve_product(item) for item in given)))
        if action == "set":
            products = resolved
        else:
            fresh = {item["url"] for item in resolved}
            products = [item for item in current if item["url"] not in fresh] + resolved
    products = products[:_FORM_PRODUCT_MAX]

    await pool.execute(
        """
        INSERT INTO campaign_forms (
            id, campaign_id, token, products, fields, active, created_at, updated_at
        ) VALUES (
            $1::uuid, $2::uuid, $3, $4::jsonb,
            '{"phone": true, "payment": true, "address": true, "timeline": true}'::jsonb,
            true, now(), now()
        )
        ON CONFLICT (campaign_id) DO UPDATE SET
            products = EXCLUDED.products,
            updated_at = now()
        """,
        str(uuid.uuid4()),
        campaign_id,
        secrets.token_hex(32),
        json.dumps(products, ensure_ascii=False),
    )
    # The model has to see what the preview actually found so it can tell the
    # brand which links came back nameless instead of claiming all went on.
    return _dump({"ok": True, "products": products, "link_only": [
        item["url"] for item in products if not item["title"]
    ]})


_APPLICATION_COLUMNS = """
    id, campaign_influencer_id, full_name, email, phone, handle, platform,
    channels, address, future_campaigns, via, submitted_at,
    (payment_details IS NOT NULL) AS has_payment
"""


def _application_limit(raw: Any) -> int:
    try:
        n = int(raw)
    except (TypeError, ValueError):
        return 50
    return max(1, min(n, 100))


SIGNUP_APPLICATIONS_LIST_SCHEMA = {
    "name": "signup_applications_list",
    "description": (
        "Read signup-form submissions for this campaign: name, email, phone, "
        "TikTok handle, shipping address, whether they asked about future "
        "campaigns, and when they submitted. Call this when the user asks who "
        "applied or what a creator put on the form. `via` says which link it "
        "came in on: \"invite\" is a creator outreach wrote to confirming, "
        "\"open\" is someone who found the link and applied — only the second "
        "kind is waiting to be picked. Payment account numbers are not "
        "included. An empty list means nobody has submitted."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "campaign_id": _CAMPAIGN_ID_PARAM,
            "limit": {"type": "integer", "description": "How many, newest first. Default 50, max 100."},
        },
        "required": [],
    },
}


SIGNUP_APPLICATION_GET_SCHEMA = {
    "name": "signup_application_get",
    "description": (
        "Read one signup-form submission by id, from signup_applications_list. "
        "Same fields as the list, for a single applicant. Payment account "
        "numbers are not included."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "id": {"type": "string", "description": "Submission id from signup_applications_list."},
            "campaign_id": _CAMPAIGN_ID_PARAM,
        },
        "required": ["id"],
    },
}


async def handle_signup_applications_list(args: Dict[str, Any], **kw: Any) -> str:
    campaign_id = _resolve_campaign_id(args, kw)
    pool = _campaign_pool(kw)
    if pool is None or not campaign_id:
        return _dump({"error": "no_database", "campaign_id": campaign_id})
    limit = _application_limit(args.get("limit"))
    rows = await pool.fetch(
        f"""
        SELECT {_APPLICATION_COLUMNS}
        FROM campaign_form_submissions
        WHERE campaign_id = $1::uuid
        ORDER BY submitted_at DESC
        LIMIT $2
        """,
        campaign_id,
        limit,
    )
    applications = [applications_mod.application_from_row(row) for row in rows]
    return _dump({"count": len(applications), "applications": applications})


async def handle_signup_application_get(args: Dict[str, Any], **kw: Any) -> str:
    campaign_id = _resolve_campaign_id(args, kw)
    submission_id = str(args.get("id") or "").strip()
    pool = _campaign_pool(kw)
    if pool is None or not campaign_id:
        return _dump({"error": "no_database", "campaign_id": campaign_id})
    if not submission_id:
        return _dump({"error": "id_required"})
    row = await pool.fetchrow(
        f"""
        SELECT {_APPLICATION_COLUMNS}
        FROM campaign_form_submissions
        WHERE id = $1::uuid AND campaign_id = $2::uuid
        """,
        submission_id,
        campaign_id,
    )
    if row is None:
        return _dump({"error": "not_found", "id": submission_id})
    return _dump({"application": applications_mod.application_from_row(row)})


# ---------------------------------------------------------------------------
# Registration
# ---------------------------------------------------------------------------


def register(ctx) -> None:
    ctx.register_turn_handler(TURN_HANDLER, handle_kickoff_turn)
    ctx.register_tool(
        name="campaign_context_get",
        toolset=TOOLSET,
        schema=CONTEXT_GET_SCHEMA,
        handler=handle_context_get,
        emoji="🧭",
    )
    ctx.register_tool(
        name="campaign_plan",
        toolset=TOOLSET,
        schema=PLAN_SCHEMA,
        handler=handle_campaign_plan,
        emoji="📐",
    )
    ctx.register_tool(
        name="campaign_proposal_save",
        toolset=TOOLSET,
        schema=PROPOSAL_SAVE_SCHEMA,
        handler=handle_proposal_save,
        emoji="📄",
    )
    ctx.register_tool(
        name="campaign_brief_create",
        toolset=TOOLSET,
        schema=BRIEF_CREATE_SCHEMA,
        handler=handle_brief_create,
        emoji="✅",
    )
    ctx.register_tool(
        name="campaign_brief_update",
        toolset=TOOLSET,
        schema=BRIEF_UPDATE_SCHEMA,
        handler=handle_brief_update,
        emoji="📝",
    )
    ctx.register_tool(
        name="campaign_brief_get",
        toolset=TOOLSET,
        schema=BRIEF_GET_SCHEMA,
        handler=handle_brief_get,
        emoji="📋",
    )
    ctx.register_tool(
        name="signup_form_write",
        toolset=TOOLSET,
        schema=SIGNUP_FORM_WRITE_SCHEMA,
        handler=handle_signup_form_write,
        emoji="✉️",
    )
    ctx.register_tool(
        name="signup_form_products",
        toolset=TOOLSET,
        schema=SIGNUP_FORM_PRODUCTS_SCHEMA,
        handler=handle_signup_form_products,
        emoji="🏷️",
    )
    ctx.register_tool(
        name="signup_applications_list",
        toolset=TOOLSET,
        schema=SIGNUP_APPLICATIONS_LIST_SCHEMA,
        handler=handle_signup_applications_list,
        emoji="📥",
    )
    ctx.register_tool(
        name="signup_application_get",
        toolset=TOOLSET,
        schema=SIGNUP_APPLICATION_GET_SCHEMA,
        handler=handle_signup_application_get,
        emoji="📥",
    )
