"""The crawl loop without a model: always walk the best-scoring seed next.

Once candidates are ranked by predicted harvest (``seed_score``), the LLM's
job reduced to taking the top row, and it did that slower, at a price, and with
failure modes the agent loop had to guard against (talking instead of
crawling, finishing while candidates remained). This loop takes the top row
itself. Every walking rule — page cap, early aborts, resume, locks — lives in
:func:`expand_seed`, which both loops share.
"""

from __future__ import annotations

from typing import Any, Callable

from ..agent.conversation import Interruptible
from .agent import DEFAULT_GOAL, close_session
from .tikhub import PAGE_SIZE, TikHubClient
from .tools import MAX_PAGES_PER_SEED, GraphRun, expand_seed

__all__ = ["MAX_ERRORS_IN_A_ROW", "run_graph_scheduler"]

#: Consecutive seeds TikHub refused before the session gives up. One failure
#: is usually that account; several in a row is the API or the key.
MAX_ERRORS_IN_A_ROW = 5


async def _next_seed(run: GraphRun, skip: set[str]) -> dict[str, Any] | None:
    in_progress = await run.store.in_progress_seed()
    if in_progress is not None and in_progress.username not in skip:
        return {"username": in_progress.username, "resume": True}
    # Short lists first; past the page cap a long list is walked only partway,
    # so it is the fallback once no short one is left.
    for max_following in (MAX_PAGES_PER_SEED * PAGE_SIZE, 0):
        rows = await run.store.candidates(
            niche="ugc", limit=len(skip) + 5, max_following=max_following, sort="cheapest"
        )
        for row in rows:
            if row["username"] not in skip:
                return row
    return None


def _why(row: dict[str, Any]) -> str:
    if row.get("resume"):
        return "resume"
    rate = row.get("neighbour_target_rate")
    return (
        f"score={row.get('seed_score')}  "
        f"neighbours={'-' if rate is None else f'{rate:.0%}'}x{row.get('listed_by_seeds', 0)}  "
        f"geo={row.get('geo')}  followers={row.get('followers')}  "
        f"cost={row.get('expand_cost_pages')}"
    )


async def run_graph_scheduler(
    *,
    store: Any,
    client: TikHubClient,
    max_requests: int,
    goal: str | None = None,
    on_log: Callable[[str], None] | None = None,
    interrupt: Interruptible | None = None,
    run_id: str | None = None,
) -> dict[str, Any]:
    """Run one crawl session. Returns the same payload as ``run_graph_agent``."""
    goal = goal or DEFAULT_GOAL
    log = on_log or (lambda _line: None)

    quota = await client.balance()
    run_id = run_id or await store.create_run(goal, max_requests)
    run = GraphRun(
        run_id=run_id,
        goal=goal,
        max_requests=max_requests,
        store=store,
        client=client,
        quota=quota,
        on_log=log,
    )
    log(f"run {run_id}  picker: score")
    log(f"quota {quota} requests")

    skip: set[str] = set()
    errors_in_a_row = 0
    exit_reason = "no_candidates"
    while True:
        if interrupt is not None and interrupt.requested:
            exit_reason = "stopped"
            break
        if run.budget_left <= 0:
            exit_reason = "budget"
            break
        if run.quota <= 0:
            exit_reason = "no_quota"
            break

        row = await _next_seed(run, skip)
        if row is None:
            exit_reason = "no_candidates"
            break
        username = row["username"]
        log(f"[score ] @{username}  {_why(row)}")

        result = await expand_seed(run, username, interrupt=interrupt)
        if "error" in result:
            skip.add(username)
            errors_in_a_row += 1
            log(f"[skip  ] @{username}  {result['error']}")
            if errors_in_a_row >= MAX_ERRORS_IN_A_ROW:
                exit_reason = "error"
                break
            continue
        errors_in_a_row = 0

    reply = {
        "budget": "Request budget spent.",
        "no_quota": "TikHub balance is empty.",
        "no_candidates": "No unexpanded UGC seed left.",
        "stopped": "Stopped on request.",
        "error": f"TikHub refused {MAX_ERRORS_IN_A_ROW} seeds in a row.",
    }[exit_reason]
    return await close_session(run, exit_reason=exit_reason, reply=reply)
