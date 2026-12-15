"""The intake turn, owned by code.

``handle_intake`` is registered as the ``campaign_intake`` turn handler, so
``run_turn`` calls it before the LLM loop. It decides what was said, validates
it, persists it, and returns the next question — the model is called only to
interpret a genuinely ambiguous answer or to explain a term, and neither of
those calls can move the state machine.

Two things it refuses to do. It never asks for something the system already
knows (the mailbox comes from ``context``), and it never compiles a brief the
user has not asked for: a complete set of answers produces a *question* about
creating the draft, unless the user handed the whole thing over ("알아서 해").

It declines exactly one situation — a final brief plus a request that is no
longer about the brief. That is the agent loop's work, so the turn falls
through to it.
"""

from __future__ import annotations

import importlib.util
import logging
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Mapping, Optional, Sequence

logger = logging.getLogger("creator_campaign.controller")

_HERE = Path(__file__).resolve().parent

HANDLER_NAME = "campaign_intake"
MAX_PARSE_FAILURES = 2
INTERPRET_TOOL_NAME = "pick_choice"

#: Shared across every intake module so a sibling is imported once, whatever
#: imported it first. Without it each module would get its own copy of the
#: others and two "same" dataclasses would not be the same class.
_MOD_PREFIX = "creator_campaign_mod"


