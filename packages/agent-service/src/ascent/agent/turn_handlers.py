"""Turn handlers — a bot whose turn is code, not a prompt.

Most bots answer by running the LLM loop. A few should not: an intake that must
ask a fixed sequence, validate each answer and persist it is a state machine,
and asking a model to be one is how the question order, the formatting and the
gates all become suggestions.

This is the same shape as ``env``: the profile names a handler
(``turn_handler: campaign_intake``), the code that implements it registers
under that name, and ``run_turn`` looks it up. The core never learns the name
of any handler, and a plugin can supply one without the core importing it —
which matters because the handler lives with the domain it owns.

A handler may decline. Returning ``None`` (or a result with ``handled`` false)
falls through to the normal loop, which is how "the brief is final, now go find
creators" reaches the agent that does sourcing.
"""

from __future__ import annotations

import logging
from collections.abc import Mapping
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Awaitable, Callable, Optional, Protocol

if TYPE_CHECKING:  # no runtime import: this module must stay dependency-free
    from ..profiles import Profile
    from ..session_store import SessionRecord
    from ..tools.registry import ToolContext

logger = logging.getLogger("ascent.agent.turn_handlers")


@dataclass
class TurnHandlerResult:
    """What a handler gives back to ``run_turn``.

    Handlers that carry more (a brief revision, the current step) can return
    their own richer object instead: the runner reads ``handled`` and ``reply``
    by attribute, so a domain result type does not have to be converted.
    """

    handled: bool
    reply: str = ""


class TurnHandler(Protocol):
    """``async (ctx, message, *, profile, session) -> result | None``.

    ``profile`` and ``session`` are keyword-only so a handler can ignore them,
    and so more turn facts can be added later without touching handlers that
    do not want them.
    """

    async def __call__(
        self,
        ctx: "ToolContext",
        message: str,
        *,
        profile: "Profile",
        session: "SessionRecord",
    ) -> Any: ...


_HANDLERS: dict[str, Callable[..., Awaitable[Any]]] = {}


def register_turn_handler(name: str, handler: Callable[..., Awaitable[Any]]) -> None:
    """Register (or replace) the handler for *name*.

    Replacing is allowed and logged: a reload in tests re-registers the same
    name, and failing there would make the reload the error rather than the fix.
    """
    key = (name or "").strip()
    if not key:
        raise ValueError("turn handler needs a name")
    if not callable(handler):
        raise TypeError(f"turn handler {key!r} is not callable")
    if key in _HANDLERS and _HANDLERS[key] is not handler:
        logger.info("turn handler %r replaced", key)
    _HANDLERS[key] = handler


def unregister_turn_handler(name: str) -> bool:
    """Drop a handler. True when one was present (used by plugin unload)."""
    return _HANDLERS.pop(name, None) is not None


def get_turn_handler(name: str) -> Optional[Callable[..., Awaitable[Any]]]:
    """The handler for *name*, or None when nothing registered it."""
    if not name:
        return None
    return _HANDLERS.get(name)


def turn_handler_names() -> list[str]:
    return sorted(_HANDLERS)


def result_of(raw: Any) -> TurnHandlerResult:
    """Normalize whatever a handler returned.

    ``None`` means "not mine". Otherwise two shapes are read: an object with
    ``handled`` / ``reply`` attributes (a plugin's own richer result type) and
    a plain mapping with the same keys — plugins in this codebase return
    JSON-ish dicts everywhere else, so accepting one here avoids a handler
    that looks correct but is silently treated as declining.

    A handler that claims the turn without a reply would leave the chat with
    nothing to send, so that is logged and treated as declining too.
    """
    if raw is None:
        return TurnHandlerResult(handled=False)
    if isinstance(raw, Mapping):
        handled = bool(raw.get("handled", False))
        reply = str(raw.get("reply", "") or "")
    else:
        handled = bool(getattr(raw, "handled", False))
        reply = str(getattr(raw, "reply", "") or "")
    if handled and not reply.strip():
        logger.warning("turn handler claimed the turn with no reply; falling through")
        return TurnHandlerResult(handled=False)
    return TurnHandlerResult(handled=handled, reply=reply)
