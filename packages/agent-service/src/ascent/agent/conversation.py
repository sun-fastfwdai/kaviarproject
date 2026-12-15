"""One User Turn — ported from hermes-agent ``agent/conversation_loop.py``.

Upstream ``run_conversation`` is ~6.7k lines because it also handles context
compression, budgets, MoA, streaming, verification gates, credential rotation,
and crash-resilient persistence. The MVP keeps only the load-bearing spine:

    system + history + user
    while api_call_count < max_iterations:
        assistant = LLM(messages, tools)
        append assistant
        if no tool_calls: final = assistant.content; stop
        run tool_calls -> append tool results
        if a clarify ended the turn: final = the question; stop
    return {reply, messages, delegated_run_ids}

Interrupts (Ascent ``/stop``) are checked at the top of every iteration.
"""

from __future__ import annotations

import json
import logging
from typing import Any, Callable, Optional

from ..tools.registry import ToolContext
from . import display
from .llm import LLMClient
from .tool_executor import emit_event, execute_tool_calls

logger = logging.getLogger("ascent.agent.conversation")

STEP_LIMIT_REPLY = "I hit my step limit for this turn. Want me to keep going, or narrow it down?"
INTERRUPTED_REPLY = "Stopped."
# The tool tells the model to fix a brief and resend it in this same turn.
# One create plus two rewrites is that. Past it, another copy of the same
# refusal only fills the transcript — production sent the call 124 times,
# crossed the model's context limit, and the turn died with the chat already
# gone. Stop and say the brief was not saved.
BRIEF_INCOMPLETE_LIMIT = 3
BRIEF_INCOMPLETE_REPLY = "I couldn't save the brief, so nothing is on the card yet."
_BRIEF_CREATE = "campaign_brief_create"

# The web composer appends this when the user attached a file to a draft request.
ATTACHED_FILES_NOTE = "They are placed on the draft you create or update in this turn."
_DRAFT_TOOLS = frozenset({"create_draft", "update_draft", "create_drafts"})
DRAFT_NUDGE = (
    "No draft was staged. Call create_draft now for the creator they named. "
    "The attached file is the creator brief: the email says it is attached. "
    "Do not add a tracking number or a campaign recap unless they asked. "
    "Do not say the draft is in Emails to review until the tool returns ok."
)


def _brief_incomplete_payload(name: str, result: str) -> dict[str, Any] | None:
    """The refusal body when this result is ``campaign_brief_create`` giving up."""
    if name != _BRIEF_CREATE:
        return None
    try:
        data = json.loads(result)
    except (TypeError, ValueError, json.JSONDecodeError):
        return None
    if not isinstance(data, dict) or data.get("error") != "brief_incomplete":
        return None
    return data


def brief_incomplete_reply(payload: dict[str, Any]) -> str:
    """What the user hears once create has failed enough times this turn.

    A required fact only the user knows (the tool's ``questions``) is asked.
    Criteria and disclosure are the model's to write, so those stay off the
    question and the user just hears that nothing was saved.
    """
    questions = payload.get("questions")
    if isinstance(questions, list):
        for item in questions:
            if not isinstance(item, dict):
                continue
            question = str(item.get("question") or "").strip()
            if question:
                return question
    return BRIEF_INCOMPLETE_REPLY


def draft_write_succeeded(name: str, result: str) -> bool:
    """True when a draft tool staged or updated a draft the chat can attach to."""
    if name not in _DRAFT_TOOLS:
        return False
    try:
        parsed = json.loads(result)
    except (TypeError, ValueError, json.JSONDecodeError):
        return False
    if not isinstance(parsed, dict) or not parsed.get("ok"):
        return False
    draft = parsed.get("draft")
    if isinstance(draft, dict) and isinstance(draft.get("id"), str) and draft.get("id"):
        return True
    staged = parsed.get("staged")
    if not isinstance(staged, list):
        return False
    return any(
        isinstance(item, dict) and isinstance(item.get("draftId"), str) and item.get("draftId")
        for item in staged
    )


def _clip(text: str | None, n: int = 400) -> str:
    if not text:
        return ""
    one_line = " ".join(text.split())
    return one_line if len(one_line) <= n else one_line[: n - 1] + "…"


def _tool_names(tools: list[dict[str, Any]]) -> list[str]:
    names: list[str] = []
    for tool in tools:
        fn = tool.get("function") if isinstance(tool, dict) else None
        if isinstance(fn, dict) and fn.get("name"):
            names.append(str(fn["name"]))
    return names


