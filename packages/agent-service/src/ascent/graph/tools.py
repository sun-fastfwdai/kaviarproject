"""The graph agent's toolset.

Division of labour, per the plan: the model picks which account to expand and
when to stop; the tools enforce everything that must not be left to judgement —
the request budget, a commit after every page, never re-expanding a seed, and
finishing an interrupted seed from its stored ``page_id`` rather than starting
a new one.

Registered under the ``graph`` toolset, deliberately not in ``CM_TOOLSET``:
walking twenty following pages takes minutes and has no business inside a chat
turn.
"""

from __future__ import annotations

import json
import logging
import os
from dataclasses import dataclass, field
from typing import Any, Callable

from ..tools.registry import ToolContext, registry, tool_error
from .location_llm import ENRICH_BATCH_SIZE, extract_bio_enrichment
from .memo import MAX_MEMO_CHARS, read_memo, write_memo
from .store import tag_accounts
from .tikhub import PAGE_SIZE, OutOfQuota, PrivateFollowing, TikHubClient, TikHubError

__all__ = [
    "GRAPH_TOOLSET",
    "GraphRun",
    "GraphToolContext",
    "MAX_PAGES_PER_SEED",
    "MIN_PAGES_BEFORE_ABORT",
    "MIN_UGC_RATE",
    "FIRST_PAGE_MIN_UGC_RATE",
    "expand_seed",
    "COLLAPSE_WINDOW",
    "COLLAPSE_RATIO",
    "COLLAPSE_BASELINE",
    "harvest_collapse_note",
]

logger = logging.getLogger("ascent.graph.tools")

GRAPH_TOOLSET: list[str] = [
    "get_crawl_status",
    "list_seed_candidates",
    "expand_following",
    "read_harvest_memo",
    "update_harvest_memo",
    "finish_crawl",
]

#: Hard stop per seed. Past ~25 pages UGC on the page falls from ~39% to ~23%
#: and keeps dropping; long walks also burn the session on one corner of the
#: graph. Override with ``GRAPH_MAX_SEED_PAGES``.
MAX_PAGES_PER_SEED = max(1, int(os.environ.get("GRAPH_MAX_SEED_PAGES", "25")))

#: After this many pages, bail if the seed's UGC share is below ``MIN_UGC_RATE``.
#: Good UGC seeds land ~30–40% on early pages; ≤20% means the wrong neighbourhood
#: — pass the seed rather than keep diluting the DB.
MIN_PAGES_BEFORE_ABORT = max(1, int(os.environ.get("GRAPH_MIN_PAGES_BEFORE_ABORT", "3")))
MIN_UGC_RATE = float(os.environ.get("GRAPH_MIN_UGC_RATE", "0.20"))

#: A fresh walk whose first page is below this UGC share stops there. Of 1.2k
#: seeds that opened under 5%, 99% finished under 20% anyway; waiting for page
#: 3 only paid two more requests to learn it.
FIRST_PAGE_MIN_UGC_RATE = float(os.environ.get("GRAPH_FIRST_PAGE_MIN_UGC_RATE", "0.05"))
#: Fewest accounts on that first page before it is trusted to judge the seed.
FIRST_PAGE_MIN_ACCOUNTS = 15

#: Mid-walk collapse: compare the first ``COLLAPSE_WINDOW`` pages to the latest
#: window. A niche that started ≥ ``COLLAPSE_BASELINE`` and fell to
#: ≤ ``COLLAPSE_RATIO`` of that early rate is treated as collapsed. Abort only
#: when every niche that was strong early has collapsed — so a beauty-rich
#: tail after UGC dies still keeps walking.
COLLAPSE_WINDOW = max(2, int(os.environ.get("GRAPH_COLLAPSE_WINDOW", "3")))
COLLAPSE_RATIO = float(os.environ.get("GRAPH_COLLAPSE_RATIO", "0.55"))
COLLAPSE_BASELINE = float(os.environ.get("GRAPH_COLLAPSE_BASELINE", "0.18"))

