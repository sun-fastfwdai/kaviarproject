"""Long-running wrapper around one crawl session.

The agent already corrects itself inside a session: it picks the next UGC seed,
cuts a weak following list short, and refuses to stop just because one harvest
was poor. A session still ends when its request budget is spent, because the
prompt is rebuilt every kick and a budget is the unit the model is told about.

This director chains those sessions. Start keeps going. Stop asks the page in
flight to finish, then does not start another session. Quota gone, or no UGC
candidates left, also stops — pressing start again is the way back.
"""

from __future__ import annotations

import asyncio
import re
from collections import deque
from datetime import datetime, timezone
from typing import Any, Awaitable, Callable

from ..agent.conversation import Interruptible

__all__ = ["CONTINUE_REASONS", "CRAWL_PLATFORMS", "CrawlDirector", "CrawlFleet", "MAX_REQUESTS_CAP"]

#: A session that ended because it used its budget, or because it hit the kick
#: ceiling while still having work, should be followed by another session.
CONTINUE_REASONS = frozenset({"budget", "iteration_cap"})

MAX_REQUESTS_CAP = 5000
DEFAULT_MAX_REQUESTS = 200
LOG_LIMIT = 200

RunSession = Callable[..., Awaitable[dict[str, Any]]]

#: Platforms the control page can start. Only ones with a director actually crawl.
CRAWL_PLATFORMS = ("tiktok", "instagram", "youtube")

_REQ = re.compile(r"\(req (\d+), left (\d+)\)")
_RUN_ID = re.compile(r"^run (\S+)")
_PICK = re.compile(r"^\[pick\s+\] @(\S+)")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


class CrawlDirector:
    """One crawl at a time. ``run_session`` is ``run_graph_agent`` in production."""

    def __init__(
        self,
        run_session: RunSession,
        *,
        pause_s: float = 2.0,
        platform: str = "tiktok",
    ) -> None:
        self._run_session = run_session
        self._pause_s = pause_s
        self.platform = platform
        self.phase = "idle"  # idle | running | stopping
        self.stop_reason: str | None = None
        self.error: str | None = None
        self.continuous = True
        self.started_at: str | None = None
        self.session_index = 0
        self.current: dict[str, Any] | None = None
        self.sessions: list[dict[str, Any]] = []
        self.logs: deque[str] = deque(maxlen=LOG_LIMIT)
        self.task: asyncio.Task[None] | None = None
        self.interrupt: Interruptible | None = None

    def snapshot(self) -> dict[str, Any]:
        return {
            "phase": self.phase,
            "stopReason": self.stop_reason,
            "error": self.error,
            "continuous": self.continuous,
            "startedAt": self.started_at,
            "sessionIndex": self.session_index,
            "current": self.current,
            "sessions": list(self.sessions),
            "logs": list(self.logs),
        }

    def start(
        self,
        *,
        max_requests: int = DEFAULT_MAX_REQUESTS,
        continuous: bool = True,
        goal: str | None = None,
    ) -> dict[str, Any]:
        if self.phase in {"running", "stopping"}:
            raise RuntimeError("crawl is already running")
        if max_requests < 1 or max_requests > MAX_REQUESTS_CAP:
            raise ValueError(f"max_requests must be 1..{MAX_REQUESTS_CAP}")
        self.phase = "running"
        self.stop_reason = None
        self.error = None
        self.continuous = continuous
        self.started_at = _now()
        self.session_index = 0
        self.current = None
        self.sessions = []
        self.logs.clear()
        self.interrupt = Interruptible()
        self.task = asyncio.create_task(
            self._loop(max_requests=max_requests, goal=goal),
            name=f"{self.platform}-graph-crawl",
        )
        self._log(
            f"[start ] continuous={continuous}  session_budget={max_requests}"
        )
        return self.snapshot()

    def stop(self) -> dict[str, Any]:
        """Ask the in-flight page to finish. Does not cancel the task."""
        if self.phase != "running" or self.interrupt is None:
            return self.snapshot()
        self.phase = "stopping"
        self.interrupt.interrupt()
        self._log("[stop  ] stopping after the page in flight")
        return self.snapshot()

    async def _loop(self, *, max_requests: int, goal: str | None) -> None:
        assert self.interrupt is not None
        try:
            while True:
                if self.interrupt.requested:
                    self.stop_reason = "stopped"
                    break
                self.session_index += 1
                self.current = {
                    "index": self.session_index,
                    "runId": None,
                    "maxRequests": max_requests,
                    "requestsUsed": 0,
                    "budgetLeft": max_requests,
                    "seed": None,
                    "startedAt": _now(),
                }
                try:
                    result = await self._run_session(
                        max_requests=max_requests,
                        goal=goal,
                        on_log=self._on_agent_log,
                        interrupt=self.interrupt,
                    )
                except Exception as exc:  # noqa: BLE001 — surface it, don't spin
                    self.error = str(exc)
                    self.stop_reason = "error"
                    self._log(f"[error ] {exc}")
                    break

                reason = str(result.get("exitReason") or "finish")
                seeds = list(result.get("seedsExpanded") or [])
                self.sessions.append(
                    {
                        "index": self.session_index,
                        "runId": result.get("runId"),
                        "exitReason": reason,
                        "requestsUsed": result.get("requestsUsed") or 0,
                        "seedsExpanded": seeds,
                        "finishedAt": _now(),
                    }
                )
                self.sessions = self.sessions[-20:]
                self.current = None
                self._log(
                    f"[session] {self.session_index} exit={reason}  "
                    f"requests={result.get('requestsUsed') or 0}  seeds={len(seeds)}"
                )
                if not self.continuous or reason not in CONTINUE_REASONS:
                    self.stop_reason = reason
                    break
                if not await self._pause(self._pause_s):
                    self.stop_reason = "stopped"
                    break
        finally:
            self.phase = "idle"
            self.current = None

    async def _pause(self, seconds: float) -> bool:
        """Wait between sessions. False means stop was requested."""
        assert self.interrupt is not None
        steps = int(seconds / 0.2)
        for _ in range(max(1, steps)):
            if self.interrupt.requested:
                return False
            await asyncio.sleep(0.2)
        return not self.interrupt.requested

    def _on_agent_log(self, line: str) -> None:
        text = line.strip()
        if self.current is not None:
            run_id = _RUN_ID.match(text)
            if run_id:
                self.current["runId"] = run_id.group(1)
            picked = _PICK.match(text)
            if picked:
                self.current["seed"] = picked.group(1)
            req = _REQ.search(text)
            if req:
                self.current["requestsUsed"] = int(req.group(1))
                self.current["budgetLeft"] = int(req.group(2))
        self._log(text)

    def _log(self, line: str) -> None:
        stamp = datetime.now().strftime("%H:%M:%S")
        self.logs.append(f"{stamp}  {line}")