class Interruptible:
    """Minimal interrupt flag shared with the runner's ``/stop`` path."""

    def __init__(self) -> None:
        self._requested = False

    @property
    def requested(self) -> bool:
        return self._requested

    def interrupt(self) -> None:
        self._requested = True

    def reset(self) -> None:
        self._requested = False


async def run_conversation(
    *,
    llm: LLMClient,
    tools: list[dict[str, Any]],
    registry: Any,
    system_prompt: str,
    user_message: str,
    conversation_history: list[dict[str, str]],
    ctx: ToolContext,
    max_iterations: int,
    interrupt: Optional[Interruptible] = None,
    on_tool: Optional[Callable[[str, dict[str, Any]], None]] = None,
) -> dict[str, Any]:
    messages: list[dict[str, Any]] = [{"role": "system", "content": system_prompt}]
    messages.extend({"role": m["role"], "content": m["content"]} for m in conversation_history)
    messages.append({"role": "user", "content": user_message})

    logger.info(
        "turn start user=%s history=%d max_iter=%d tools=%s",
        _clip(user_message, 240),
        len(conversation_history),
        max_iterations,
        _tool_names(tools),
    )
    logger.debug("system prompt (%d chars): %s", len(system_prompt), _clip(system_prompt, 800))

    final_response: Optional[str] = None
    exit_reason = "unknown"

    # Mirrors upstream conversation_loop.run_conversation's core ``while`` (~1129):
    # a counter-bounded loop rather than a fixed-count ``for`` so future budget-
    # adjusting continuations (length-continue retries, compression grace calls)
    # can extend the turn without restructuring. ``max_iterations`` caps LLM calls.
    api_call_count = 0
    draft_ok = False
    nudged = False
    brief_refusals = 0
    while api_call_count < max_iterations:
        # Check for an interrupt request (e.g. user sent /stop mid-turn).
        if interrupt is not None and interrupt.requested:
            final_response = INTERRUPTED_REPLY
            exit_reason = "interrupted"
            break

        # Upstream shows "{face} {verb}..." for every API wait (thinking_callback).
        emit_event(ctx, {"type": "thinking", "text": display.thinking_text()})
        assistant = await llm.complete(messages, tools)

        api_call_count += 1
        messages.append(assistant.to_message())
        tool_names = [tc.name for tc in assistant.tool_calls]
        logger.info(
            "llm[%d/%d] tools=%s text=%s",
            api_call_count,
            max_iterations,
            tool_names or "-",
            _clip(assistant.content),
        )

        if not assistant.tool_calls:
            # An attached file only lands on a draft after create_draft returns
            # an id. One continuation when the model narrates success instead.
            if (
                ATTACHED_FILES_NOTE in user_message
                and not draft_ok
                and not nudged
                and api_call_count < max_iterations
            ):
                nudged = True
                messages.append({"role": "user", "content": DRAFT_NUDGE})
                continue
            final_response = assistant.content or ""
            exit_reason = "final_text"
            break

        tool_results = await execute_tool_calls(assistant, ctx, registry, on_tool=on_tool)
        messages.extend(tool_results)
        for call, result in zip(assistant.tool_calls, tool_results):
            content = str(result.get("content") or "")
            if draft_write_succeeded(call.name, content):
                draft_ok = True
            payload = _brief_incomplete_payload(call.name, content)
            if payload is None:
                continue
            brief_refusals += 1
            if brief_refusals < BRIEF_INCOMPLETE_LIMIT:
                continue
            invalid = payload.get("invalid_criteria") or []
            invalid_fields = [
                item.get("field") for item in invalid if isinstance(item, dict) and item.get("field")
            ]
            logger.warning(
                "brief_incomplete x%d; stopping the turn. missing=%s invalid=%s refused=%s",
                brief_refusals,
                payload.get("missing"),
                invalid_fields,
                payload.get("refused"),
            )
            final_response = brief_incomplete_reply(payload)
            exit_reason = "brief_incomplete"
            break

        if final_response is not None:
            break

        if ctx.pending_clarify:
            final_response = ctx.pending_clarify
            exit_reason = "clarify"
            break

    if final_response is None:
        final_response = STEP_LIMIT_REPLY
        exit_reason = "step_limit"

    # Clears the spinner (upstream: ``thinking_callback("")`` at turn end).
    emit_event(ctx, {"type": "thinking", "text": ""})

    logger.info(
        "turn ended: reason=%s steps=%d tools_delegated=%d reply=%s",
        exit_reason,
        api_call_count,
        len(ctx.delegated_run_ids),
        _clip(final_response, 240),
    )
    return {
        "reply": final_response,
        "messages": messages,
        "delegated_run_ids": list(ctx.delegated_run_ids),
        "exit_reason": exit_reason,
    }
