"""Per-session concurrency control.

Mirrors the upstream two-level busy guard, trimmed to what the CM chat needs:
one in-flight turn per ``session_key``. Extra messages that arrive mid-turn are
queued (FIFO) and drained when the turn finishes. ``/stop`` sets a per-session
flag the runner + agent loop honor; slash commands bypass the busy guard.
"""

from __future__ import annotations

from collections import defaultdict, deque
from dataclasses import dataclass, field
from typing import Generic, TypeVar

T = TypeVar("T")


@dataclass
class TurnManager(Generic[T]):
    """Tracks in-flight turns and pending queues, keyed by session_key."""

    _active: set[str] = field(default_factory=set)
    _queues: dict[str, deque[T]] = field(default_factory=lambda: defaultdict(deque))
    _stop_requested: set[str] = field(default_factory=set)

    def is_busy(self, session_key: str) -> bool:
        return session_key in self._active

    def try_acquire(self, session_key: str) -> bool:
        """Acquire the single turn slot. Returns False if already busy."""
        if session_key in self._active:
            return False
        self._active.add(session_key)
        self._stop_requested.discard(session_key)
        return True

    def enqueue(self, session_key: str, item: T) -> int:
        """Queue a message to run after the current turn. Returns new queue size."""
        self._queues[session_key].append(item)
        return len(self._queues[session_key])

    def release(self, session_key: str) -> None:
        self._active.discard(session_key)
        self._stop_requested.discard(session_key)

    def pop_next(self, session_key: str) -> T | None:
        """Pop the next queued message for a session, if any."""
        q = self._queues.get(session_key)
        if not q:
            return None
        return q.popleft()

    def queue_len(self, session_key: str) -> int:
        return len(self._queues.get(session_key, ()))

    def clear_queue(self, session_key: str) -> int:
        """Drop all pending messages (used by /stop and /new). Returns count dropped."""
        q = self._queues.get(session_key)
        if not q:
            return 0
        n = len(q)
        q.clear()
        return n

    def request_stop(self, session_key: str) -> bool:
        """Flag the session's turn to stop. Returns True if a turn was in flight."""
        was_active = session_key in self._active
        self._stop_requested.add(session_key)
        self.clear_queue(session_key)
        return was_active

    def stop_requested(self, session_key: str) -> bool:
        return session_key in self._stop_requested
