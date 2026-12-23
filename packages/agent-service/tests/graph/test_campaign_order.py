"""Campaign search order. A paid search keeps the contactable-first ranking.
An unfunded search leads with the smallest follower count.
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))

from ascent.graph.store import MIN_CAMPAIGN_VIDEOS, PgGraphStore, campaign_order_by  # noqa: E402


class _CapturingPool:
    def __init__(self) -> None:
        self.sql: list[str] = []

    def acquire(self) -> "_CapturingPool":
        return self

    async def __aenter__(self) -> "_CapturingPool":
        return self

    async def __aexit__(self, *exc: object) -> None:
        return None

    async def fetch(self, sql: str, *params: object) -> list[dict]:
        self.sql.append(sql)
        return []


def test_paid_search_breaks_ties_with_more_followers() -> None:
    sql = campaign_order_by(prefer_smallest=False)
    assert sql.index("a.followers DESC") > sql.index("a.engagement_rate")
    assert "a.followers ASC" not in sql


def test_unfunded_search_leads_with_the_smallest_real_follower_count() -> None:
    """`followers` defaults to 0 until the crawl expands an account, so a
    plain ASC led with every account we know nothing about and the board
    opened on rows reading 0 팔로워 · 0.0% ER. An unknown sorts last."""
    sql = campaign_order_by(prefer_smallest=True)
    assert sql.startswith("NULLIF(a.followers, 0) ASC NULLS LAST")
    assert "a.followers ASC" not in sql
    assert "a.followers DESC" not in sql


async def test_campaign_search_skips_accounts_with_too_few_videos() -> None:
    pool = _CapturingPool()
    await PgGraphStore.from_pool(pool).campaign_candidates(min_followers=1000, max_followers=0)
    assert MIN_CAMPAIGN_VIDEOS == 10
    assert f"a.videos >= {MIN_CAMPAIGN_VIDEOS}" in pool.sql[0]