def _unavailable(platform: str) -> dict[str, Any]:
    return {
        "platform": platform,
        "available": False,
        "phase": "unavailable",
        "stopReason": None,
        "error": None,
        "continuous": False,
        "startedAt": None,
        "sessionIndex": 0,
        "current": None,
        "sessions": [],
        "logs": [],
    }


class CrawlFleet:
    """One director per platform. Two platforms run at the same time.

    A platform with no director is selectable and reports that it has no crawler.
    Starting it does not stop a platform that is already walking.
    """

    def __init__(self, directors: dict[str, CrawlDirector | None]) -> None:
        self.directors = {p: directors.get(p) for p in CRAWL_PLATFORMS}

    @classmethod
    def single(cls, director: CrawlDirector) -> CrawlFleet:
        return cls({"tiktok": director})

    def snapshot(self) -> dict[str, Any]:
        crawls: dict[str, Any] = {}
        for platform, director in self.directors.items():
            if director is None:
                crawls[platform] = _unavailable(platform)
                continue
            snap = director.snapshot()
            snap["platform"] = platform
            snap["available"] = True
            crawls[platform] = snap
        # Top-level fields stay the TikTok crawl so older clients keep working.
        primary = dict(crawls["tiktok"])
        primary["crawls"] = crawls
        return primary

    def start(
        self,
        *,
        platforms: list[str] | None = None,
        max_requests: int = DEFAULT_MAX_REQUESTS,
        continuous: bool = True,
        goal: str | None = None,
    ) -> dict[str, Any]:
        chosen = [str(p) for p in (platforms or ["tiktok"])]
        if not chosen:
            raise ValueError("플랫폼을 고르세요")
        unknown = [p for p in chosen if p not in self.directors]
        if unknown:
            raise ValueError("알 수 없는 플랫폼: " + ", ".join(unknown))
        notes: list[str] = []
        started: list[str] = []
        for platform in chosen:
            director = self.directors[platform]
            if director is None:
                notes.append(f"{platform}: 크롤러가 없습니다")
                continue
            if director.phase in {"running", "stopping"}:
                notes.append(f"{platform}: 이미 크롤 중입니다")
                continue
            director.start(max_requests=max_requests, continuous=continuous, goal=goal)
            started.append(platform)
        if not started:
            if notes and all(self.directors[p] is None for p in chosen):
                raise ValueError(notes[0])
            raise RuntimeError(notes[0] if notes else "crawl is already running")
        snap = self.snapshot()
        if notes:
            snap["startErrors"] = notes
        snap["started"] = started
        return snap

    def stop(self, platforms: list[str] | None = None) -> dict[str, Any]:
        if platforms is None:
            targets = [
                p
                for p, director in self.directors.items()
                if director is not None and director.phase == "running"
            ]
        else:
            unknown = [p for p in platforms if p not in self.directors]
            if unknown:
                raise ValueError("알 수 없는 플랫폼: " + ", ".join(unknown))
            targets = list(platforms)
        for platform in targets:
            director = self.directors[platform]
            if director is not None:
                director.stop()
        return self.snapshot()
