"""Platform adapter contract.

A trimmed subset of hermes-agent `gateway/platforms/base.py`: the normalized
``MessageEvent`` and the ``BasePlatformAdapter`` lifecycle the runner depends on
(connect / send / typing / set_message_handler). Streaming (edit-in-place) and
media are intentionally out of scope for v1.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Awaitable, Callable

from ..session_keys import SessionSource


@dataclass
class MessageEvent:
    """A normalized inbound message from any platform."""

    text: str
    source: SessionSource
    message_id: str | None = None
    # Present when the user @mentioned the bot (used for channel mention-gating).
    mentioned: bool = False

    @property
    def is_slash(self) -> bool:
        return (self.text or "").lstrip().startswith("/")


MessageHandler = Callable[[MessageEvent], Awaitable[None]]


class BasePlatformAdapter(ABC):
    """Minimal adapter surface: receive normalized events, send text back."""

    def __init__(self) -> None:
        self._handler: MessageHandler | None = None

    def set_message_handler(self, handler: MessageHandler) -> None:
        self._handler = handler

    async def _dispatch(self, event: MessageEvent) -> None:
        if self._handler is not None:
            await self._handler(event)

    @abstractmethod
    async def connect(self) -> None:
        """Start receiving messages (blocks until disconnected)."""

    @abstractmethod
    async def disconnect(self) -> None:
        ...

    @abstractmethod
    async def send(self, source: SessionSource, text: str) -> None:
        """Send a text message back to the originating chat/thread."""

    async def typing(self, source: SessionSource, on: bool) -> None:
        """Best-effort typing/thinking indicator. No-op by default."""
        return None

    def progress(self, source: SessionSource, event: dict) -> None:
        """Turn-progress event (``thinking`` / ``tool.started`` / ``tool.completed``).

        Upstream gateways edit one progress bubble per turn from these; Ascent's
        HTTP adapter streams them to the web panel. Sync and best-effort: called
        from inside the agent loop, so it must not block or raise. No-op by default.
        """
        return None
