"""Graph tools: the guarantees the model is not allowed to break.

Every following page must be committed before the next one is fetched, an
interrupted seed must resume at its stored page, an expanded seed must never be
walked twice, and no TikHub call may happen without budget and quota.
"""

from __future__ import annotations

import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))
sys.path.insert(0, os.path.dirname(__file__))

from graph_fakes import FakeTikHub, MemoryGraphStore, account_row, user_item  # noqa: E402

from ascent.agent.conversation import Interruptible  # noqa: E402
from ascent.graph.tools import GraphRun, GraphToolContext  # noqa: E402
from ascent.tools.registry import registry  # noqa: E402

SEED = "sonia.raee"

# Page 1 is richer than page 2 — the hypothesis the page_stats table exists to
# test. The fixture encodes it so a broken stat writer is visible immediately.
PAGE_1 = [
    user_item("ugc_la_1", name="mia | ugc", bio="beauty ugc 📍los angeles 💌 mia@gmail.com"),
    user_item("ugc_la_2", name="kim", bio="skincare ugc creator, la, ca. kim@gmail.com"),
    user_item("beauty_mia", name="ana", bio="makeup artist 📍miami"),
    user_item("brand_co", name="Brand Co", bio="official store", following=0),
]
PAGE_2 = [
    user_item("random_1", name="joe", bio="just vibes"),
    user_item("random_2", name="pat", bio="gaming clips"),
    user_item("ugc_la_1", name="mia | ugc", bio="beauty ugc 📍los angeles 💌 mia@gmail.com"),
]


def _setup(pages=None, *, max_requests=50, balance=100, locked=()):
    store = MemoryGraphStore()
    client = FakeTikHub(pages or {SEED: [PAGE_1, PAGE_2]}, balance=balance, locked=locked)
    run = GraphRun(
        run_id="run-1",
        goal="test",
        max_requests=max_requests,
        store=store,
        client=client,
        quota=balance,
    )
    store.runs["run-1"] = {"requests_used": 0}
    ctx = GraphToolContext(
        session_key="graph:run-1",
        session_id="run-1",
        campaign_id=None,
        store=None,
        skills_dir="",
        run=run,
    )
    return store, client, run, ctx


async def _call(name: str, args: dict, ctx) -> dict:
    return json.loads(await registry.dispatch(name, args, ctx))


async def test_expand_walks_every_page_and_commits_each_one() -> None:
    store, client, run, ctx = _setup()
    result = await _call("expand_following", {"username": SEED}, ctx)

    assert result["status"] == "expanded"
    assert result["pages"] == 2
    # One profile lookup to resolve an account we have never stored, then a
    # request per page.
    assert run.requests_used == 3
    assert client.profiles == [SEED]
    # Four on page 1, three on page 2 of which one repeats: six unique rows.
    assert len(store.accounts) == 6
    assert result["seen"] == 7
    assert result["new"] == 6
    assert store.seeds[SEED].status == "expanded"
    assert store.seeds[SEED].page_id is None


async def test_walking_a_page_stores_everyone_s_avatar() -> None:
    # The picture rides along on a page we are already paying for; fetching it
    # afterwards would cost one request per account.
    store, _client, _run, ctx = _setup()
    await _call("expand_following", {"username": SEED}, ctx)

    assert all(a["avatar_url"] for a in store.accounts.values())
    assert store.accounts["ugc_la_1"]["avatar_url"].endswith("~1080x1080.jpeg")


async def test_a_page_without_a_picture_does_not_blank_the_stored_one() -> None:
    # These links expire, so a later sighting should refresh them — but a page
    # that carries no picture must leave the one we already have alone.
    pages = {SEED: [[user_item("mia")], [user_item("mia", avatar=False)]]}
    store, _client, _run, ctx = _setup(pages)
    await _call("expand_following", {"username": SEED}, ctx)

    assert store.accounts["mia"]["avatar_url"].endswith("~1080x1080.jpeg")


async def test_page_stats_keep_the_per_page_curve() -> None:
    store, _client, _run, ctx = _setup()
    await _call("expand_following", {"username": SEED}, ctx)

    first = store.page_stats[(SEED, 1)]
    second = store.page_stats[(SEED, 2)]
    assert (first.n, first.ugc, first.beauty) == (4, 2, 3)
    assert (second.n, second.ugc) == (3, 1)
    # One row per page, and page 1 really is the richer one here.
    assert len(store.page_stats) == 2
    assert first.ugc / first.n > second.ugc / second.n
    assert second.new_unique == 2  # ugc_la_1 was already seen on page 1