#: Bio LLM enrich used to run between seeds and became the crawl bottleneck —
#: short seeds finish in a few TikHub calls, then wait on a 40-bio nano call
#: while the queue grows past 1k. Default off: heuristics tag what they can;
#: run ``python -m ascent.graph enrich-location`` offline. Set
#: ``GRAPH_ENRICH_DURING_CRAWL=1`` to opt back in (still only flushes at
#: session end, never mid-seed).
ENRICH_DURING_CRAWL = os.environ.get("GRAPH_ENRICH_DURING_CRAWL", "").strip().lower() in {
    "1",
    "true",
    "yes",
    "on",
}


def harvest_collapse_note(curve: list[dict[str, Any]]) -> str | None:
    """Return a note when the target share of a list has clearly fallen off.

    Needs two non-overlapping windows (early vs recent). Only a list that
    started strong counts, so a seed that was weak all along is left to the
    low-rate abort instead of being called a collapse.
    """
    w = COLLAPSE_WINDOW
    if len(curve) < w * 2:
        return None

    def _rate(pages: list[dict[str, Any]]) -> tuple[int, float]:
        n = sum(int(p.get("n") or 0) for p in pages)
        if n <= 0:
            return 0, 0.0
        target = sum(int(p.get("target") or 0) for p in pages) / n
        return n, target

    early_n, early = _rate(curve[:w])
    recent_n, recent = _rate(curve[-w:])
    # ~one full TikHub page per window slot; refuse to judge on noise.
    if early_n < w * 15 or recent_n < w * 15:
        return None
    if early < COLLAPSE_BASELINE or recent > early * COLLAPSE_RATIO:
        return None
    return f"niche_collapse target {early:.0%}->{recent:.0%}"


@dataclass
class GraphRun:
    """Mutable state for one crawl session, shared by every tool call."""

    run_id: str
    goal: str
    max_requests: int
    store: Any  # PgGraphStore or a test double with the same methods
    client: TikHubClient
    quota: int = 0
    requests_used: int = 0
    seeds_expanded: list[str] = field(default_factory=list)
    #: Ids looked up this session. A seed the budget cut short comes back for a
    #: second expand call, and the store cannot help if the account was never in
    #: it — the very first seed of all is nobody's follower yet.
    sec_uids: dict[str, str] = field(default_factory=dict)
    #: Cheap LLM used only to enrich bios heuristics left blank. Optional so
    #: unit tests that never set it skip enrichment entirely.
    llm: Any = None
    #: Accounts waiting for a batched bio enrichment call. Heuristics already
    #: ran; these are the leftovers (no metro + non-empty bio).
    enrich_queue: list[dict[str, str]] = field(default_factory=list)
    enrich_seen: set[str] = field(default_factory=set)
    enrich_batch_size: int = ENRICH_BATCH_SIZE
    enrich_filled: int = 0
    #: When False (default), skip bio-LLM queueing so TikHub paging stays hot.
    enrich_during_crawl: bool = ENRICH_DURING_CRAWL
    finished: bool = False
    exit_reason: str | None = None
    note: str = ""
    on_log: Callable[[str], None] | None = None
    #: Caps memo rewrites so the model cannot burn turns rewriting the playbook
    #: after every good seed. One update per session is enough.
    memo_updates: int = 0
    memo_updates_max: int = 1

    @property
    def budget_left(self) -> int:
        return max(0, self.max_requests - self.requests_used)

    def log(self, line: str) -> None:
        if self.on_log:
            self.on_log(line)


def _queue_enrichment(run: GraphRun, rows: list[Any]) -> None:
    """Queue bios heuristics could not place, for one batched LLM call later."""
    if run.llm is None or not run.enrich_during_crawl:
        return
    for row in rows:
        username = row.raw.username
        if username in run.enrich_seen:
            continue
        if row.tags.metro:
            continue
        bio = (row.raw.bio or "").strip()
        name = (row.raw.name or "").strip()
        if not bio and not name:
            continue
        run.enrich_seen.add(username)
        run.enrich_queue.append(
            {"username": username, "name": name or username, "bio": bio}
        )