def _load_sibling(name: str):
    qualname = f"{_MOD_PREFIX}.{name}"
    if qualname in sys.modules:
        return sys.modules[qualname]
    spec = importlib.util.spec_from_file_location(qualname, _HERE / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[qualname] = module
    spec.loader.exec_module(module)
    return module


brief_mod = _load_sibling("brief")
store_mod = _load_sibling("store")
flow_mod = _load_sibling("flow")
parse_mod = _load_sibling("parse")
sizing_mod = _load_sibling("sizing")
state_mod = _load_sibling("state")
compile_mod = _load_sibling("compile")
context_mod = _load_sibling("context")


# ---------------------------------------------------------------------------
# Result
# ---------------------------------------------------------------------------


@dataclass
class IntakeResult:
    """``run_turn`` reads ``handled`` / ``reply``; the rest is for the web rail."""

    handled: bool
    reply: str = ""
    question: Optional[str] = None
    choices: list[str] = field(default_factory=list)
    status: str = "intake"
    phase: str = "collecting"
    creation: dict[str, Any] = field(default_factory=dict)
    revision: int = 0
    brief_changed: bool = False


def _declined() -> IntakeResult:
    return IntakeResult(handled=False)


# ---------------------------------------------------------------------------
# Intent
#
# Matching is word-aware on purpose. "예" means yes; "예산을 올릴게" does not,
# and a substring match would read it as consent and compile a brief nobody
# asked for.
# ---------------------------------------------------------------------------

KICKOFF_MARKERS = ("[kickoff:intake]", "[kickoff]")
APPROVE_MARKERS = ("[approve:brief]", "[approve:proposal]")

_APPROVE_EXACT = {"승인", "확정", "approve", "ok", "okay", "오케이"}
_APPROVE_PHRASES = ("이대로 진행", "이대로 확정", "승인할게", "확정할게", "확정해")

_CONSENT_EXACT = {
    "네", "예", "응", "그래", "좋아", "좋아요", "만들기", "만들어", "만들어줘",
    "yes", "go", "draft", "draft it",
}
_CONSENT_PHRASES = ("브리프 만들", "초안 만들", "만들어 줘", "만들어 주세요", "진행해 줘")

_DEFER_EXACT = {"나중에", "보류", "later"}
_DEFER_PHRASES = ("나중에 할", "지금은 아니", "좀 이따")

_REVISE_EXACT = {"수정", "수정하기", "edit"}
_REVISE_PHRASES = ("고칠게", "고쳐", "바꿔", "변경할", "수정할")

_DELEGATE_PHRASES = ("알아서", "네가 정해", "니가 정해", "맡길게", "다 맡", "위임")
#: A field name next to "알아서" scopes the handover to that field; treating it
#: as whole-intake delegation would silently default everything else.
_SCOPED_DELEGATION = ("지역", "예산", "납기", "인원", "보상", "팔로워", "배송", "커미션")
#: Creator review is a web write. These phrases must not compile a brief.
_SELECTION_HANDOFF = ("선정", "vetting", "후보 골라", "후보 선택")

_WORD_SPLIT = re.compile(r"[^0-9A-Za-z가-힣]+")


def _normalize(text: str) -> str:
    return (text or "").strip().lower()


def _words(text: str) -> set[str]:
    return {w for w in _WORD_SPLIT.split(_normalize(text)) if w}


def _matches(text: str, exact: set[str], phrases: Sequence[str] = ()) -> bool:
    normalized = _normalize(text)
    if normalized in exact:
        return True
    if _words(text) & exact:
        return True
    return any(phrase in normalized for phrase in phrases)


def _is_kickoff(message: str) -> bool:
    text = _normalize(message)
    return not text or any(text.startswith(marker) for marker in KICKOFF_MARKERS)


def _is_explicit_approval(message: str) -> bool:
    text = _normalize(message)
    if any(marker in text for marker in APPROVE_MARKERS):
        return True
    return _matches(message, _APPROVE_EXACT, _APPROVE_PHRASES)


def _is_consent(message: str) -> bool:
    return _matches(message, _CONSENT_EXACT, _CONSENT_PHRASES)


def _is_defer(message: str) -> bool:
    return _matches(message, _DEFER_EXACT, _DEFER_PHRASES)


def _is_revise(message: str) -> bool:
    return _matches(message, _REVISE_EXACT, _REVISE_PHRASES)


def _is_selection_handoff(message: str) -> bool:
    normalized = _normalize(message)
    return any(phrase in normalized for phrase in _DELEGATE_PHRASES) and any(
        phrase in normalized for phrase in _SELECTION_HANDOFF
    )


def _is_delegation(message: str) -> bool:
    normalized = _normalize(message)
    if _is_selection_handoff(message):
        return False
    if not any(phrase in normalized for phrase in _DELEGATE_PHRASES):
        return False
    return not any(scope in normalized for scope in _SCOPED_DELEGATION)


# ---------------------------------------------------------------------------
# Storage
# ---------------------------------------------------------------------------


def _campaign_id(ctx: Any, session: Any) -> str:
    bound = getattr(ctx, "campaign_id", None)
    session_id = getattr(ctx, "session_id", None) or getattr(session, "session_id", None)
    return brief_mod.normalize_campaign_id(bound, session_id)


def _pool(ctx: Any) -> Any:
    session_store = getattr(ctx, "store", None)
    if session_store is None:
        return None
    try:
        return session_store.pool
    except Exception:  # noqa: BLE001 - store exists but is not connected
        return None


def _select_store(ctx: Any, campaign_id: str):
    bound = getattr(ctx, "campaign_id", None)
    if bound and campaign_id == bound:
        pool = _pool(ctx)
        if pool is not None:
            return store_mod.PostgresBriefStore(pool)
    return brief_mod.FileBriefStore()


async def _load_record(store: Any, campaign_id: str):
    raw = await store.load(campaign_id)
    return state_mod.from_db(raw if isinstance(raw, dict) else None)


async def _save_record(store: Any, campaign_id: str, record: Any) -> None:
    await store.save({"campaign_id": campaign_id, **state_mod.to_db(record)})


async def _save_final(store: Any, campaign_id: str, brief: dict, record: Any) -> None:
    """The final brief plus the intake bookkeeping, so resume keeps its history."""
    bookkeeping = state_mod.to_db(record)
    for key in ("status", "fields", "criteria", "sources"):
        bookkeeping.pop(key, None)
    await store.save({**brief, **bookkeeping})


async def _load_context(ctx: Any, campaign_id: str):
    bound = getattr(ctx, "campaign_id", None)
    pool = _pool(ctx)
    if not bound or pool is None:
        return context_mod.empty_context()
    try:
        from ascent.context import ContextScope

        return await context_mod.load_campaign_context(pool, ContextScope(campaign_id=bound))
    except Exception:  # noqa: BLE001 - a context read must not end the turn
        logger.warning("campaign context load failed for %s", campaign_id, exc_info=True)
        return context_mod.empty_context()


# ---------------------------------------------------------------------------
# Events and replies
# ---------------------------------------------------------------------------


def _emit(ctx: Any, payload: dict[str, Any]) -> None:
    callback = getattr(ctx, "on_event", None)
    if callback is None:
        return
    try:
        callback(payload)
    except Exception:  # noqa: BLE001 - display must never break a turn
        logger.debug("intake event failed", exc_info=True)


def _meta(record: Any) -> dict[str, Any]:
    return {"mode": record.creation.mode, "decision": record.creation.decision}


def _ask(ctx: Any, record: Any, question: str, choices: Sequence[str] = ()) -> IntakeResult:
    """Return exactly one question, and offer its options as tappable chips."""
    options = list(choices)
    if options:
        _emit(ctx, {"type": "clarify", "question": question, "choices": options, "depth": 0})
    return IntakeResult(
        handled=True,
        reply=question,
        question=question,
        choices=options,
        status=record.status,
        phase=record.phase,
        creation=_meta(record),
        revision=record.revision,
    )


def _say(record: Any, text: str, *, brief_changed: bool = False) -> IntakeResult:
    return IntakeResult(
        handled=True,
        reply=text,
        status=record.status,
        phase=record.phase,
        creation=_meta(record),
        revision=record.revision,
        brief_changed=brief_changed,
    )


# ---------------------------------------------------------------------------
# Limited LLM adapters — interpretation and explanation only
# ---------------------------------------------------------------------------

_INTERPRET_TOOL = {
    "name": INTERPRET_TOOL_NAME,
    "description": "Map the user's reply to one of the offered options, or report that none fits.",
    "parameters": {
        "type": "object",
        "properties": {
            "choice": {"type": "string", "description": "Exactly one offered option, verbatim."},
            "confident": {"type": "boolean", "description": "False when the reply does not clearly pick one."},
        },
        "required": ["choice", "confident"],
    },
}


async def _interpret_choice(llm: Any, question: str, choices: Sequence[str], message: str) -> Optional[str]:
    """Last resort before re-asking. Returns None rather than a guess."""
    if llm is None or not choices:
        return None
    try:
        from ascent.agent.llm import CompletionOptions
    except Exception:  # noqa: BLE001 - running outside the service
        return None
    prompt = (
        f"Question: {question}\n"
        f"Options: {', '.join(choices)}\n"
        f"User reply: {message}\n"
        "Which option did they pick?"
    )
    try:
        assistant = await llm.complete(
            [{"role": "user", "content": prompt}],
            [_INTERPRET_TOOL],
            options=CompletionOptions(temperature=0.0, force_tool=INTERPRET_TOOL_NAME),
        )
    except Exception:  # noqa: BLE001 - an unreadable answer is not a failed turn
        logger.debug("choice interpretation failed", exc_info=True)
        return None
    call = next((c for c in (assistant.tool_calls or []) if c.name == INTERPRET_TOOL_NAME), None)
    if call is None or not isinstance(call.arguments, dict):
        return None
    if not call.arguments.get("confident"):
        return None
    picked = str(call.arguments.get("choice") or "").strip()
    return picked if picked in choices else None


async def _explain(llm: Any, message: str, question: str) -> str:
    """Answer the side question. The pending one is re-asked by the caller."""
    if llm is None:
        return ""
    prompt = (
        "You are Kaya, a creator campaign manager mid-intake. Answer in one or two "
        "short English sentences. Plain text only, no markdown, no lists. Do not ask anything.\n"
        f"Pending question: {question}\n"
        f"User asked: {message}"
    )
    try:
        assistant = await llm.complete([{"role": "user", "content": prompt}], [])
    except Exception:  # noqa: BLE001
        logger.debug("explanation failed", exc_info=True)
        return ""
    return (assistant.content or "").strip()


# ---------------------------------------------------------------------------
# Facts the intake never asks for, but the brief requires
# ---------------------------------------------------------------------------

#: Asked only when the compile finds them missing — normally they arrive with
#: the campaign. The product *URL* is never here: it came with the campaign.
_FACT_QUESTIONS = {
    "product": "Which product is this campaign for?",
    "brand": "Which brand is this campaign for?",
}


def _blocking_fact(missing: Sequence[str]) -> Optional[str]:
    return next((name for name in missing if name in _FACT_QUESTIONS), None)


def _refresh_sizing(record: Any, ictx: Any) -> None:
    """Recompute the internal funnel note after anything that moves it."""
    if record.answers.get("budget") is None:
        return
    record.outreach_plan = sizing_mod.build_outreach_plan(record.answers, ictx)


# ---------------------------------------------------------------------------
# The turn (§3.1)
# ---------------------------------------------------------------------------


async def handle_intake(
    ctx: Any,
    message: str,
    *,
    profile: Any = None,
    session: Any = None,
    expected_revision: Optional[int] = None,
) -> IntakeResult:
    campaign_id = _campaign_id(ctx, session)
    store = _select_store(ctx, campaign_id)
    record = await _load_record(store, campaign_id)
    bundle = await _load_context(ctx, campaign_id)
    ictx = bundle.intake_context()
    llm = getattr(ctx, "llm", None)
    text = (message or "").strip()

    # 1. Stale card: an approval aimed at a version that no longer exists.
    if expected_revision is not None and expected_revision != record.revision:
        return _say(record, "The card changed. Take another look at the latest version.")

    # The mailbox is read, never asked. Doing it here keeps the stored answer
    # in step with reality — connecting a mailbox mid-intake drops the gate.
    auto = flow_mod.auto_fill_from_context(record.answers, ictx)
    if auto:
        state_mod.merge_answers(record, auto)

    # 9. A final brief plus anything other than a re-read belongs to the loop.
    if record.status == "final":
        if _is_kickoff(text) or _is_explicit_approval(text):
            return _say(record, "The brief is already final. It's on the card.")
        return _declined()

    # Creator review ("알아서 선정") is a web write — never compile a brief.
    if _is_selection_handoff(text):
        return _declined()

    # 2. Kickoff / resume records nothing: it shows where the campaign stands.
    if _is_kickoff(text):
        return await _resume(ctx, record, ictx, campaign_id, store)

    # 8. Approving the proposal that is on the card.
    if record.status == "proposal" and _is_explicit_approval(text):
        return await _approve(ctx, record, store, campaign_id)

    # 3. Creation consent, while the answers are complete but nothing is drafted.
    if record.phase in ("awaiting_creation", "deferred"):
        decided = await _creation_decision(ctx, record, bundle, ictx, campaign_id, store, text, llm)
        if decided is not None:
            return decided

    pending = flow_mod.next_step(record.answers, ictx, outreach_plan=record.outreach_plan)

    # 4. A question about a term keeps the step and does not count as a failure.
    if parse_mod.is_explanation_request(text) and (pending is not None or record.step):
        question = pending.question_ko if pending is not None else _FACT_QUESTIONS.get(record.step, "")
        answer = await _explain(llm, text, question)
        combined = f"{answer}\n\n{question}".strip() if answer else question
        choices = pending.choices if pending is not None else ()
        return _ask(ctx, record, combined, choices)

    # 5. Whole-intake delegation: defaults first, then the standing consent.
    if _is_delegation(text):
        _apply_defaults(record, ictx)
        record.creation.mode = "delegated"
        record.creation.decision = "accepted"
        record.creation.inputs_revision = record.inputs_revision
        _refresh_sizing(record, ictx)
        return await _advance(ctx, record, bundle, ictx, campaign_id, store, llm)

    # 5. An answer — to the pending step, or to a blocking fact we asked for.
    if pending is not None:
        reask = await _record_answer(ctx, record, pending, text, ictx, llm)
        if reask is not None:
            await _save_record(store, campaign_id, record)
            return reask
    elif record.step in _FACT_QUESTIONS and text:
        state_mod.merge_answers(record, {record.step: text})
        record.step = None

    # 6-7. Next question, or the creation gate.
    return await _advance(ctx, record, bundle, ictx, campaign_id, store, llm)


async def _record_answer(
    ctx: Any,
    record: Any,
    step: Any,
    text: str,
    ictx: Any,
    llm: Any,
) -> Optional[IntakeResult]:
    """Validate and store. Returns the re-ask on failure, None once stored."""
    result = parse_mod.parse_for_step(step.id, text, choices=step.choices)

    if not result.ok and step.choices:
        picked = await _interpret_choice(llm, step.question_ko, step.choices, text)
        if picked is not None:
            result = parse_mod.ParseResult(ok=True, value=picked, display=picked)

    if not result.ok:
        ask = record.asks.get(step.id) or state_mod.AskState()
        ask.fail_count += 1
        ask.last_raw = text
        record.asks[step.id] = ask
        hint = result.hint or "Tell me that again."
        if ask.fail_count >= MAX_PARSE_FAILURES and step.hint:
            hint = f"{hint} {step.hint}"
        return _ask(ctx, record, f"{step.question_ko}\n{hint}".strip(), step.choices)

    patch: dict[str, Any] = {step.field: result.value}
    if step.id == "budget":
        patch[step.field] = result.display
        patch["_budget_amount"] = result.value
    if result.opportunistic:
        patch.update(result.opportunistic)
    # A message can carry a *later* step's value for free; taking it skips a
    # question. It may never revise an answer that already exists — an edit is
    # an explicit request, not a side effect of answering something else.
    if step.kind != "number":
        for key, value in parse_mod.extract_opportunistic_values(text).items():
            if key == step.field or key in record.answers:
                continue
            patch.setdefault(key, value)

    state_mod.merge_answers(record, patch)
    record.asks.pop(step.id, None)
    record.step = step.id
    _refresh_sizing(record, ictx)
    return None


def _apply_defaults(record: Any, ictx: Any) -> None:
    """Fill what is still open with values the intake is allowed to assume.

    The budget is never here: it is the one number the user alone knows, so
    "알아서 해" still stops for it. Type and timeline default to Organic UGC
    seeding over four weeks. Seeding sets per-asset pay to zero because that
    is what seeding means, not because money is being guessed.
    """
    defaults = {
        "campaign_type": "Organic UGC",
        "timeline": "4주",
        "budget_mode": "시딩",
        "posting_mode": "본인 계정 게시",
        "content_due": "14일",
        "rate_per_asset": 0,
        "assets_per_creator": 1,
        "deliverables_per_creator": 1,
        "affiliate_asset": "할인 코드",
        "sample_shipping": "예",
        "min_followers": "1천",
        "product_shipping": "예",
        "shipping_item": "캠페인 제품",
        "region": "미국 전체",
    }
    patch = {key: value for key, value in defaults.items() if record.answers.get(key) in (None, "")}
    if patch:
        state_mod.merge_answers(record, patch)


async def _advance(
    ctx: Any,
    record: Any,
    bundle: Any,
    ictx: Any,
    campaign_id: str,
    store: Any,
    llm: Any,
) -> IntakeResult:
    """Ask the next open step, or run the §3.2 creation gate."""
    step = flow_mod.next_step(record.answers, ictx, outreach_plan=record.outreach_plan)
    if step is not None:
        record.step = step.id
        record.phase = "collecting"
        await _save_record(store, campaign_id, record)
        return _ask(ctx, record, step.question_ko, step.choices)

    compiled = await _compile(record, bundle, ictx, campaign_id, llm)
    blocked = await _handle_incomplete(ctx, record, compiled, campaign_id, store)
    if blocked is not None:
        return blocked

    # §3.2 — delegation drafts without asking; everything else asks once.
    if record.creation.mode == "delegated" and record.creation.decision == "accepted":
        return await _draft(ctx, record, compiled, campaign_id, store)

    record.phase = "awaiting_creation"
    record.creation.decision = "pending"
    record.creation.inputs_revision = record.inputs_revision
    await _save_record(store, campaign_id, record)
    return _ask(
        ctx,
        record,
        "I have what I need. Should I draft the brief from this?",
        ("Draft it", "Edit", "Later"),
    )


async def _handle_incomplete(
    ctx: Any,
    record: Any,
    compiled: Any,
    campaign_id: str,
    store: Any,
) -> Optional[IntakeResult]:
    """Nothing is written while the brief would not validate. None when it would."""
    if compiled.ok:
        return None
    record.phase = "collecting"
    blocking = _blocking_fact(compiled.report.missing)
    if blocking is not None:
        record.step = blocking
        await _save_record(store, campaign_id, record)
        return _ask(ctx, record, _FACT_QUESTIONS[blocking])
    await _save_record(store, campaign_id, record)
    logger.warning(
        "intake complete but brief invalid for %s: missing=%s invalid=%s",
        campaign_id,
        compiled.report.missing,
        compiled.report.invalid_criteria,
    )
    return _say(record, "Something's missing while I put this together. Try again in a moment.")


async def _creation_decision(
    ctx: Any,
    record: Any,
    bundle: Any,
    ictx: Any,
    campaign_id: str,
    store: Any,
    text: str,
    llm: Any,
) -> Optional[IntakeResult]:
    """Answer to the creation question. None when the message was something else."""
    if _is_defer(text):
        record.phase = "deferred"
        record.creation.decision = "deferred"
        await _save_record(store, campaign_id, record)
        return _say(record, "Okay. Tell me when you're ready and I'll draft it.")

    if _is_revise(text):
        record.phase = "collecting"
        record.creation.decision = "pending"
        await _save_record(store, campaign_id, record)
        return _ask(ctx, record, "What should I change? Tell me the new value.")

    if not _is_consent(text):
        return None

    # Consent belongs to the answers it was given for; a later edit re-asks.
    record.creation.inputs_revision = record.inputs_revision
    compiled = await _compile(record, bundle, ictx, campaign_id, llm)
    blocked = await _handle_incomplete(ctx, record, compiled, campaign_id, store)
    if blocked is not None:
        return blocked

    record.creation.decision = "accepted"
    return await _draft(ctx, record, compiled, campaign_id, store)


async def _draft(
    ctx: Any,
    record: Any,
    compiled: Any,
    campaign_id: str,
    store: Any,
) -> IntakeResult:
    """Write the proposal. Still not a brief — the user approves that separately."""
    record.status = "proposal"
    record.phase = "collecting"
    record.step = None
    record.fields = compiled.fields
    record.criteria = compiled.criteria
    record.sources = compiled.sources
    record.assumptions = compiled.assumptions
    record.creation.proposal_revision = record.bump_revision()
    await _save_record(store, campaign_id, record)
    _emit(
        ctx,
        {
            "type": "brief_updated",
            "campaign_id": campaign_id,
            "status": "proposal",
            "revision": record.revision,
        },
    )
    return _say(
        record,
        "The brief draft is on the card. Approve it if it looks right.",
        brief_changed=True,
    )


async def _approve(ctx: Any, record: Any, store: Any, campaign_id: str) -> IntakeResult:
    """Proposal → final. Re-validated, because approval is not a bypass."""
    raw_criteria = {
        name: (entry.get("params", entry) if isinstance(entry, dict) else entry)
        for name, entry in record.criteria.items()
    }
    compiled = compile_mod.CompiledBrief(
        fields=dict(record.fields),
        criteria=dict(record.criteria),
        sources=dict(record.sources),
        assumptions=list(record.assumptions),
        report=compile_mod.validate(campaign_id, record.fields, raw_criteria),
    )
    brief, missing = compile_mod.finalize(campaign_id, compiled)
    if brief is None:
        return _say(record, f"A few things are still missing before I can finalize: {', '.join(missing)}")

    record.status = "final"
    record.phase = "collecting"
    record.bump_revision()
    await _save_final(store, campaign_id, brief, record)
    _emit(
        ctx,
        {
            "type": "brief_updated",
            "campaign_id": campaign_id,
            "status": "final",
            "revision": record.revision,
        },
    )
    return _say(record, "The brief is final. I can look for creators now.", brief_changed=True)


async def _resume(ctx: Any, record: Any, ictx: Any, campaign_id: str, store: Any) -> IntakeResult:
    """Show where things stand. Reads only — no answer, no compile, no LLM."""
    if record.status == "proposal":
        return _say(record, "The brief draft is on the card. Approve it if it looks right.")
    if record.phase == "deferred":
        return _ask(ctx, record, "Should I draft the brief now?", ("Draft it", "Later"))
    if record.phase == "awaiting_creation":
        return _ask(
            ctx,
            record,
            "I have what I need. Should I draft the brief from this?",
            ("Draft it", "Edit", "Later"),
        )

    step = flow_mod.next_step(record.answers, ictx, outreach_plan=record.outreach_plan)
    if step is None:
        if record.step in _FACT_QUESTIONS:
            return _ask(ctx, record, _FACT_QUESTIONS[record.step])
        return _say(record, "Checking what I have. One moment.")
    record.step = step.id
    return _ask(ctx, record, step.question_ko, step.choices)


async def _compile(record: Any, bundle: Any, ictx: Any, campaign_id: str, llm: Any):
    _refresh_sizing(record, ictx)
    plan = record.outreach_plan or {}
    # Facts the user typed after the compile asked for them stay in ``answers``
    # rather than the context bundle, so ``build_fields`` credits them to the
    # user instead of badging them as read off the site.
    return await compile_mod.compile_proposal(
        campaign_id,
        record.answers,
        bundle.brief_context(),
        creator_count=plan.get("target_creators") or None,
        llm=llm,
    )


# ---------------------------------------------------------------------------
# Service API — read/write from outside a chat turn (web routes, tests)
# ---------------------------------------------------------------------------


async def intake_get(ctx: Any, *, session: Any = None) -> dict[str, Any]:
    campaign_id = _campaign_id(ctx, session)
    store = _select_store(ctx, campaign_id)
    record = await _load_record(store, campaign_id)
    return {"campaign_id": campaign_id, **state_mod.to_db(record)}


async def intake_set(ctx: Any, patch: Mapping[str, Any], *, session: Any = None) -> dict[str, Any]:
    """Overwrite specific answers — an edit from the card, not from chat."""
    campaign_id = _campaign_id(ctx, session)
    store = _select_store(ctx, campaign_id)
    record = await _load_record(store, campaign_id)
    bundle = await _load_context(ctx, campaign_id)
    changed = state_mod.merge_answers(record, patch)
    if changed:
        _refresh_sizing(record, bundle.intake_context())
        await _save_record(store, campaign_id, record)
    return {"campaign_id": campaign_id, "changed": changed, "revision": record.revision}


async def intake_approve(
    ctx: Any,
    *,
    expected_revision: Optional[int] = None,
    session: Any = None,
) -> dict[str, Any]:
    campaign_id = _campaign_id(ctx, session)
    store = _select_store(ctx, campaign_id)
    record = await _load_record(store, campaign_id)
    if record.status != "proposal":
        return {"ok": False, "error": "no_proposal", "status": record.status}
    if expected_revision is not None and expected_revision != record.revision:
        return {"ok": False, "error": "stale_revision", "revision": record.revision}
    result = await _approve(ctx, record, store, campaign_id)
    return {"ok": result.status == "final", "status": result.status, "revision": result.revision}
