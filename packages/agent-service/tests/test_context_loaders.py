"""Shared context loaders: what a read returns, and what it must not conclude.

The distinction these tests defend is ``missing`` vs ``error``. "No mailbox is
connected" and "we could not reach the mailbox table" lead to opposite agent
behaviour — ask the user to connect one, versus say nothing and carry on — and
a loader that collapses them turns an outage into a confident wrong statement.
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
sys.path.insert(0, os.path.dirname(__file__))

import pytest  # noqa: E402

from fakes import make_session  # noqa: E402

from ascent.context import (  # noqa: E402
    ContextScope,
    SourceResult,
    load_brand,
    load_campaign_snapshot,
    load_email_connection,
    load_meta_ads_connection,
    load_store_catalog,
)


class FakePool:
    """Minimal asyncpg-pool shape: one queued row (or raise) per fetchrow."""

    def __init__(self, row=None, *, raises: Exception | None = None) -> None:
        self.row = row
        self.raises = raises
        self.queries: list[tuple[str, str]] = []

    def acquire(self):  # type: ignore[no-untyped-def]
        return _Acquire(self)

    async def _fetchrow(self, sql: str, arg: str):  # type: ignore[no-untyped-def]
        self.queries.append((sql, arg))
        if self.raises is not None:
            raise self.raises
        return self.row


class _Acquire:
    def __init__(self, pool: FakePool) -> None:
        self._pool = pool

    async def __aenter__(self):  # type: ignore[no-untyped-def]
        return _Conn(self._pool)

    async def __aexit__(self, *exc):  # type: ignore[no-untyped-def]
        return False


class _Conn:
    def __init__(self, pool: FakePool) -> None:
        self._pool = pool

    async def fetchrow(self, sql: str, arg: str):  # type: ignore[no-untyped-def]
        return await self._pool._fetchrow(sql, arg)


# --- scope ----------------------------------------------------------------


def test_scope_from_session_takes_the_bound_campaign():
    scope = ContextScope.from_session(make_session(campaign_id="camp-1"))
    assert (scope.campaign_id, scope.user_id) == ("camp-1", "U1")
    assert scope.brand_id is None
    assert scope.has_target is True


def test_scope_without_a_target_reads_nothing():
    assert ContextScope.from_session(make_session()).has_target is False


# --- brand ----------------------------------------------------------------


@pytest.mark.asyncio
async def test_brand_loads_through_the_bound_campaign():
    pool = FakePool(
        {
            "id": "brand-1",
            "name": "Kanco",
            "website": "https://kanco.ai",
            "tagline": "GTM ops",
            "industry": "saas",
        }
    )

    out = await load_brand(pool, ContextScope(campaign_id="camp-1"))

    assert out.is_ok
    assert out.data.name == "Kanco"
    assert out.data.industry == "saas"
    # Ownership comes from the campaign, not from a caller-supplied brand id.
    sql, arg = pool.queries[0]
    assert "JOIN brands" in sql and arg == "camp-1"


@pytest.mark.asyncio
async def test_brand_loads_directly_for_a_campaignless_agent():
    """A brand-threaded profile has no campaign to follow."""
    pool = FakePool(
        {"id": "brand-1", "name": "Kanco", "website": None, "tagline": None, "industry": None}
    )

    out = await load_brand(pool, ContextScope(brand_id="brand-1"))

    assert out.is_ok and out.data.id == "brand-1"
    sql, arg = pool.queries[0]
    assert "FROM brands" in sql and arg == "brand-1"


@pytest.mark.asyncio
async def test_brand_with_no_target_is_absent_without_querying():
    pool = FakePool()
    out = await load_brand(pool, ContextScope())
    assert out.status == "missing"
    assert pool.queries == []


@pytest.mark.asyncio
async def test_brand_read_failure_is_error_not_missing():
    pool = FakePool(raises=RuntimeError("connection reset"))
    out = await load_brand(pool, ContextScope(campaign_id="camp-1"))
    assert out.status == "error"
    assert out.is_unknown is True
    assert "connection reset" in out.detail


# --- email connection -----------------------------------------------------


@pytest.mark.asyncio
async def test_email_connected_row_reports_connected():
    pool = FakePool({"email": "hi@kanco.ai", "status": "connected", "mailbox_count": 1})
    out = await load_email_connection(pool, ContextScope(campaign_id="camp-1"))
    assert out.is_ok
    assert out.data.connected is True
    assert out.data.email == "hi@kanco.ai"


@pytest.mark.asyncio
async def test_email_never_connected_is_missing():
    """No row at all — the user has to set one up."""
    pool = FakePool(None)
    out = await load_email_connection(pool, ContextScope(campaign_id="camp-1"))
    assert out.status == "missing"
    assert out.data is None


@pytest.mark.asyncio
async def test_a_revoked_mailbox_is_ok_but_not_connected():
    """Distinguishable from "never connected": reconnect, do not set up."""
    pool = FakePool({"email": "hi@kanco.ai", "status": "revoked", "mailbox_count": 1})
    out = await load_email_connection(pool, ContextScope(campaign_id="camp-1"))
    assert out.is_ok
    assert out.data.connected is False
    assert out.data.status == "revoked"


@pytest.mark.asyncio
async def test_email_read_failure_must_not_look_like_no_mailbox():
    pool = FakePool(raises=RuntimeError("relation does not exist"))
    out = await load_email_connection(pool, ContextScope(campaign_id="camp-1"))
    assert out.status == "error"
    assert out.is_unknown is True
    # The caller has nothing to branch on, which is the point.
    assert out.data is None


@pytest.mark.asyncio
async def test_email_query_never_selects_the_tokens():
    pool = FakePool({"email": "hi@kanco.ai", "status": "connected", "mailbox_count": 1})
    await load_email_connection(pool, ContextScope(campaign_id="camp-1"))
    sql, _ = pool.queries[0]
    assert "access_token" not in sql and "refresh_token" not in sql


# --- meta ads connection --------------------------------------------------


def _meta_row(**over):
    row = {
        "status": "connected",
        "ad_account_id": "act_1",
        "ad_account_name": "Kanco US",
        "currency": "USD",
        "meta_user_name": "Sun",
    }
    row.update(over)
    return row


@pytest.mark.asyncio
async def test_meta_ads_is_ready_only_with_an_account_chosen():
    """A grant without an account cannot spend, so it is not ready."""
    ready = await load_meta_ads_connection(FakePool(_meta_row()), ContextScope(brand_id="b1"))
    assert ready.is_ok
    assert (ready.data.connected, ready.data.ready) == (True, True)
    assert ready.data.ad_account_name == "Kanco US"

    pending = await load_meta_ads_connection(
        FakePool(_meta_row(ad_account_id=None, ad_account_name=None)),
        ContextScope(brand_id="b1"),
    )
    assert pending.is_ok
    assert (pending.data.connected, pending.data.ready) == (True, False)


@pytest.mark.asyncio
async def test_meta_ads_never_connected_is_missing():
    pool = FakePool(None)
    out = await load_meta_ads_connection(pool, ContextScope(brand_id="b1"))
    assert out.status == "missing"
    assert out.data is None


@pytest.mark.asyncio
async def test_a_revoked_meta_connection_is_ok_but_not_connected():
    """Distinguishable from "never connected": reconnect, do not set up."""
    out = await load_meta_ads_connection(
        FakePool(_meta_row(status="revoked")), ContextScope(brand_id="b1")
    )
    assert out.is_ok
    assert out.data.connected is False
    assert out.data.ready is False
    assert out.data.status == "revoked"


@pytest.mark.asyncio
async def test_meta_ads_read_failure_must_not_look_like_disconnected():
    pool = FakePool(raises=RuntimeError("relation does not exist"))
    out = await load_meta_ads_connection(pool, ContextScope(brand_id="b1"))
    assert out.status == "error"
    assert out.is_unknown is True
    assert out.data is None


@pytest.mark.asyncio
async def test_meta_ads_query_never_selects_the_token():
    pool = FakePool(_meta_row())
    await load_meta_ads_connection(pool, ContextScope(brand_id="b1"))
    sql, arg = pool.queries[0]
    assert "access_token" not in sql
    assert arg == "b1"


@pytest.mark.asyncio
async def test_meta_ads_without_a_brand_is_absent_without_querying():
    """A campaign is not a tenant here — an ads chat threads on a brand."""
    pool = FakePool(_meta_row())
    out = await load_meta_ads_connection(pool, ContextScope(campaign_id="camp-1"))
    assert out.status == "missing"
    assert pool.queries == []


# --- campaign snapshot ----------------------------------------------------


@pytest.mark.asyncio
async def test_campaign_snapshot_parses_the_brief_intake_json():
    pool = FakePool(
        {
            "id": "camp-1",
            "name": "Fall seeding",
            "stage": "draft",
            "playbook": "product_seeding",
            "brand_id": "brand-1",
            "intake": '{"status": "proposal", "revision": 2}',
        }
    )

    out = await load_campaign_snapshot(pool, ContextScope(campaign_id="camp-1"))

    assert out.is_ok
    assert out.data.brief_intake == {"status": "proposal", "revision": 2}
    assert out.data.brief_status == "proposal"


@pytest.mark.asyncio
async def test_campaign_snapshot_without_a_brief_has_no_status():
    pool = FakePool(
        {
            "id": "camp-1",
            "name": "Fall seeding",
            "stage": "draft",
            "playbook": None,
            "brand_id": "brand-1",
            "intake": None,
        }
    )

    out = await load_campaign_snapshot(pool, ContextScope(campaign_id="camp-1"))

    assert out.is_ok
    assert out.data.brief_intake is None
    assert out.data.brief_status is None


@pytest.mark.asyncio
async def test_unreadable_intake_json_does_not_fail_the_read():
    """A corrupt blob loses the brief hint, not the campaign row."""
    pool = FakePool(
        {
            "id": "camp-1",
            "name": "Fall seeding",
            "stage": "draft",
            "playbook": None,
            "brand_id": "brand-1",
            "intake": "{not json",
        }
    )

    out = await load_campaign_snapshot(pool, ContextScope(campaign_id="camp-1"))

    assert out.is_ok
    assert out.data.name == "Fall seeding"
    assert out.data.brief_intake is None


# --- store catalog --------------------------------------------------------


@pytest.mark.asyncio
async def test_store_catalog_gives_each_product_its_own_page(monkeypatch):
    """The link is the point: a brand homepage is not a product."""
    monkeypatch.setenv("STOREFRONT_URL_TEMPLATE", "https://{slug}.kay.com")
    pool = FakePool(
        {
            "slug": "plinic",
            "data": '{"products": ['
            '{"title": "Avocool Serum", "handle": "avocool-serum", "price": "28"},'
            '{"title": "Hidden", "handle": "hidden", "hidden": true},'
            '{"title": "No handle"}]}',
        }
    )

    out = await load_store_catalog(pool, ContextScope(campaign_id="camp-1"))

    assert out.is_ok
    assert out.data.slug == "plinic"
    assert [p.title for p in out.data.products] == ["Avocool Serum", "No handle"]
    assert out.data.products[0].url == "https://plinic.kay.com/us/products/avocool-serum-plinic"
    # A product with no handle has no page, and an invented one would 404.
    assert out.data.products[1].url is None


@pytest.mark.asyncio
async def test_a_brand_with_no_store_is_absent_not_an_error():
    """Campaigns predate the shop, so no store is a normal state."""
    out = await load_store_catalog(FakePool(None), ContextScope(campaign_id="camp-1"))
    assert out.status == "missing"


@pytest.mark.asyncio
async def test_unreadable_store_data_keeps_the_slug():
    pool = FakePool({"slug": "plinic", "data": "{not json"})
    out = await load_store_catalog(pool, ContextScope(campaign_id="camp-1"))
    assert out.is_ok
    assert out.data.slug == "plinic"
    assert out.data.products == ()


@pytest.mark.asyncio
async def test_no_pool_is_an_error_everywhere():
    """Offline or unconnected store: unknown, never "nothing is configured"."""
    scope = ContextScope(campaign_id="camp-1", brand_id="b1")
    for loader in (
        load_brand,
        load_email_connection,
        load_campaign_snapshot,
        load_meta_ads_connection,
        load_store_catalog,
    ):
        out = await loader(None, scope)
        assert out.status == "error", loader.__name__


# --- partial failure ------------------------------------------------------


@pytest.mark.asyncio
async def test_one_failing_source_leaves_the_others_usable():
    brand = await load_brand(
        FakePool({"id": "b", "name": "Kanco", "website": None, "tagline": None, "industry": None}),
        ContextScope(campaign_id="camp-1"),
    )
    email = await load_email_connection(
        FakePool(raises=RuntimeError("timeout")), ContextScope(campaign_id="camp-1")
    )

    assert brand.is_ok and brand.data.name == "Kanco"
    assert email.is_unknown


def test_value_or_falls_back_only_when_not_ok():
    ok: SourceResult[str] = SourceResult.loaded("s", "real")
    assert ok.value_or("fallback") == "real"
    assert SourceResult.absent("s").value_or("fallback") == "fallback"
    assert SourceResult.failed("s", "boom").value_or("fallback") == "fallback"