async def test_killed_mid_seed_resumes_without_refetching_page_one() -> None:
    # Two requests buys the profile lookup and page one, and no more.
    store, client, run, ctx = _setup(max_requests=2)
    first = await _call("expand_following", {"username": SEED}, ctx)
    assert first["status"] == "budget"
    assert first["pages"] == 1
    assert store.seeds[SEED].page_id == f"{SEED}-page-1"

    # New session, same DB: budget refilled, the seed picks up at page 2.
    run.max_requests = 50
    run.requests_used = 0
    client.requests.clear()
    second = await _call("expand_following", {"username": SEED}, ctx)

    assert second["status"] == "expanded"
    assert second["resumed_from_page"] == 2
    assert client.requests == [(SEED, f"{SEED}-page-1")]
    assert client.profiles == [SEED]  # resolved once, not once per expand call
    assert len(store.page_stats) == 2


async def test_expanded_seed_is_refused_without_touching_tikhub() -> None:
    store, client, _run, ctx = _setup()
    await _call("expand_following", {"username": SEED}, ctx)
    calls_before = len(client.requests)

    again = await _call("expand_following", {"username": SEED}, ctx)
    assert "already expanded" in again["error"]
    assert len(client.requests) == calls_before


async def test_private_following_locks_the_seed_and_is_not_retried() -> None:
    store, client, _run, ctx = _setup(locked=(SEED,))
    result = await _call("expand_following", {"username": SEED}, ctx)

    assert result["status"] == "locked"
    assert store.seeds[SEED].status == "locked"
    # The profile call saw the lock, so no page was ever requested.
    assert client.requests == []

    again = await _call("expand_following", {"username": SEED}, ctx)
    assert "locked" in again["error"]
    assert client.profiles == [SEED]


async def test_lock_found_mid_walk_still_locks_the_seed() -> None:
    """A known account skips the profile call, so the lock arrives on the page.

    TikHub reports a hidden following list as a successful, empty page. Taken at
    face value that reads as "this person follows nobody", which would mark the
    seed expanded and quietly drop it.
    """
    store, client, _run, ctx = _setup(locked=("known_locked",))
    await store.import_accounts(
        "old_dump",
        [account_row("known_locked", bio="ugc 📍los angeles", sec_uid="sec-known_locked")],
    )
    store.seeds.pop("old_dump", None)

    result = await _call("expand_following", {"username": "known_locked"}, ctx)

    assert result["status"] == "locked"
    assert store.seeds["known_locked"].status == "locked"
    assert client.profiles == []  # the stored id made the lookup unnecessary
    assert len(client.requests) == 1


async def test_empty_quota_means_no_http_at_all() -> None:
    _store, client, _run, ctx = _setup(balance=0)
    result = await _call("expand_following", {"username": SEED}, ctx)
    assert result["status"] == "no_quota"
    assert client.requests == []


async def test_spent_budget_means_no_http_at_all() -> None:
    _store, client, run, ctx = _setup(max_requests=2)
    run.requests_used = 2
    result = await _call("expand_following", {"username": SEED}, ctx)
    assert result["status"] == "budget"
    assert client.requests == []


async def test_interrupt_stops_after_the_page_in_flight() -> None:
    store, _client, run, ctx = _setup()
    interrupt = Interruptible()
    interrupt.interrupt()
    ctx.interrupt = interrupt

    result = await _call("expand_following", {"username": SEED}, ctx)
    assert result["status"] == "stopped"
    assert result["pages"] == 0
    assert store.seeds[SEED].status == "in_progress"


async def test_candidates_exclude_expanded_and_rank_targets_first() -> None:
    store, _client, _run, ctx = _setup()
    await _call("expand_following", {"username": SEED}, ctx)

    listed = await _call("list_seed_candidates", {}, ctx)
    handles = [c["username"] for c in listed["candidates"]]

    assert SEED not in handles  # walked
    assert "brand_co" not in handles  # following: 0, nothing to walk
    assert "random_1" not in handles  # untagged is not a seed
    # A beauty creator is a seed now, alongside the UGC accounts.
    assert set(handles) == {"ugc_la_1", "ugc_la_2", "beauty_mia"}
    assert listed["niche"] == "any"


