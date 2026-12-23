"""Lifetime proxies from following-page stats."""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))

from ascent.graph.store import engagement_metrics  # noqa: E402


def test_engagement_rate_is_percent_of_avg_likes_over_followers() -> None:
    # 1000 hearts / 10 videos = 100 avg likes; / 2000 followers = 5%.
    hpv, er = engagement_metrics(hearts=1000, videos=10, followers=2000)
    assert hpv == 100.0
    assert er == 5.0


def test_missing_inputs_leave_metrics_null() -> None:
    assert engagement_metrics(hearts=100, videos=0, followers=1000) == (None, None)
    hpv, er = engagement_metrics(hearts=100, videos=10, followers=0)
    assert hpv == 10.0
    assert er is None