async def _flush_enrichment(run: GraphRun, *, force: bool = False) -> None:
    """Spend cheap LLM calls on bios heuristics left without a metro.

    Cost control:
    - heuristics run first (free); only unresolved bios are queued
    - one tool call covers ``enrich_batch_size`` accounts (default 40)
    - topics ride along on the same call — no second spend for keywords
    """
    if run.llm is None or not run.enrich_queue:
        return
    while run.enrich_queue:
        if not force and len(run.enrich_queue) < run.enrich_batch_size:
            return
        batch = run.enrich_queue[: run.enrich_batch_size]
        del run.enrich_queue[: run.enrich_batch_size]
        results = await extract_bio_enrichment(rows=batch, llm=run.llm)
        filled = 0
        for guess in results:
            if not guess.metro and not guess.topics:
                continue
            await run.store.apply_bio_enrichment(
                guess.username,
                city=guess.city,
                metro=guess.metro,
                topics=guess.topics or None,
            )
            if guess.metro:
                filled += 1
                run.enrich_filled += 1
        run.log(
            f"[enrich] batch={len(batch)}  located={filled}  "
            f"queued_left={len(run.enrich_queue)}"
        )
        if not force:
            return


@dataclass
class GraphToolContext(ToolContext):
    """ToolContext carrying the crawl session. ``store`` (the chat session
    store) is unused here — the graph tools talk to ``run.store``."""

    run: GraphRun | None = None


def _run(ctx: ToolContext) -> GraphRun:
    run = getattr(ctx, "run", None)
    if run is None:
        raise RuntimeError("graph tools require a GraphToolContext with a run")
    return run


def _ok(payload: dict[str, Any]) -> str:
    return json.dumps(payload, ensure_ascii=False)


# -- get_crawl_status --------------------------------------------------------


async def _handle_status(args: dict[str, Any], ctx: ToolContext) -> str:
    run = _run(ctx)
    counts = await run.store.counts()
    in_progress = await run.store.in_progress_seed()
    return _ok(
        {
            "accounts": counts,
            "budget": {
                "max_requests": run.max_requests,
                "used": run.requests_used,
                "left": run.budget_left,
                "tikhub_quota": run.quota,
            },
            "seeds_this_run": run.seeds_expanded,
            "recent_seeds": await run.store.recent_seeds(10),
            "in_progress": (
                {
                    "username": in_progress.username,
                    "pages_done": in_progress.pages_done,
                    "resumes_at_page": in_progress.pages_done + 1,
                }
                if in_progress
                else None
            ),
            "page_index_rates": await run.store.page_index_rates(20),
            "goal": run.goal,
            "harvest_memo_preview": read_memo()[:800],
        }
    )


# -- list_seed_candidates ----------------------------------------------------


async def _handle_candidates(args: dict[str, Any], ctx: ToolContext) -> str:
    run = _run(ctx)
    limit = min(int(args.get("limit") or 20), 50)
    niche = str(args.get("niche") or "any").strip().lower()
    if niche not in {"any", "ugc", "beauty", "both"}:
        niche = "any"
    # Default: hide seeds that would cost more pages than the hard cap. The
    # model can still ask for a higher ceiling when the short list is empty.
    raw_cost = args.get("max_expand_cost_pages")
    max_cost = MAX_PAGES_PER_SEED if raw_cost is None else int(raw_cost)
    max_following = max_cost * PAGE_SIZE if max_cost > 0 else 0
    rows = await run.store.candidates(
        niche=niche,
        limit=limit,
        min_followers=int(args.get("min_followers") or 0),
        max_followers=int(args.get("max_followers") or 0),
        max_following=max_following,
        sort=str(args.get("sort") or "cheapest"),
    )
    return _ok(
        {
            "count": len(rows),
            "candidates": rows,
            "niche": niche,
            "max_expand_cost_pages": max_cost,
        }
    )


# -- expand_following --------------------------------------------------------


async def _resolve_sec_uid(run: GraphRun, username: str) -> str:
    """The TikTok id needed to read a following list.

    Everyone we collected by crawling already has one — the following page hands
    it out — so this only pays for a profile call on accounts that arrived some
    other way, such as the bulk import. That call is not pure overhead: it also
    reports whether the following list is locked, which saves walking an account
    that would return nothing, and the follower/following counts, which is what
    fills in an unknown expansion cost.
    """
    stored = run.sec_uids.get(username) or await run.store.sec_uid(username)
    if stored:
        return stored

    profile = await run.client.profile(username)
    run.requests_used += 1
    run.quota -= 1
    await run.store.save_profile(
        username,
        sec_uid=profile.sec_uid,
        following=profile.following,
        followers=profile.followers,
        bio_link=profile.bio_link or None,
    )
    if profile.following_locked:
        raise PrivateFollowing(f"@{username} hides its following list")
    if profile.sec_uid:
        run.sec_uids[username] = profile.sec_uid
    return profile.sec_uid