async def test_beauty_niche_returns_only_beauty_creators() -> None:
    store, _client, _run, ctx = _setup()
    await _call("expand_following", {"username": SEED}, ctx)
    result = await _call("list_seed_candidates", {"niche": "beauty"}, ctx)
    # Everyone tagged beauty, including the UGC creators who are also beauty.
    assert {c["username"] for c in result["candidates"]} == {"beauty_mia", "ugc_la_1", "ugc_la_2"}
    only_ugc = await _call("list_seed_candidates", {"niche": "ugc"}, ctx)
    assert "beauty_mia" not in {c["username"] for c in only_ugc["candidates"]}


async def test_expand_refuses_stored_non_ugc() -> None:
    store, _client, _run, ctx = _setup()
    await store.import_accounts(
        "old_dump",
        [account_row("salon_only", name="Wax Studio", bio="licensed esthetician newport beach", following=90)],
    )
    # Force the tags in case the bio heuristics differ: a beauty business.
    store.accounts["salon_only"]["is_ugc"] = False
    store.accounts["salon_only"]["is_beauty"] = True
    store.accounts["salon_only"]["is_beauty_business"] = True

    result = await _call("expand_following", {"username": "salon_only"}, ctx)
    assert "error" in result
    assert "not a UGC or beauty creator" in result["error"]


async def test_harvest_memo_read_and_update(tmp_path, monkeypatch) -> None:
    from ascent.graph import memo as memo_mod

    path = tmp_path / "HARVEST_MEMO.md"
    path.write_text("# Harvest memo\n\n## Current playbook\n\n- start\n", encoding="utf-8")
    monkeypatch.setattr(memo_mod, "MEMO_PATH", path)

    _store, _client, _run, ctx = _setup()
    read = await _call("read_harvest_memo", {}, ctx)
    assert "playbook" in read["memo"].lower()

    body = (
        "# Harvest memo\n\n## Current playbook\n\n- prefer UGC in miami\n\n"
        "## Log\n\n### t1\n\n- miami paid 35% UGC\n"
    )
    saved = await _call("update_harvest_memo", {"content": body}, ctx)
    assert saved["saved"] is True
    assert "miami" in path.read_text(encoding="utf-8")

    again = await _call("update_harvest_memo", {"content": body + "\n- extra\n"}, ctx)
    assert "error" in again
    assert "max" in again["error"].lower() or "already updated" in again["error"].lower()


async def test_a_page_counts_targets_not_just_ugc() -> None:
    from ascent.graph.classify import classify
    from ascent.graph.store import AccountRow, page_stat
    from ascent.graph.tikhub import RawAccount

    def row(username: str, bio: str, *, region: str = "") -> AccountRow:
        raw = RawAccount(username=username, name=username, bio=bio, region=region)
        return AccountRow(raw=raw, tags=classify(raw.name, raw.bio))

    rows = [
        row("ugc_us", "ugc creator 📍austin a@gmail.com"),
        row("beauty_us", "grwm skincare routines 📍austin"),
        row("salon", "lash salon 📍austin book now on vagaro"),
        row("ugc_abroad", "ugc creator 📍london b@gmail.com"),
        row("plain", "just vibes"),
        row("ugc_by_region", "ugc creator c@gmail.com", region="US"),
    ]
    stat = page_stat("seed", 1, rows, {"ugc_us", "beauty_us", "plain"})

    # The salon is beauty but a business; the London account is UGC but abroad.
    assert stat.target == 3
    assert stat.target_email == 2
    assert stat.new_target == 2
    assert stat.us == 4
    assert stat.ugc == 3
    assert stat.beauty == 1


async def test_candidate_rows_carry_cost_and_quality() -> None:
    _store, _client, _run, ctx = _setup()
    await _call("expand_following", {"username": SEED}, ctx)
    row = next(
        c
        for c in (await _call("list_seed_candidates", {}, ctx))["candidates"]
        if c["username"] == "ugc_la_1"
    )
    # 400 following at 20 a page is 20 requests, and none extra: crawling this
    # person off a following page already told us their TikTok id.
    assert row["expand_cost_pages"] == 20
    assert row["hearts_per_video"] == 100.0
    assert row["engagement_rate"] == 2.0  # 100 avg likes / 5000 followers = 2%
    assert row["email"] is True
    assert row["metro"] == "la"


