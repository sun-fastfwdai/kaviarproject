"""The crawl loop: an LLM picking seeds, tools doing the walking.

Reuses :func:`ascent.agent.conversation.run_conversation` — same ReAct loop as
the chat CM, different toolset, no chat session. One extra wrapper around it:
``run_conversation`` stops at ``max_iterations`` LLM calls, but a crawl is
longer than any single turn, so when the loop hits that ceiling without the
model having called ``finish_crawl`` we kick it again with a short digest of
what has happened. Budget, quota and interrupt are checked between kicks, so
the crawl cannot outrun its limits no matter what the model does.
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any, Callable

from ..agent.conversation import Interruptible, run_conversation
from ..agent.llm import LLMClient
from ..tools.registry import registry
from .memo import read_memo
from .tikhub import TikHubClient
from .tools import GRAPH_TOOLSET, GraphRun, GraphToolContext

__all__ = ["DEFAULT_GOAL", "build_system_prompt", "close_session", "run_graph_agent"]

logger = logging.getLogger("ascent.graph.agent")

INSTRUCTIONS_PATH = Path(__file__).with_name("INSTRUCTIONS.md")

DEFAULT_GOAL = (
    "US UGC and beauty creators (not salons or shops); an email is a plus"
)

_FALLBACK_INSTRUCTIONS = (
    "You grow our TikTok creator database by walking following lists. Read the "
    "database with get_crawl_status, take the top row from list_seed_candidates "
    "(UGC or beauty creators; never beauty businesses), then expand_following on "
    "them. Repeat until the budget runs out. Rarely update the harvest memo "
    "(at most once per session)."
)

_GUIDELINES = """\
Operating rules:
- One seed at a time. Call expand_following, read the summary, then pick again.
- If get_crawl_status reports an in_progress seed, expand that one first.
- Never expand the same account twice, and never invent a handle: only use
  usernames that came back from list_seed_candidates or get_crawl_status.
- Seeds are UGC accounts or beauty creators, never beauty businesses. Take the
  top row of list_seed_candidates; if it is empty, raise max_expand_cost_pages.
- A weak harvest is recorded, not a stop. Keep crawling with the next top row.
- Do not call update_harvest_memo between ordinary seeds. At most once per
  session, and only if the playbook rule itself must change.
