"""What a seed pick is allowed to cost.

The ranking joins every follow edge that points at a candidate, so the work
tracks the size of the candidate pool rather than the size of the answer. Left
unbounded it grew with the table until one pick ran for minutes, filled the
pooler the web app shares, and campaign routes started answering 500.
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))

from ascent.graph.store import (  # noqa: E402
    ACQUIRE_TIMEOUT_S,
    CANDIDATE_POOL_CAP,
    PgGraphStore,
)


class _CapturingPool:
    def __init__(self) -> None:
        self.sql: list[str] = []
        self.timeouts: list[float | None] = []

    def acquire(self, *, timeout: float | None = None) -> "_CapturingPool":
        self.timeouts.append(timeout)
        return self

    async def __aenter__(self) -> "_CapturingPool":
        return self

    async def __aexit__(self, *exc: object) -> None:
        return None

    async def fetch(self, sql: str, *params: object) -> list[dict]:
        self.sql.append(sql)
        return []


async def test_the_candidate_pool_is_cut_before_the_edge_join() -> None:
    pool = _CapturingPool()
    await PgGraphStore.from_pool(pool).candidates(niche="ugc")
    sql = pool.sql[0]

    cap = sql.index(f"LIMIT {CANDIDATE_POOL_CAP}")
    assert cap < sql.index("tiktok_follow_edges"), (
        "capping after the join still reads every edge, which is the cost that "
        "took production down"
    )
    assert cap < sql.index("seed_rate AS ("), "the cap belongs to cand, not to a later CTE"


async def test_the_cap_keeps_the_order_the_ranking_breaks_ties_with() -> None:
    """Which rows survive the cut is a choice, not an accident. Taking them in
    the tiebreak order means a `cheapest` pick ranks the cheapest accounts to
    expand rather than an arbitrary N of them."""
    pool = _CapturingPool()
    await PgGraphStore.from_pool(pool).candidates(sort="cheapest")
    cand = pool.sql[0].split("seed_rate AS (")[0]
    assert "(following IS NULL)::int ASC, following ASC" in cand


async def test_a_seed_pick_gives_up_rather_than_queue_for_a_connection() -> None:
    """The statement cap only starts once a statement runs. The three and a
    half minutes a pick once took were spent waiting for a connection, which
    asyncpg does without limit unless told otherwise."""
    pool = _CapturingPool()
    await PgGraphStore.from_pool(pool).candidates()
    assert pool.timeouts == [ACQUIRE_TIMEOUT_S]