async def test_cost_includes_the_lookup_an_imported_account_still_needs() -> None:
    store, _client, _run, ctx = _setup()
    await store.import_accounts(
        "old_dump",
        [account_row("imported_ugc", bio="ugc 📍los angeles", following=60)],
    )

    row = next(
        c
        for c in (await _call("list_seed_candidates", {}, ctx))["candidates"]
        if c["username"] == "imported_ugc"
    )
    assert row["expand_cost_pages"] == 4  # three pages of 20, plus the profile call


async def test_every_us_city_scores_the_same_and_abroad_ranks_last() -> None:
    store, _client, _run, ctx = _setup()
    await store.import_accounts(
        "old_dump",
        [
            account_row("ny_one", name="a | ugc", bio="beauty ugc 📍brooklyn a@gmail.com"),
            account_row("chi_one", name="b | ugc", bio="beauty ugc 📍chicago b@gmail.com"),
            account_row("sf_one", name="c | ugc", bio="beauty ugc 📍san francisco c@gmail.com"),
            # Abroad, and bigger than the US rows, so only the geography can
            # keep it down.
            account_row(
                "intl_one", name="d | ugc", bio="beauty ugc makeup 📍london d@gmail.com",
                followers=900_000,
            ),
        ],
    )

    rows = (await _call("list_seed_candidates", {}, ctx))["candidates"]
    assert rows[-1]["username"] == "intl_one"
    us_scores = {r["seed_score"] for r in rows if r["username"] != "intl_one"}
    assert len(us_scores) == 1


def _list_of(prefix: str, *, ugc: int, total: int = 20) -> list[dict]:
    """One following page with ``ugc`` UGC creators out of ``total``."""
    return [
        user_item(f"{prefix}_ugc_{i}", bio=f"ugc creator {prefix}{i}@gmail.com")
        if i < ugc
        else user_item(f"{prefix}_plain_{i}", bio="just vibes")
        for i in range(total)
    ]


async def test_candidate_from_a_ugc_rich_list_outranks_one_from_a_poor_list() -> None:
    # A seed found on a list that was mostly UGC tends to follow UGC itself; one
    # found among brands and friends mostly does not.
    rich = _list_of("rich", ugc=16) + [user_item("from_rich", bio="ugc creator 📍austin")]
    poor = _list_of("poor", ugc=0) + [user_item("from_poor", bio="ugc creator 📍austin")]
    store, _client, _run, ctx = _setup({"rich_seed": [rich], "poor_seed": [poor]})
    await _call("expand_following", {"username": "rich_seed"}, ctx)
    await _call("expand_following", {"username": "poor_seed"}, ctx)

    rows = (await _call("list_seed_candidates", {"limit": 50}, ctx))["candidates"]
    ranked = [r["username"] for r in rows]
    assert ranked.index("from_rich") < ranked.index("from_poor")
    from_rich = next(r for r in rows if r["username"] == "from_rich")
    assert from_rich["listed_by_seeds"] == 1
    assert from_rich["neighbour_target_rate"] > 0.7


async def test_a_big_account_ranks_below_a_small_one_from_the_same_list() -> None:
    # Accounts past 5k followers hide who they follow more than half the time.
    page = _list_of("n", ugc=10) + [
        user_item("big_one", bio="ugc creator 📍austin", followers=80_000),
        user_item("small_one", bio="ugc creator 📍austin", followers=2_000),
    ]
    store, _client, _run, ctx = _setup({"seed": [page]})
    await _call("expand_following", {"username": "seed"}, ctx)

    ranked = [
        r["username"] for r in (await _call("list_seed_candidates", {"limit": 50}, ctx))["candidates"]
    ]
    assert ranked.index("small_one") < ranked.index("big_one")


async def test_registration_country_places_an_account_whose_bio_names_no_place() -> None:
    page = _list_of("n", ugc=10) + [
        user_item("us_by_region", bio="ugc creator", region="US"),
        user_item("gb_by_region", bio="ugc creator", region="GB"),
        user_item("bio_beats_region", bio="ugc creator 📍los angeles", region="IE"),
    ]
    store, _client, _run, ctx = _setup({"seed": [page]})
    await _call("expand_following", {"username": "seed"}, ctx)

    assert store.accounts["us_by_region"]["region"] == "US"
    rows = {
        r["username"]: r
        for r in (await _call("list_seed_candidates", {"limit": 50}, ctx))["candidates"]
    }
    assert rows["us_by_region"]["geo"] == "us"
    assert rows["gb_by_region"]["geo"] == "intl"
    assert rows["bio_beats_region"]["geo"] == "us"
    assert list(rows)[-1] == "gb_by_region"