async def _handle_expand(args: dict[str, Any], ctx: ToolContext) -> str:
    username = str(args.get("username") or "").strip().lstrip("@").lower()
    if not username:
        return tool_error("username is required")
    result = await expand_seed(_run(ctx), username, interrupt=getattr(ctx, "interrupt", None))
    if "error" in result:
        return tool_error(result["error"])
    return _ok(result)


async def expand_seed(run: GraphRun, username: str, *, interrupt: Any = None) -> dict[str, Any]:
    """Walk one seed. A refusal comes back as ``{"error": ...}`` with nothing spent."""
    if run.finished:
        return {"error": "crawl already finished; no more expansion"}

    state = await run.store.seed_state(username)
    if state is not None and state.status == "expanded":
        return {"error": f"@{username} is already expanded; pick someone else"}
    if state is not None and state.status == "locked":
        return {"error": f"@{username} has a locked following list; pick someone else"}

    # Beauty businesses and accounts that are neither UGC nor a beauty creator
    # are not seeds. Unknown handles (first-ever seed / resume) are still allowed.
    seedable = await run.store.account_is_seedable(username)
    if seedable is False:
        return {
            "error": f"@{username} is not a UGC or beauty creator; "
            "take the next row from list_seed_candidates."
        }

    if run.budget_left <= 0:
        return {"seed": username, "status": "budget", "pages": 0, "note": "no budget left"}
    if run.quota <= 0:
        return {"seed": username, "status": "no_quota", "pages": 0, "note": "TikHub balance is empty"}

    try:
        sec_uid = await _resolve_sec_uid(run, username)
    except PrivateFollowing:
        await run.store.lock_seed(username, "following list is private")
        run.log(f"[seed  ] @{username} locked (private following list)")
        return {"seed": username, "status": "locked", "pages": 0, "requests_used": 1}
    except OutOfQuota:
        run.quota = 0
        return {"seed": username, "status": "no_quota", "pages": 0}
    if not sec_uid:
        # The handle no longer exists (renamed or deleted). Recorded so no later
        # pick pays another profile call to find that out.
        await run.store.lock_seed(username, "handle could not be resolved on TikTok")
        return {"error": f"@{username} could not be resolved on TikTok; pick someone else"}

    page_id = state.page_id if state else None
    page_index = (state.pages_done if state else 0) + 1
    resumed_from = page_index if page_index > 1 else 0
    # Digits-only cursors belong to the web following API, which now 400s.
    # The app endpoint cannot resume them, so this seed starts at page 1.
    if page_id and str(page_id).isdigit():
        run.log(f"[seed  ] @{username} old cursor cannot be resumed; starting at page 1")
        page_id = None
        page_index = 1
        resumed_from = 0

    # Pre-cap resume of a long walk: finish without spending more requests.
    if page_index > MAX_PAGES_PER_SEED:
        await run.store.finish_seed(username, note=f"capped at {MAX_PAGES_PER_SEED} pages")
        run.seeds_expanded.append(username)
        run.log(f"[seed  ] @{username} capped (already past {MAX_PAGES_PER_SEED} pages)")
        return {
            "seed": username,
            "status": "expanded",
            "pages": 0,
            "resumed_from_page": resumed_from,
            "note": f"capped at {MAX_PAGES_PER_SEED} pages",
            "budget_left": run.budget_left,
        }

    await run.store.start_seed(username, run.run_id)
    run.log(f"[pick  ] @{username}" + (f"  resume page {page_index}" if resumed_from else ""))

    curve: list[dict[str, Any]] = []
    seen = new = ugc = beauty = email = metro = target = 0
    status = "expanded"
    note: str | None = None

    while True:
        if interrupt is not None and interrupt.requested:
            status = "stopped"
            break
        if run.budget_left <= 0:
            status = "budget"
            break
        if run.quota <= 0:
            status = "no_quota"
            break
        try:
            page = await run.client.following_page(sec_uid, page_id)
        except PrivateFollowing:
            # A public profile can still hide its following list, and TikHub
            # reports that inside a billed 200. Permanent for this account:
            # record it so no future run pays to discover the same thing.
            run.requests_used += 1
            run.quota -= 1
            await run.store.lock_seed(username, "following list is private")
            run.log(f"[seed  ] @{username} locked (private following list)")
            return {"seed": username, "status": "locked", "pages": 0, "requests_used": 1}
        except OutOfQuota:
            run.quota = 0
            status = "no_quota"
            break
        except TikHubError as exc:
            if not curve and (state is None or (state.pages_done == 0 and not state.page_id)):
                await run.store.release_unstarted_seed(username)
            run.log(f"[seed  ] @{username} tikhub: {exc}")
            return {"error": str(exc)}

        run.requests_used += 1
        run.quota -= 1
        rows = tag_accounts(page.users)
        stat = await run.store.commit_page(
            seed=username,
            page_index=page_index,
            rows=rows,
            next_page_id=page.next_page_id,
            run_id=run.run_id,
            requests_used=run.requests_used,
        )
        # Queue only — LLM enrich awaits at seed end so TikHub pages stay fast.
        _queue_enrichment(run, rows)
        curve.append(stat.as_dict())
        seen += stat.n
        new += stat.new_unique
        ugc += stat.ugc
        beauty += stat.beauty
        email += stat.email
        metro += stat.metro
        target += stat.target
        run.log(
            f"[page  ] {page_index}  n={stat.n} new={stat.new_unique} "
            f"target={stat.target} new_target={stat.new_target} ugc={stat.ugc} "
            f"beauty={stat.beauty} email={stat.email} us={stat.us} "
            f"(req {run.requests_used}, left {run.budget_left})"
        )

        if page_index >= MAX_PAGES_PER_SEED:
            note = f"capped at {MAX_PAGES_PER_SEED} pages"
            run.log(f"[seed  ] @{username} {note}")
            break
        if (
            page_index == 1
            and stat.n >= FIRST_PAGE_MIN_ACCOUNTS
            and (stat.target / stat.n) < FIRST_PAGE_MIN_UGC_RATE
        ):
            note = f"low_target_harvest {stat.target}/{stat.n} after 1p"
            run.log(f"[seed  ] @{username} abort: {note}")
            break
        if (
            page_index >= MIN_PAGES_BEFORE_ABORT
            and seen > 0
            and (target / seen) < MIN_UGC_RATE
        ):
            note = f"low_target_harvest {target}/{seen} after {page_index}p"
            run.log(f"[seed  ] @{username} abort: {note}")
            break
        collapse = harvest_collapse_note(curve)
        if collapse:
            note = collapse
            run.log(f"[seed  ] @{username} abort: {note}")
            break

        page_index += 1
        page_id = page.next_page_id
        if not page.has_more or not page_id or not page.users:
            break

    if status == "expanded":
        await run.store.finish_seed(username, note=note)
        run.seeds_expanded.append(username)

    # Do not await LLM enrich here — that was the crawl bottleneck (queue 1k+,
    # one nano batch between every short seed). Session-end flush is optional.

    run.log(
        f"[seed  ] @{username} {status}  {len(curve)}p  seen {seen}  new {new}  "
        f"target {target}  ugc {ugc}  beauty {beauty}  email {email}"
        + (f"  ({note})" if note else "")
    )
    return {
        "seed": username,
        "status": status,
        "pages": len(curve),
        "resumed_from_page": resumed_from,
        "requests_used": len(curve),
        "seen": seen,
        "new": new,
        "tags": {"ugc": ugc, "beauty": beauty, "email": email, "target": target},
        "target_rate": round(target / seen, 3) if seen else 0.0,
        "page_curve": curve,
        "budget_left": run.budget_left,
        "note": note,
    }