- Call finish_crawl only for spent budget, spent quota, or no candidates left.
- Keep your text between tool calls to one short line. No summaries until the end."""


def build_system_prompt(instructions_path: Path | str | None = None) -> str:
    path = Path(instructions_path) if instructions_path else INSTRUCTIONS_PATH
    try:
        instructions = path.read_text(encoding="utf-8").strip() or _FALLBACK_INSTRUCTIONS
    except OSError:
        instructions = _FALLBACK_INSTRUCTIONS
    memo = read_memo()
    return "\n".join(
        [
            "# Instructions",
            instructions,
            "",
            "# Harvest memo (read-only unless playbook must change; max 1 update/session)",
            memo,
            "",
            "# Operating rules",
            _GUIDELINES,
        ]
    ).strip()


def _kickoff_message(goal: str, max_requests: int, quota: int) -> str:
    return (
        f"Continue growing the creator DB. Goal: {goal}\n"
        f"Budget this session: {max_requests} TikHub requests (balance {quota}).\n"
        "Start with get_crawl_status. Seed UGC and beauty creators, never beauty "
        "businesses. Spend turns on expand_following, "
        "not on the harvest memo."
    )


def _continue_message(run: GraphRun) -> str:
    seeds = ", ".join(f"@{s}" for s in run.seeds_expanded[-5:]) or "none yet"
    return (
        f"Keep going. Requests left: {run.budget_left} of {run.max_requests}. "
        f"Seeds expanded this session: {seeds}. "
        "Pick the next UGC seed and expand it. Skip the memo."
    )


async def run_graph_agent(
    *,
    llm: LLMClient,
    store: Any,
    client: TikHubClient,
    max_requests: int,
    goal: str | None = None,
    instructions_path: Path | str | None = None,
    on_log: Callable[[str], None] | None = None,
    interrupt: Interruptible | None = None,
    max_iterations: int = 12,
    max_kicks: int = 40,
    run_id: str | None = None,
) -> dict[str, Any]:
    """Run one crawl session. Returns the GraphAgentOutput payload."""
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
        llm=llm,
        on_log=log,
    )
    log(f"run {run_id}  goal: {goal}")
    log(f"quota {quota} requests")

    ctx = GraphToolContext(
        session_key=f"graph:{run_id}",
        session_id=run_id,
        campaign_id=None,
        store=None,  # graph tools use run.store; the chat session store is unused
        skills_dir="",
        interrupt=interrupt,
        max_iterations=max_iterations,
        run=run,
    )
    tools = registry.get_definitions(GRAPH_TOOLSET)
    system_prompt = build_system_prompt(instructions_path)

    exit_reason = "iteration_cap"
    reply = ""
    idle_kicks = 0

    for kick in range(max_kicks):
        message = (
            _kickoff_message(goal, max_requests, quota) if kick == 0 else _continue_message(run)
        )
        before = run.requests_used
        result = await run_conversation(
            llm=llm,
            tools=tools,
            registry=registry,
            system_prompt=system_prompt,
            user_message=message,
            conversation_history=[],
            ctx=ctx,
            max_iterations=max_iterations,
            interrupt=interrupt,
        )
        reply = result.get("reply") or reply

        if run.finished:
            exit_reason = (
                run.exit_reason
                if run.exit_reason in {"budget", "no_quota", "no_candidates"}
                else "finish"
            )
            break
        if interrupt is not None and interrupt.requested:
            exit_reason = "stopped"
            break
        if run.budget_left <= 0:
            exit_reason = "budget"
            break
        if run.quota <= 0:
            exit_reason = "no_quota"
            break

        # A kick that spent no requests means the model is talking instead of
        # crawling. One more chance, then stop rather than burn the budget on
        # LLM calls that never reach TikHub.
        #
        # Requests, not seeds expanded: roughly a fifth of the accounts we pick
        # turn out to hide their following list, and a locked pick still costs a
        # request and still gets recorded so it is never picked again. Counting
        # seeds called a run of unlucky picks "no candidates" and ended a session
        # with thousands of untouched candidates left.
        idle_kicks = idle_kicks + 1 if run.requests_used == before else 0
        if idle_kicks >= 2:
            exit_reason = "no_candidates"
            reply = reply or "Stopped: two turns without spending any requests."
            break

    # Optional bio enrich only if opted in — never drain a multi-k queue on the
    # hot path; cap so shutdown cannot stall for minutes.
    from .tools import _flush_enrichment

    if run.enrich_during_crawl and run.enrich_queue:
        # Cap: at most 3 batches (~120 bios) at session end.
        leftover = run.enrich_queue[run.enrich_batch_size * 3 :]
        run.enrich_queue = run.enrich_queue[: run.enrich_batch_size * 3]
        await _flush_enrichment(run, force=True)
        if leftover:
            log(f"[enrich] skipped {len(leftover)} queued bios (use enrich-location CLI)")
        if run.enrich_filled:
            log(f"[enrich] session located={run.enrich_filled}")

    return await close_session(run, exit_reason=exit_reason, reply=reply)


async def close_session(run: GraphRun, *, exit_reason: str, reply: str) -> dict[str, Any]:
    """Record the run as finished and build the GraphAgentOutput payload."""
    counts = await run.store.counts()
    await run.store.finish_run(
        run.run_id,
        requests_used=run.requests_used,
        seeds_expanded=len(run.seeds_expanded),
        exit_reason=exit_reason,
        note=reply[:500] if reply else exit_reason,
    )
    run.log(
        f"[done  ] exit={exit_reason}  requests={run.requests_used}  "
        f"seeds={len(run.seeds_expanded)}  accounts={counts.get('total', 0)}"
    )
    return {
        "exitReason": exit_reason,
        "runId": run.run_id,
        "requestsUsed": run.requests_used,
        "seedsExpanded": list(run.seeds_expanded),
        "accounts": {
            "total": counts.get("total", 0),
            "ugc": counts.get("ugc", 0),
            "beauty": counts.get("beauty", 0),
            "withEmail": counts.get("with_email", 0),
        },
        "byMetro": counts.get("by_metro", {}),
        "reply": reply,
    }
