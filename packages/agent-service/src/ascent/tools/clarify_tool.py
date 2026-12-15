"""clarify — ask the user a question and end the turn awaiting their reply.

Ported from hermes-agent ``tools/clarify_tool.py`` (schema + choice flattening).
In Hermes a platform callback collects the answer synchronously. In a Slack chat
gateway the answer arrives as the *next* user message, so here ``clarify`` instead
surfaces its question as the turn's reply (via ``ctx.pending_clarify``) and the
loop stops — the user's follow-up starts a fresh turn with the question in history.

Choices go out twice, for two kinds of surface. The reply text always carries
them as a numbered list, which is all a plain-text chat (Slack) can show. A
surface that draws UI also gets them as a ``clarify`` progress event, so the web
panel can render tappable buttons and the user never has to type back an option
we already know — it renders ``question`` instead of the numbered reply.
"""

from __future__ import annotations

import json
import logging
from typing import Any

from .registry import ToolContext, registry, tool_error

logger = logging.getLogger("ascent.tools.clarify")

MAX_CHOICES = 4


def _flatten_choice(c: Any) -> str:
    if c is None:
        return ""
    if isinstance(c, str):
        return c.strip()
    if isinstance(c, dict):
        for key in ("label", "description", "text", "title"):
            v = c.get(key)
            if isinstance(v, str) and v.strip():
                return v.strip()
        return ""
    if isinstance(c, (list, tuple)):
        return " ".join(_flatten_choice(x) for x in c).strip()
    return str(c).strip()


def _format_for_chat(question: str, choices: list[str] | None) -> str:
    if not choices:
        return question
    lines = [question, ""]
    for i, choice in enumerate(choices, 1):
        lines.append(f"{i}. {choice}")
    return "\n".join(lines)


def _emit_choices(ctx: ToolContext, question: str, choices: list[str]) -> None:
    """Offer the options as structured data for surfaces that can draw them.

    Mirrors ``agent.tool_executor.emit_event`` rather than importing it:
    ``ascent.tools`` imports this module while the package is still
    initializing, so reaching into ``ascent.agent`` here would be a cycle.
    Display must never break a turn, hence the blanket except.
    """
    callback = getattr(ctx, "on_event", None)
    if callback is None:
        return
    try:
        callback(
            {
                "type": "clarify",
                "question": question,
                "choices": list(choices),
                "depth": int(getattr(ctx, "nesting_depth", 0) or 0),
            }
        )
    except Exception:  # noqa: BLE001 - cosmetic path
        logger.debug("clarify choices event failed", exc_info=True)


async def _handle(args: dict[str, Any], ctx: ToolContext) -> str:
    question = (args.get("question") or "").strip()
    if not question:
        return tool_error("Question text is required.")

    choices_in = args.get("choices")
    choices: list[str] | None = None
    if isinstance(choices_in, list):
        choices = [s for s in (_flatten_choice(c) for c in choices_in) if s][:MAX_CHOICES] or None

    if choices:
        _emit_choices(ctx, question, choices)
    ctx.pending_clarify = _format_for_chat(question, choices)
    return json.dumps(
        {"status": "asked", "question": question, "choices_offered": choices},
        ensure_ascii=False,
    )


CLARIFY_SCHEMA = {
    "name": "clarify",
    "description": (
        "Ask the user a question when you need clarification, a decision, or missing "
        "facts before proceeding (e.g. which campaign, budget, timing). Whenever the "
        "answer is one of a known set, you MUST pass up to 4 short `choices`: the chat "
        "renders them as buttons the user taps, so making them type an option you "
        "already know is a bug. Omit `choices` only when the answer is a free value "
        "(a number, an address, a date). Put each option ONLY in `choices`, never "
        "enumerated inside `question`. Asking ends your turn; the user's reply arrives "
        "as their next message. Prefer a sensible default for low-stakes decisions "
        "instead of asking."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "question": {
                "type": "string",
                "description": "The question itself, and ONLY the question.",
            },
            "choices": {
                "type": "array",
                "items": {"type": "string"},
                "maxItems": MAX_CHOICES,
                "description": "Up to 4 selectable options; omit for open-ended free text.",
            },
        },
        "required": ["question"],
    },
}


registry.register(name="clarify", toolset="clarify", schema=CLARIFY_SCHEMA, handler=_handle, emoji="❓")