# -- harvest memo ------------------------------------------------------------


async def _handle_read_memo(args: dict[str, Any], ctx: ToolContext) -> str:
    return _ok({"memo": read_memo(), "max_chars": MAX_MEMO_CHARS})


async def _handle_update_memo(args: dict[str, Any], ctx: ToolContext) -> str:
    run = _run(ctx)
    if run.memo_updates >= run.memo_updates_max:
        return tool_error(
            f"memo already updated {run.memo_updates} time(s) this session "
            f"(max {run.memo_updates_max}). Keep expanding seeds; SQL has the rates."
        )
    content = str(args.get("content") or "").strip()
    if not content:
        return tool_error("content is required — rewrite the full memo body")
    try:
        stored = write_memo(content)
    except ValueError as exc:
        return tool_error(str(exc))
    run.memo_updates += 1
    run.log(f"[memo  ] updated ({len(stored)} chars, {run.memo_updates}/{run.memo_updates_max})")
    return _ok(
        {
            "saved": True,
            "chars": len(stored),
            "updates_this_session": run.memo_updates,
            "updates_max": run.memo_updates_max,
            "memo": stored,
        }
    )


# -- finish_crawl ------------------------------------------------------------


async def _no_candidates_blocked(run: GraphRun) -> str | None:
    """Refuse a false stop while a seed is mid-walk or UGC candidates remain.

    The model has called finish_crawl(no_candidates) immediately after picking
    an in-progress seed, which ends the continuous loop with zero requests.
    """
    in_progress = await run.store.in_progress_seed()
    if in_progress is not None:
        return (
            f"@{in_progress.username} is in progress "
            f"(resume page {in_progress.pages_done + 1}). "
            "Call expand_following on it. finish_crawl reason=no_candidates "
            "is only valid when no seed is in progress and list_seed_candidates is empty."
        )
    rows = await run.store.candidates(
        niche="ugc",
        limit=1,
        max_following=MAX_PAGES_PER_SEED * PAGE_SIZE,
    )
    if rows:
        return (
            "list_seed_candidates still has UGC accounts. "
            "expand_following the top one. "
            "Do not finish with no_candidates."
        )
    return None