async def test_cheapest_sort_breaks_ties_without_demoting_targets() -> None:
    """Cheap only decides between accounts that are equally good targets.

    A short following list is worth more budget-per-seed, but it must never pull
    an untagged account above a tagged one — otherwise "cheapest" just means
    "walk the people nobody wants".
    """
    store, _client, _run, ctx = _setup()
    await store.import_accounts(
        "old_dump",
        [
            # la_dear is the bigger account, so the two sorts disagree about it.
            account_row(
                "la_cheap", name="ann | ugc", bio="beauty ugc 📍los angeles a@gmail.com",
                followers=5_000, following=60,
            ),
            account_row(
                "la_dear", name="bea | ugc", bio="beauty ugc 📍los angeles b@gmail.com",
                followers=50_000, following=1200,
            ),
            account_row("la_unknown", name="cat | ugc", bio="beauty ugc 📍los angeles c@gmail.com", following=None),
            account_row("nobody_cheap", name="dan", bio="just vibes", following=20),
        ],
    )

    ranked = [
        c["username"]
        for c in (
            await _call("list_seed_candidates", {"max_expand_cost_pages": 70}, ctx)
        )["candidates"]
    ]
    assert ranked.index("la_cheap") < ranked.index("la_dear")  # 3 pages beats 60
    assert ranked.index("la_dear") < ranked.index("la_unknown")  # unknown is not cheap
    assert "nobody_cheap" not in ranked  # untagged never a seed under UGC filter

    by_quality = [
        c["username"]
        for c in (
            await _call(
                "list_seed_candidates", {"sort": "quality", "max_expand_cost_pages": 70}, ctx
            )
        )["candidates"]
    ]
    assert by_quality.index("la_dear") < by_quality.index("la_cheap")  # bigger account first


async def test_unknown_following_count_is_still_a_candidate() -> None:
    """An imported account carries no following count.

    Zero and unknown must not collapse into the same value: if they do, a bulk
    import lands 385 accounts that the agent can never pick, and the crawl stops
    on its first turn with nothing to expand.
    """
    store, _client, _run, ctx = _setup()
    await store.import_accounts(
        "old_dump",
        [account_row("imported_ugc", name="lee | ugc", bio="ugc creator 📍los angeles", following=None)],
    )

    row = next(
        c
        for c in (await _call("list_seed_candidates", {}, ctx))["candidates"]
        if c["username"] == "imported_ugc"
    )
    assert row["expand_cost_pages"] is None  # unknown, not free


async def test_status_reports_resume_point_and_page_curve() -> None:
    _store, _client, _run, ctx = _setup(max_requests=2)
    await _call("expand_following", {"username": SEED}, ctx)

    status = await _call("get_crawl_status", {}, ctx)
    assert status["in_progress"] == {
        "username": SEED,
        "pages_done": 1,
        "resumes_at_page": 2,
    }
    assert status["budget"]["left"] == 0
    assert status["page_index_rates"][0]["page"] == 1
    assert status["accounts"]["total"] == 4


async def test_no_candidates_is_refused_while_a_seed_is_in_progress() -> None:
    _store, _client, run, ctx = _setup(max_requests=2)
    await _call("expand_following", {"username": SEED}, ctx)
    assert run.finished is False

    blocked = await _call(
        "finish_crawl",
        {"reason": "no_candidates", "note": "the seed is locked"},
        ctx,
    )
    assert "in progress" in blocked["error"]
    assert run.finished is False
    assert run.exit_reason != "no_candidates"


async def test_finish_closes_the_run_and_blocks_further_expansion() -> None:
    _store, client, run, ctx = _setup()
    done = await _call("finish_crawl", {"reason": "budget", "note": "out of requests"}, ctx)
    assert done["finished"] is True
    assert run.exit_reason == "budget"

    blocked = await _call("expand_following", {"username": SEED}, ctx)
    assert "already finished" in blocked["error"]
    assert client.requests == []


