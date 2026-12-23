"""Day buckets for the harvest chart. The SQL itself runs against Postgres."""

from __future__ import annotations

import os
import sys
from datetime import date

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))

from ascent.graph.store import fill_harvest_days  # noqa: E402


def test_missing_days_are_zero_and_oldest_first() -> None:
    today = date(2026, 9, 28)
    rows = [
        {"day": date(2026, 9, 28), "n": 4, "ugc": 3, "email": 1},
        {"day": date(2026, 9, 26), "n": 10, "ugc": 2, "email": 2},
    ]
    days = fill_harvest_days(rows, today=today, days=4)
    assert [d["day"] for d in days] == [
        "2026-09-25",
        "2026-09-26",
        "2026-09-27",
        "2026-09-28",
    ]
    assert days[0] == {"day": "2026-09-25", "accounts": 0, "ugc": 0, "email": 0}
    assert days[1]["accounts"] == 10
    assert days[3]["ugc"] == 3