async def _handle_finish(args: dict[str, Any], ctx: ToolContext) -> str:
    run = _run(ctx)
    reason = str(args.get("reason") or "done")
    note = str(args.get("note") or "")
    if reason == "no_candidates":
        blocked = await _no_candidates_blocked(run)
        if blocked:
            return tool_error(blocked)
    run.finished = True
    run.exit_reason = reason
    run.note = note
    run.log(f"[finish] {run.exit_reason} — {run.note}")
    return _ok({"finished": True, "exit_reason": run.exit_reason})


def register_graph_tools() -> None:
    registry.register(
        name="get_crawl_status",
        toolset="graph",
        emoji="📊",
        schema={
            "name": "get_crawl_status",
            "description": (
                "Read the creator DB and this session's budget: how many accounts we hold "
                "and how they are tagged, which seeds are already expanded, whether a seed "
                "was interrupted mid-walk, TikHub quota, the average harvest per "
                "following-page index, and a preview of the harvest memo. Costs nothing. "
                "Call this first."
            ),
            "parameters": {"type": "object", "properties": {}},
        },
        handler=_handle_status,
    )
    registry.register(
        name="list_seed_candidates",
        toolset="graph",
        emoji="🧭",
        schema={
            "name": "list_seed_candidates",
            "description": (
                "Unexpanded accounts worth seeding — UGC accounts and beauty creators, "
                "never beauty businesses (salons, shops) — best predicted harvest first. "
                "seed_score is the target value of the walked lists that contained the "
                "account (neighbour_target_rate, listed_by_seeds; an email-bearing "
                "target counts as 1.5) times the odds its own list is open. Accounts "
                "outside the US rank last. Each row also has followers, tags, city, "
                "region, geo, bio email, hearts_per_video, engagement_rate, and "
                "expand_cost_pages. Default niche=any (UGC or beauty creator); niche=ugc "
                "or niche=beauty narrows to that tag; niche=both requires both. "
                "By default only returns seeds whose known following list fits in the "
                "page cap "
                f"(expand_cost_pages <= {MAX_PAGES_PER_SEED}); pass a higher "
                "max_expand_cost_pages only when that list is empty. Read-only."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "niche": {
                        "type": "string",
                        "enum": ["any", "ugc", "beauty", "both"],
                        "description": (
                            "any (default): UGC or a beauty creator. ugc / beauty: that "
                            "tag only. both: must be ugc and beauty. Beauty businesses "
                            "are never returned."
                        ),
                    },
                    "min_followers": {"type": "integer"},
                    "max_followers": {"type": "integer"},
                    "max_expand_cost_pages": {
                        "type": "integer",
                        "description": (
                            f"Hide seeds whose known following list would take more than "
                            f"this many TikHub pages (following/{PAGE_SIZE}). "
                            f"Default {MAX_PAGES_PER_SEED}."
                        ),
                    },
                    "sort": {
                        "type": "string",
                        "enum": ["cheapest", "quality"],
                        "description": (
                            "Tie-break between equal seed_score values. cheapest (default) "
                            "puts the shortest following lists first; quality puts the "
                            "biggest accounts first."
                        ),
                    },
                    "limit": {"type": "integer", "description": "Default 20, max 50."},
                },
            },
        },
        handler=_handle_candidates,
    )
    registry.register(
        name="expand_following",
        toolset="graph",
        emoji="🕸️",
        schema={
            "name": "expand_following",
            "description": (
                "Walk one UGC or beauty creator's following list, committing each page "
                "to the DB before fetching the next. Refuses beauty businesses and "
                f"accounts that are neither. Hard-stops after {MAX_PAGES_PER_SEED} "
                f"pages; stops after page 1 if it is under "
                f"{int(FIRST_PAGE_MIN_UGC_RATE * 100)}% target, after "
                f"{MIN_PAGES_BEFORE_ABORT} pages if under {int(MIN_UGC_RATE * 100)}% "
                f"target, and mid-walk when the target rate clearly collapses over the "
                f"latest {COLLAPSE_WINDOW} pages "
                "versus the first window — then marks the seed expanded so it is not "
                f"retried. Costs one request per {PAGE_SIZE} people, plus one more if we "
                "have never looked this account up. Resumes an interrupted seed from its "
                "stored page. Returns the seed summary and the per-page harvest curve."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "username": {"type": "string", "description": "TikTok handle, no @."}
                },
                "required": ["username"],
            },
        },
        handler=_handle_expand,
    )
    registry.register(
        name="read_harvest_memo",
        toolset="graph",
        emoji="📝",
        schema={
            "name": "read_harvest_memo",
            "description": (
                "Read the living harvest playbook: what has been raising or killing UGC "
                "rate. Already partially included in the system prompt and get_crawl_status; "
                "call this when you need the full text before rewriting."
            ),
            "parameters": {"type": "object", "properties": {}},
        },
        handler=_handle_read_memo,
    )
    registry.register(
        name="update_harvest_memo",
        toolset="graph",
        emoji="✏️",
        schema={
            "name": "update_harvest_memo",
            "description": (
                "Rarely used. Replace the harvest memo (playbook + short dated log). "
                f"Hard-capped at 1 update per crawl session. Cap {MAX_MEMO_CHARS} chars. "
                "Only when a durable playbook rule must change — not after ordinary seeds. "
                "Prefer expand_following."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "content": {
                        "type": "string",
                        "description": (
                            "Full markdown memo to store. Keep Current playbook, then Log."
                        ),
                    }
                },
                "required": ["content"],
            },
        },
        handler=_handle_update_memo,
    )
    registry.register(
        name="finish_crawl",
        toolset="graph",
        emoji="🏁",
        schema={
            "name": "finish_crawl",
            "description": (
                "End this crawl session. Only for: the request budget is gone, TikHub "
                "quota is gone, or there is no unexpanded UGC or beauty creator left "
                "after raising the cost cap. A poor harvest is not a reason to stop."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "reason": {
                        "type": "string",
                        "enum": ["budget", "no_quota", "no_candidates", "done"],
                    },
                    "note": {"type": "string", "description": "One line: why you stopped."},
                },
                "required": ["reason"],
            },
        },
        handler=_handle_finish,
    )


register_graph_tools()