async def test_expand_hard_caps_pages_and_marks_seed_expanded(monkeypatch) -> None:
    import ascent.graph.tools as tools

    monkeypatch.setattr(tools, "MAX_PAGES_PER_SEED", 2)
    monkeypatch.setattr(tools, "MIN_PAGES_BEFORE_ABORT", 99)  # disable abort path
    pages = {
        SEED: [
            [user_item(f"u{i}", bio=f"ugc creator {i} 📍la")]
            for i in range(5)
        ]
    }
    store, client, run, ctx = _setup(pages=pages, max_requests=50)
    result = await _call("expand_following", {"username": SEED}, ctx)
    assert result["status"] == "expanded"
    assert result["pages"] == 2
    assert result["note"] == "capped at 2 pages"
    assert store.seeds[SEED].status == "expanded"
    # profile + 2 pages
    assert run.requests_used == 3


async def test_expand_aborts_early_on_low_ugc_harvest(monkeypatch) -> None:
    import ascent.graph.tools as tools

    monkeypatch.setattr(tools, "MAX_PAGES_PER_SEED", 40)
    monkeypatch.setattr(tools, "MIN_PAGES_BEFORE_ABORT", 2)
    monkeypatch.setattr(tools, "MIN_UGC_RATE", 0.5)
    # No "ugc" in bios → 0% UGC harvest
    pages = {
        SEED: [
            [user_item("a1", bio="just vibes"), user_item("a2", bio="gaming")],
            [user_item("b1", bio="coffee"), user_item("b2", bio="travel")],
            [user_item("c1", bio="more vibes")],
        ]
    }
    store, _client, _run, ctx = _setup(pages=pages)
    result = await _call("expand_following", {"username": SEED}, ctx)
    assert result["status"] == "expanded"
    assert result["pages"] == 2
    assert "low_target_harvest" in (result.get("note") or "")
    assert store.seeds[SEED].status == "expanded"


async def test_a_first_page_with_almost_no_ugc_ends_the_walk_there() -> None:
    pages = {SEED: [_list_of("p1", ugc=0), _list_of("p2", ugc=10), _list_of("p3", ugc=10)]}
    store, client, run, ctx = _setup(pages)

    result = await _call("expand_following", {"username": SEED}, ctx)

    assert result["pages"] == 1
    assert result["note"] == "low_target_harvest 0/20 after 1p"
    assert store.seeds[SEED].status == "expanded"
    assert [page_id for _seed, page_id in client.requests] == [None]


async def test_a_short_first_page_is_not_enough_to_judge_the_seed() -> None:
    pages = {SEED: [_list_of("p1", ugc=0, total=10), _list_of("p2", ugc=8, total=10)]}
    store, _client, _run, ctx = _setup(pages)

    result = await _call("expand_following", {"username": SEED}, ctx)

    assert result["pages"] == 2


async def test_a_handle_tiktok_cannot_resolve_is_never_picked_again() -> None:
    store = MemoryGraphStore()
    client = FakeTikHub({}, unknown=("gone_ugc",))
    run = GraphRun(run_id="run-1", goal="t", max_requests=10, store=store, client=client, quota=10)
    await store.import_accounts("old_dump", [account_row("gone_ugc", bio="ugc 📍austin")])

    from ascent.graph.tools import expand_seed

    first = await expand_seed(run, "gone_ugc")
    assert "could not be resolved" in first["error"]
    assert store.seeds["gone_ugc"].status == "locked"
    again = await expand_seed(run, "gone_ugc")
    assert "locked" in again["error"]
    assert client.profiles == ["gone_ugc"]


async def test_a_target_rich_list_keeps_walking_after_the_accounts_repeat() -> None:
    # The head of a following list is often people already stored. Stopping
    # there used to throw away the tail, which is where new accounts were.
    fresh = _list_of("fresh", ugc=16)
    repeat = _list_of("fresh", ugc=16)
    pages = {SEED: [fresh, repeat, repeat, _list_of("later", ugc=16)]}
    store, _client, _run, ctx = _setup(pages)

    result = await _call("expand_following", {"username": SEED}, ctx)

    assert result["pages"] == 4
    assert "saturated" not in (result.get("note") or "")
    assert store.seeds[SEED].status == "expanded"


async def test_a_beauty_creator_is_a_seed_and_a_salon_is_not() -> None:
    store, _client, _run, ctx = _setup()
    await store.import_accounts(
        "seed",
        [
            account_row("grwm_girl", name="skincare", bio="grwm skincare 📍austin me@gmail.com"),
            account_row(
                "lash_lounge",
                name="the lash lounge",
                bio="lash salon 📍austin book now on vagaro hello@lashlounge.com",
            ),
        ],
    )

    names = {c["username"] for c in (await _call("list_seed_candidates", {}, ctx))["candidates"]}
    assert "grwm_girl" in names
    assert "lash_lounge" not in names

    only_beauty = {
        c["username"]
        for c in (await _call("list_seed_candidates", {"niche": "beauty"}, ctx))["candidates"]
    }
    assert only_beauty == {"grwm_girl"}

    refused = await _call("expand_following", {"username": "lash_lounge"}, ctx)
    assert "not a UGC or beauty creator" in refused["error"]
    assert store.seeds.get("lash_lounge") is None


