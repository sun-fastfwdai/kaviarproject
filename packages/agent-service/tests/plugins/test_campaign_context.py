"""load_campaign_macro: the campaign+brief snapshot injected into the CM prompt."""

from __future__ import annotations

import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))

from ascent.campaign_context import load_campaign_macro  # noqa: E402


class FakeConn:
    def __init__(self, row):
        self.row = row
        self.queries: list[tuple[str, tuple]] = []

    async def fetchrow(self, sql, *args):
        self.queries.append((sql, args))
        return self.row


class _Acquire:
    def __init__(self, conn):
        self._conn = conn

    async def __aenter__(self):
        return self._conn

    async def __aexit__(self, *exc):
        return False


class FakePool:
    def __init__(self, row=None, raises: Exception | None = None):
        self.conn = FakeConn(row)
        self._raises = raises

    def acquire(self):
        if self._raises is not None:
            raise self._raises
        return _Acquire(self.conn)


ROW = {
    "id": "11111111-1111-1111-1111-111111111111",
    "name": "Melixir 립버터",
    "stage": "draft",
    "playbook": "product_seeding",
    "created_at": "2026-09-04T00:00:00Z",
    "intake": json.dumps({"campaign_id": "c", "version": 2, "fields": {"brand": "Melixir"}}),
}


async def test_macro_shape_with_brief():
    pool = FakePool(row=ROW)
    macro = await load_campaign_macro(pool, ROW["id"])
    assert macro == {
        "campaign": {
            "id": ROW["id"],
            "name": "Melixir 립버터",
            "stage": "draft",
            "playbook": "product_seeding",
            "createdAt": "2026-09-04T00:00:00Z",
        },
        "brief": {"campaign_id": "c", "version": 2, "fields": {"brand": "Melixir"}},
    }
    (sql, args) = pool.conn.queries[0]
    assert "LEFT JOIN campaign_briefs" in sql
    assert args == (ROW["id"],)


async def test_macro_brief_none_when_intake_missing_or_invalid():
    row = dict(ROW, intake=None)
    macro = await load_campaign_macro(FakePool(row=row), ROW["id"])
    assert macro is not None and macro["brief"] is None

    row = dict(ROW, intake="{not json")
    macro = await load_campaign_macro(FakePool(row=row), ROW["id"])
    assert macro is not None and macro["brief"] is None

    # asyncpg with a json codec may hand back a dict already.
    row = dict(ROW, intake={"campaign_id": "c", "version": 1, "fields": {}})
    macro = await load_campaign_macro(FakePool(row=row), ROW["id"])
    assert macro is not None and macro["brief"]["version"] == 1


async def test_macro_none_without_pool_campaign_or_row():
    assert await load_campaign_macro(None, "cid") is None
    assert await load_campaign_macro(FakePool(row=ROW), None) is None
    assert await load_campaign_macro(FakePool(row=None), "cid") is None


async def test_macro_swallows_db_errors():
    pool = FakePool(raises=RuntimeError("connection lost"))
    assert await load_campaign_macro(pool, "cid") is None
