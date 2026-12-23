"""A following page that sends zero counts must not erase real ones.

Production held 2,909 accounts at 0 followers — including some with millions —
because a later page carried zeros for both counts and the upsert took them.
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))
sys.path.insert(0, os.path.dirname(__file__))

from ascent.graph.classify import classify  # noqa: E402
from ascent.graph.store import _UPSERT_ACCOUNT, AccountRow  # noqa: E402
from ascent.graph.tikhub import RawAccount  # noqa: E402
from graph_fakes import MemoryGraphStore  # noqa: E402


def _row(followers: int, following: int | None, hearts: int = 1000) -> AccountRow:
    raw = RawAccount(username="probe", followers=followers, following=following, hearts=hearts, videos=10)
    return AccountRow(raw=raw, tags=classify("", ""))


async def _commit(store: MemoryGraphStore, row: AccountRow, page: int) -> None:
    await store.commit_page(
        seed="seed", page_index=page, rows=[row], next_page_id=None, run_id=None, requests_used=page
    )


async def test_zero_page_keeps_stored_counts() -> None:
    store = MemoryGraphStore()
    await _commit(store, _row(5000, 300), 1)
    await _commit(store, _row(0, 0, hearts=2000), 2)
    acct = store.accounts["probe"]
    assert acct["followers"] == 5000
    assert acct["following"] == 300
    assert acct["engagement_rate"] == 4.0  # 200 hearts/video over the kept 5,000


async def test_real_counts_still_update() -> None:
    store = MemoryGraphStore()
    await _commit(store, _row(5000, 300), 1)
    await _commit(store, _row(8000, 310), 2)
    assert store.accounts["probe"]["followers"] == 8000
    assert store.accounts["probe"]["following"] == 310


def test_pg_upsert_guards_zero_followers() -> None:
    assert "WHEN EXCLUDED.followers > 0 THEN EXCLUDED.followers" in _UPSERT_ACCOUNT
    assert "followers = EXCLUDED.followers," not in _UPSERT_ACCOUNT