async def test_an_email_bearing_neighbourhood_outranks_one_without() -> None:
    # Same target share, but one neighbourhood also yields contact addresses,
    # and an email-bearing target counts as one and a half.
    with_email = [
        user_item(f"mailed_{i}", bio=f"ugc creator mailed{i}@gmail.com") for i in range(16)
    ] + [user_item(f"plain_{i}", bio="just vibes") for i in range(4)]
    with_email.append(user_item("from_mailed", bio="ugc creator 📍austin"))
    without = _list_of("bare", ugc=16) + [user_item("from_bare", bio="ugc creator 📍austin")]
    store, _client, _run, ctx = _setup({"mailed_seed": [with_email], "bare_seed": [without]})
    await _call("expand_following", {"username": "mailed_seed"}, ctx)
    await _call("expand_following", {"username": "bare_seed"}, ctx)

    ranked = [
        r["username"] for r in (await _call("list_seed_candidates", {"limit": 50}, ctx))["candidates"]
    ]
    assert ranked.index("from_mailed") < ranked.index("from_bare")


async def test_candidates_hide_known_long_following_lists_by_default() -> None:
    store, _client, _run, ctx = _setup()
    await store.import_accounts(
        "seed",
        [
            account_row("short_ugc", name="a | ugc", bio="ugc 📍los angeles", following=60),
            account_row("long_ugc", name="b | ugc", bio="ugc 📍los angeles", following=9000),
        ],
    )
    listed = await _call("list_seed_candidates", {"niche": "ugc"}, ctx)
    names = {c["username"] for c in listed["candidates"]}
    assert "short_ugc" in names
    assert "long_ugc" not in names
    assert listed["max_expand_cost_pages"] == 25


def test_harvest_collapse_stops_when_the_target_share_falls(monkeypatch) -> None:
    import ascent.graph.tools as tools

    monkeypatch.setattr(tools, "COLLAPSE_WINDOW", 3)
    monkeypatch.setattr(tools, "COLLAPSE_RATIO", 0.55)
    monkeypatch.setattr(tools, "COLLAPSE_BASELINE", 0.18)

    def page(target: int, n: int = 30) -> dict:
        return {"n": n, "target": target}

    fell = [page(20), page(18), page(19), page(4), page(3), page(5)]
    note = tools.harvest_collapse_note(fell)
    assert note is not None and note.startswith("niche_collapse target")

    # Still paying, just a little less: not a collapse.
    held = [page(20), page(18), page(19), page(14), page(13), page(15)]
    assert tools.harvest_collapse_note(held) is None

    # Weak all along: the low-rate abort's job, not this one.
    never_strong = [page(4), page(3), page(5), page(1), page(2), page(1)]
    assert tools.harvest_collapse_note(never_strong) is None


async def test_expand_aborts_on_niche_collapse(monkeypatch) -> None:
    import ascent.graph.tools as tools

    monkeypatch.setattr(tools, "MAX_PAGES_PER_SEED", 40)
    monkeypatch.setattr(tools, "MIN_PAGES_BEFORE_ABORT", 99)
    monkeypatch.setattr(tools, "COLLAPSE_WINDOW", 3)
    monkeypatch.setattr(tools, "COLLAPSE_RATIO", 0.55)
    monkeypatch.setattr(tools, "COLLAPSE_BASELINE", 0.18)

    rich = [user_item(f"r{i}", bio=f"ugc beauty creator {i} 📍la") for i in range(30)]
    thin = [user_item(f"t{i}", bio=f"just vibes {i}") for i in range(30)]
    pages = {SEED: [rich, rich, rich, thin, thin, thin, thin]}
    store, _client, _run, ctx = _setup(pages=pages, max_requests=50)
    result = await _call("expand_following", {"username": SEED}, ctx)
    assert result["status"] == "expanded"
    assert result["pages"] == 6
    assert "niche_collapse" in (result.get("note") or "")
    assert store.seeds[SEED].status == "expanded"
