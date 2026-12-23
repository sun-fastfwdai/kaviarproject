"""The control loop chains sessions and stops when asked."""

from __future__ import annotations

import asyncio
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))

from ascent.graph.service import CrawlDirector  # noqa: E402


def _result(reason: str, *, run_id: str = "run-1", requests: int = 3) -> dict:
    return {
        "exitReason": reason,
        "runId": run_id,
        "requestsUsed": requests,
        "seedsExpanded": ["ada"],
        "reply": reason,
    }


async def test_budget_starts_another_session_until_a_hard_stop() -> None:
    reasons = ["budget", "no_candidates"]
    seen: list[int] = []

    async def run_session(*, max_requests, on_log, interrupt, **_kwargs):
        seen.append(max_requests)
        on_log(f"run run-{len(seen)}  goal: test")
        on_log("[pick  ] @ada")
        on_log(f"[page  ] 1  n=30 new=10 ugc=12 beauty=1 email=1 metro=1 (req 1, left {max_requests - 1})")
        assert not interrupt.requested
        return _result(reasons.pop(0), run_id=f"run-{len(seen)}")

    director = CrawlDirector(run_session, pause_s=0)
    director.start(max_requests=50, continuous=True)
    assert director.task is not None
    await director.task

    assert seen == [50, 50]
    snap = director.snapshot()
    assert snap["phase"] == "idle"
    assert snap["stopReason"] == "no_candidates"
    assert [s["exitReason"] for s in snap["sessions"]] == ["budget", "no_candidates"]
    assert snap["logs"][-1].endswith("exit=no_candidates  requests=3  seeds=1")


async def test_one_session_when_continuous_is_off() -> None:
    calls = 0

    async def run_session(*, on_log, **_kwargs):
        nonlocal calls
        calls += 1
        on_log("run only  goal: test")
        return _result("budget")

    director = CrawlDirector(run_session, pause_s=0)
    director.start(max_requests=10, continuous=False)
    assert director.task is not None
    await director.task
    assert calls == 1
    assert director.snapshot()["stopReason"] == "budget"


async def test_stop_interrupts_the_session_in_flight() -> None:
    started = asyncio.Event()

    async def run_session(*, on_log, interrupt, **_kwargs):
        on_log("run live  goal: test")
        on_log("[pick  ] @bea")
        started.set()
        while not interrupt.requested:
            await asyncio.sleep(0.01)
        return _result("stopped", requests=1)

    director = CrawlDirector(run_session, pause_s=0)
    director.start()
    await started.wait()
    snap = director.stop()
    assert snap["phase"] == "stopping"
    assert director.task is not None
    await director.task
    done = director.snapshot()
    assert done["phase"] == "idle"
    assert done["stopReason"] == "stopped"
    assert done["current"] is None


async def test_page_log_updates_the_live_session() -> None:
    async def run_session(*, on_log, **_kwargs):
        on_log("run abc  goal: test")
        on_log("[pick  ] @cec")
        on_log("[page  ] 2  n=30 new=4 ugc=8 beauty=2 email=1 metro=3 (req 4, left 16)")
        return _result("no_quota", run_id="abc", requests=4)

    director = CrawlDirector(run_session, pause_s=0)
    holder: dict = {}

    async def run_session_and_capture(**kwargs):
        task = asyncio.create_task(run_session(**kwargs))
        await asyncio.sleep(0)
        holder["snap"] = director.snapshot()
        return await task

    director._run_session = run_session_and_capture  # type: ignore[method-assign]
    director.start(max_requests=20, continuous=False)
    assert director.task is not None
    await director.task
    current = holder["snap"]["current"]
    assert current["runId"] == "abc"
    assert current["seed"] == "cec"
    assert current["requestsUsed"] == 4
    assert current["budgetLeft"] == 16


async def test_start_twice_is_refused() -> None:
    gate = asyncio.Event()

    async def run_session(*, interrupt, **_kwargs):
        await gate.wait()
        return _result("stopped" if interrupt.requested else "budget")

    director = CrawlDirector(run_session, pause_s=0)
    director.start()
    try:
        director.start()
    except RuntimeError as exc:
        assert "already running" in str(exc)
    else:
        raise AssertionError("second start must fail")
    finally:
        director.stop()
        gate.set()
        assert director.task is not None
        await director.task


async def test_agent_error_stops_the_loop() -> None:
    async def run_session(**_kwargs):
        raise RuntimeError("tikhub down")

    director = CrawlDirector(run_session, pause_s=0)
    director.start(continuous=True)
    assert director.task is not None
    await director.task
    snap = director.snapshot()
    assert snap["phase"] == "idle"
    assert snap["stopReason"] == "error"
    assert "tikhub down" in (snap["error"] or "")
