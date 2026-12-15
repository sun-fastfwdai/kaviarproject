"""bind_campaign: the chat can name a campaign that is not there.

A tab left on a campaign someone deleted, a kept link, an id copied from
another database — the id arrives looking fine and the row is gone. Binding
used to let the foreign key decide, which ended the turn with
``gateway_sessions_campaign_id_fkey`` in the user's chat bubble.
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from ascent.session_store import SessionStore  # noqa: E402

CAMPAIGN = "9c1f4187-0140-4fb4-8f03-0a69298c0181"


class FakeConn:
    def __init__(self, result: str) -> None:
        self.result = result
        self.calls: list[tuple[str, tuple]] = []

    async def execute(self, sql: str, *args):
        self.calls.append((sql, args))
        return self.result


class _Acquire:
    def __init__(self, conn: FakeConn) -> None:
        self._conn = conn

    async def __aenter__(self) -> FakeConn:
        return self._conn

    async def __aexit__(self, *exc) -> bool:
        return False


class FakePool:
    def __init__(self, conn: FakeConn) -> None:
        self.conn = conn

    def acquire(self) -> _Acquire:
        return _Acquire(self.conn)


def _store(result: str = "UPDATE 1") -> tuple[SessionStore, FakeConn]:
    conn = FakeConn(result)
    store = SessionStore("postgres://unused")
    store._pool = FakePool(conn)  # noqa: SLF001
    return store, conn


async def test_binding_a_campaign_that_exists_reports_success() -> None:
    store, _ = _store("UPDATE 1")
    assert await store.bind_campaign("ascent:cm:http:user:u1", CAMPAIGN) is True


async def test_a_campaign_that_is_not_there_is_reported_not_raised() -> None:
    """No row updated is the answer, not an exception the turn dies on."""
    store, _ = _store("UPDATE 0")
    assert await store.bind_campaign("ascent:cm:http:user:u1", CAMPAIGN) is False


async def test_the_campaign_check_rides_along_with_the_update() -> None:
    """Asking first and writing second could still lose to a delete in between,
    so the existence test is a condition of the same statement."""
    store, conn = _store()
    await store.bind_campaign("ascent:cm:http:user:u1", CAMPAIGN)
    sql, args = conn.calls[0]
    assert "EXISTS (SELECT 1 FROM campaigns WHERE id = $2::uuid)" in " ".join(sql.split())
    assert args == ("ascent:cm:http:user:u1", CAMPAIGN)


async def test_an_id_that_is_not_a_uuid_never_reaches_the_database() -> None:
    """Slack's `/campaign <anything>` sends whatever was typed, and the ::uuid
    cast raises on it before any constraint gets a say."""
    store, conn = _store()
    assert await store.bind_campaign("ascent:cm:slack:dm:U1", "the summer one") is False
    assert conn.calls == []
