"""Which other campaigns block a creator from being picked again."""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

PLUGIN = Path(__file__).resolve().parent.parent / "store.py"


def _store():
    name = "roster_store_under_test"
    if name in sys.modules:
        return sys.modules[name]
    spec = importlib.util.spec_from_file_location(name, PLUGIN)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


def test_absent_roster_blocks_every_other_campaign():
    store = _store()
    others = ["a", "b", "c"]
    assert store._included_campaign_ids(None) is None
    included = store._included_campaign_ids(None)
    blocked = others if included is None else [cid for cid in others if cid not in included]
    assert blocked == ["a", "b", "c"]


def test_include_lifts_only_that_campaign():
    store = _store()
    others = ["a", "b", "c"]
    included = store._included_campaign_ids(
        [{"id": "b", "mode": "include"}, {"id": "a", "mode": "exclude"}]
    )
    blocked = [cid for cid in others if cid not in (included or set())]
    assert blocked == ["a", "c"]


def test_a_campaign_added_later_stays_blocked():
    store = _store()
    others = ["a", "b", "new"]
    included = store._included_campaign_ids([{"id": "b", "mode": "include"}])
    blocked = [cid for cid in others if cid not in (included or set())]
    assert blocked == ["a", "new"]


# People already on this brand. june is on two campaigns. rio is only on summer.
WORLD = {
    "spring": ["@Mina", "june"],
    "summer": ["June", "@rio"],
    "autumn": ["solo"],
}


def test_every_person_on_another_campaign_is_blocked_until_a_campaign_is_lifted():
    store = _store()
    assert store.blocked_handles(None, WORLD) == {"mina", "june", "rio", "solo"}


def test_using_a_campaign_again_does_not_free_someone_still_on_a_blocked_one():
    store = _store()
    blocked = store.blocked_handles([{"id": "summer", "mode": "include"}], WORLD)
    assert blocked == {"mina", "june", "solo"}
    assert "rio" not in blocked


def test_a_saved_roster_string_lifts_the_same_people():
    store = _store()
    raw = '[{"id": "summer", "mode": "include"}]'
    assert store.blocked_handles(raw, WORLD) == {"mina", "june", "solo"}


def test_lookalike_rows_for_blocked_people_are_dropped():
    store = _store()
    blocked = store.blocked_handles(None, WORLD)
    rows = [
        {"handle": "@Mina", "source": "lookalike:seed"},
        {"handle": "RIO", "source": "lookalike:seed"},
        {"handle": "fresh", "source": "lookalike:seed"},
    ]
    kept = store.omit_blocked(rows, blocked)
    assert [row["handle"] for row in kept] == ["fresh"]
