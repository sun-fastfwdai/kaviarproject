"""The score picker: a whole crawl session with no model in the loop."""

from __future__ import annotations

import os
import re
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))
sys.path.insert(0, os.path.dirname(__file__))

from graph_fakes import FakeTikHub, MemoryGraphStore, account_row, user_item  # noqa: E402

from ascent.agent.conversation import Interruptible  # noqa: E402
from ascent.graph.scheduler import MAX_ERRORS_IN_A_ROW, run_graph_scheduler  # noqa: E402
from ascent.graph.store import SeedState  # noqa: E402
from ascent.graph.tikhub import TikHubError  # noqa: E402


def _page(prefix: str, *, ugc: int, total: int = 20, extra: list | None = None) -> list[dict]:
    rows = [
        user_item(f"{prefix}_ugc_{i}", bio=f"ugc creator {prefix}{i}@gmail.com")
        if i < ugc
        else user_item(f"{prefix}_plain_{i}", bio="just vibes")
        for i in range(total)
    ]
    return rows + (extra or [])


async def _store_with(*rows) -> MemoryGraphStore:
    store = MemoryGraphStore()
    await store.import_accounts("old_dump", list(rows))
    return store


async def test_walks_the_db_seed_then_the_ones_it_discovered_until_none_are_left() -> None:
    store = await _store_with(account_row("first_ugc", bio="ugc creator 📍austin"))
    client = FakeTikHub(
        {
            "first_ugc": [_page("a", ugc=0, extra=[user_item("found_ugc", bio="ugc 📍austin")])],
            "found_ugc": [_page("b", ugc=0)],
        }
    )

    result = await run_graph_scheduler(store=store, client=client, max_requests=50)

    assert result["seedsExpanded"] == ["first_ugc", "found_ugc"]
    assert result["exitReason"] == "no_candidates"
    assert store.runs[result["runId"]]["status"] == "done"


async def test_picks_the_candidate_from_the_ugc_rich_list_first() -> None:
    store = MemoryGraphStore()
    client = FakeTikHub(
        {
            "rich_seed": [_page("r", ugc=16, extra=[user_item("from_rich", bio="ugc 📍austin")])],
            "poor_seed": [_page("p", ugc=0, extra=[user_item("from_poor", bio="ugc 📍austin")])],
        }
    )
    from ascent.graph.tools import GraphRun, expand_seed

    setup = GraphRun(run_id="setup", goal="", max_requests=10, store=store, client=client, quota=10)
    await expand_seed(setup, "rich_seed")
    await expand_seed(setup, "poor_seed")

    picks: list[str] = []

    def on_log(line: str) -> None:
        picked = re.match(r"^\[score \] (@\S+)", line)
        if picked:
            picks.append(picked.group(1))

    await run_graph_scheduler(store=store, client=client, max_requests=1, on_log=on_log)

    rich_list = {"@from_rich"} | {f"@r_ugc_{i}" for i in range(16)}
    assert picks[0] in rich_list


async def test_resumes_the_seed_a_previous_session_left_mid_walk_first() -> None:
    store = await _store_with(
        account_row("half_done", bio="ugc 📍austin"),
        account_row("other_ugc", bio="ugc 📍austin"),
    )
    store.seeds["half_done"] = SeedState(
        username="half_done", status="in_progress", page_id="half_done-page-1", pages_done=1
    )
    store.accounts["half_done"]["sec_uid"] = "sec-half_done"
    client = FakeTikHub({"half_done": [_page("h1", ugc=10), _page("h2", ugc=10)]})

    result = await run_graph_scheduler(store=store, client=client, max_requests=1)

    assert client.requests == [("half_done", "half_done-page-1")]
    assert result["exitReason"] == "budget"


async def test_stops_on_budget_and_reports_it() -> None:
    store = await _store_with(account_row("long_ugc", bio="ugc 📍austin", following=200))
    client = FakeTikHub({"long_ugc": [_page(f"p{i}", ugc=10) for i in range(10)]})

    result = await run_graph_scheduler(store=store, client=client, max_requests=3)

    assert result["exitReason"] == "budget"
    assert result["requestsUsed"] == 3


async def test_stops_when_asked() -> None:
    store = await _store_with(account_row("some_ugc", bio="ugc 📍austin"))
    client = FakeTikHub({"some_ugc": [_page("p", ugc=10)]})
    interrupt = Interruptible()
    interrupt.interrupt()

    result = await run_graph_scheduler(
        store=store, client=client, max_requests=10, interrupt=interrupt
    )

    assert result["exitReason"] == "stopped"
    assert client.requests == []


class _BrokenTikHub(FakeTikHub):
    async def following_page(self, sec_uid, page_id=None, count=20):
        self.requests.append((sec_uid, page_id))
        raise TikHubError("HTTP 500", 500)


async def test_skips_a_seed_tikhub_refuses_and_gives_up_after_several_in_a_row() -> None:
    rows = [account_row(f"ugc_{i}", bio="ugc 📍austin", sec_uid=f"sec-ugc_{i}") for i in range(8)]
    store = await _store_with(*rows)
    client = _BrokenTikHub({})

    result = await run_graph_scheduler(store=store, client=client, max_requests=50)

    assert result["exitReason"] == "error"
    tried = [sec for sec, _page_id in client.requests]
    assert len(tried) == MAX_ERRORS_IN_A_ROW
    assert len(set(tried)) == MAX_ERRORS_IN_A_ROW
    # A refused seed was never started, so a later session can still try it.
    assert not any(s.status == "in_progress" for s in store.seeds.values())
