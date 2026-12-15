"""PostgresBriefStore: projection columns + upsert SQL (fake pool), and an
optional live round-trip when DATABASE_URL points at a reachable Postgres."""

from __future__ import annotations

import importlib.util
import json
import os
import sys
import uuid
from pathlib import Path

import pytest

PKG_ROOT = Path(__file__).resolve().parents[2]
PLUGIN_DIR = PKG_ROOT / "plugins" / "creator-campaign"


def _load(name: str, filename: str):
    qual = f"cc_store_test_{name}"
    if qual in sys.modules:
        return sys.modules[qual]
    spec = importlib.util.spec_from_file_location(qual, PLUGIN_DIR / filename)
    module = importlib.util.module_from_spec(spec)
    sys.modules[qual] = module
    spec.loader.exec_module(module)
    return module


store_mod = _load("store", "store.py")
brief_mod = _load("brief", "brief.py")


# ---------------------------------------------------------------------------
# Fake asyncpg pool
# ---------------------------------------------------------------------------


class FakeConn:
    def __init__(self, fetchrow_result=None, fetch_result=None):
        self.fetchrow_result = fetchrow_result
        self.fetch_result = fetch_result or []
        self.calls: list[tuple[str, str, tuple]] = []

    async def fetchrow(self, sql: str, *args):
        self.calls.append(("fetchrow", sql, args))
        return self.fetchrow_result

    async def fetch(self, sql: str, *args):
        self.calls.append(("fetch", sql, args))
        return self.fetch_result

    async def execute(self, sql: str, *args):
        self.calls.append(("execute", sql, args))
        return "INSERT 0 1"


class _Acquire:
    def __init__(self, conn):
        self._conn = conn

    async def __aenter__(self):
        return self._conn

    async def __aexit__(self, *exc):
        return False


class FakePool:
    def __init__(self, conn: FakeConn):
        self.conn = conn

    def acquire(self):
        return _Acquire(self.conn)


_FIELDS = {
    "brand": "Melixir",
    "product": "vegan lip butter",
    "target_audience": "20-30s clean-beauty fans",
    "budget": "5,000,000 KRW",
    "platforms": ["tiktok"],
    "deliverables": "1 reel + 3 stories",
    "timeline": "2026-10",
    "goals": "awareness",
    "tone": "minimal",
    "product_url": "https://melixir.com",
    "compensation": "제품 증정",
    "disclosure": "캡션 앞부분에 #ad를 넣고 플랫폼 브랜디드 콘텐츠 표시를 켜 주세요.",
}


def _full_brief(campaign_id: str) -> dict:
    criteria = {name: {"none": True} for name in brief_mod.CRITERIA_FIELDS}
    criteria.update(
        {
            "market": {"countries": ["South Korea"]},
            "language": {"languages": ["ko"]},
            "creator_tier": {"tier": "nano"},
            "topics": {"hashtags": ["비건뷰티", "립케어"]},
            "content_keywords": {"keywords": ["립밤", "루틴"]},
            "bio_keywords": {"keywords": ["비건"]},
        }
    )
    valid, errors = brief_mod.validate_criteria(criteria)
    assert errors == []
    brief, missing, _unknown, refused = brief_mod.create_brief(
        campaign_id, _FIELDS, valid, inferred=["brand", "product", "target_audience", "tone"]
    )
    assert brief is not None and missing == [] and refused == {}
    return brief


# ---------------------------------------------------------------------------
# project_columns
# ---------------------------------------------------------------------------


def test_project_columns_maps_typed_fields():
    brief = _full_brief("c1")
    cols = store_mod.project_columns(brief)
    assert cols["objective"] == "awareness"
    assert cols["product_info"] == {
        "brand": "Melixir",
        "product": "vegan lip butter",
        "product_url": "https://melixir.com",
    }
    # Criteria land in the typed columns as their rendered display text.
    assert cols["target_audience"]["description"] == "20-30s clean-beauty fans"
    assert cols["target_audience"]["market"] == brief["criteria"]["market"]["display"]
    assert cols["target_audience"]["language"] == brief["criteria"]["language"]["display"]
    assert cols["platform_requirements"]["platforms"] == ["tiktok"]
    assert cols["platform_requirements"]["creator_tier"] == brief["criteria"]["creator_tier"]["display"]
    assert cols["deliverables"] == {"description": "1 reel + 3 stories"}
    assert cols["timeline"] == {"description": "2026-10"}
    assert cols["content_guidelines"] == "minimal"
    assert cols["budget"] == 5_000_000
    assert cols["ready"] is True


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("5,000,000 KRW", 5_000_000),
        ("500만원", 5_000_000),
        ("$3k", 3_000),
        ("1.5m", 1_500_000),
        ("$3k-5k", None),  # range: does not fit one DECIMAL column
        ("3천", 3_000),
        ("2억", 200_000_000),
        ("TBD", None),
        (None, None),
        (7500, 7500.0),
    ],
)
def test_parse_budget_amount(raw, expected):
    assert store_mod.parse_budget_amount(raw) == expected


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("affiliate", "affiliate"),
        ("Affiliate", "affiliate"),
        ("paid-collab-call", "paid_collab_call"),
        ("product seeding", "product_seeding"),
        # Unknown values fall back to the column default rather than silently
        # switching shipping off.
        ("commission", None),
        ("", None),
        (None, None),
    ],
)
def test_chosen_playbook(raw, expected):
    assert store_mod.chosen_playbook({"fields": {"playbook": raw}}) == expected


def test_chosen_playbook_prefers_offers_over_the_legacy_type():
    assert store_mod.chosen_playbook({"fields": {"offers": ["ad_creative"], "campaign_type": "ad_creative"}}) == "paid_direct"
    assert store_mod.chosen_playbook({"fields": {"offers": ["paid", "affiliate"]}}) == "paid_collab_call"
    assert store_mod.chosen_playbook({"fields": {"offers": ["gifted", "paid"]}}) is None
    assert store_mod.chosen_playbook({"fields": {"playbook": "paid_direct"}}) == "paid_direct"


def test_project_columns_proposal_row_projects_nulls_and_not_ready():
    # While the CM refines the text proposal, the row carries only the prose;
    # every typed column stays empty and the web readiness flag stays off.
    cols = store_mod.project_columns(
        {"campaign_id": "c2", "status": "proposal", "proposal_version": 1, "proposal_text": "제안…"}
    )
    assert cols["ready"] is False
    assert all(v in (None, False) for v in cols.values())


# ---------------------------------------------------------------------------
# Upsert / load through a fake pool
# ---------------------------------------------------------------------------


async def test_save_upserts_intake_and_projections():
    conn = FakeConn()
    store = store_mod.PostgresBriefStore(FakePool(conn))
    brief = _full_brief("11111111-1111-1111-1111-111111111111")
    await store.save(brief)

    assert len(conn.calls) == 2
    assert conn.calls[0][0] == "fetchrow"
    kind, sql, args = conn.calls[1]
    assert kind == "execute"
    assert "INSERT INTO campaign_briefs" in sql
    assert "ON CONFLICT (campaign_id) DO UPDATE" in sql
    assert "ready = EXCLUDED.ready" in sql  # mirrors intake.status == "final"
    # $2 campaign_id, $3 intake json, $9 budget, $15 ready
    assert args[1] == "11111111-1111-1111-1111-111111111111"
    assert json.loads(args[2]) == brief
    assert args[8] == 5_000_000
    assert args[14] is True


async def test_save_writes_the_chosen_playbook_onto_the_campaign():
    conn = FakeConn()
    store = store_mod.PostgresBriefStore(FakePool(conn))
    brief = _full_brief("22222222-2222-2222-2222-222222222222")
    brief["fields"]["playbook"] = "affiliate"
    await store.save(brief)

    assert len(conn.calls) == 3
    _kind, sql, args = conn.calls[2]
    assert "UPDATE campaigns SET playbook" in sql
    assert args == ("22222222-2222-2222-2222-222222222222", "affiliate")


async def test_save_leaves_the_playbook_alone_when_the_cm_named_none():
    conn = FakeConn()
    store = store_mod.PostgresBriefStore(FakePool(conn))
    await store.save(_full_brief("33333333-3333-3333-3333-333333333333"))

    assert len(conn.calls) == 2  # read the stored campaign type, then the brief upsert


async def test_save_keeps_a_campaign_type_the_brief_omitted():
    stored = {"fields": {"campaignType": "tiktok_shop_agent"}}
    conn = FakeConn(fetchrow_result={"intake": stored})
    store = store_mod.PostgresBriefStore(FakePool(conn))
    brief = _full_brief("44444444-4444-4444-4444-444444444444")
    await store.save(brief)
    saved = json.loads(conn.calls[1][2][2])
    assert saved["fields"]["campaignType"] == "tiktok_shop_agent"


async def test_load_parses_intake_json_and_handles_missing():
    brief = _full_brief("c3")
    conn = FakeConn(fetchrow_result={"intake": json.dumps(brief)})
    store = store_mod.PostgresBriefStore(FakePool(conn))
    assert await store.load("c3") == brief

    assert await store_mod.PostgresBriefStore(FakePool(FakeConn())).load("c3") is None
    empty = FakeConn(fetchrow_result={"intake": None})
    assert await store_mod.PostgresBriefStore(FakePool(empty)).load("c3") is None


async def test_list_ids_queries_rows_with_intake():
    conn = FakeConn(fetch_result=[{"campaign_id": "a"}, {"campaign_id": "b"}])
    store = store_mod.PostgresBriefStore(FakePool(conn))
    assert await store.list_ids() == ["a", "b"]
    assert "intake IS NOT NULL" in conn.calls[0][1]


# ---------------------------------------------------------------------------
# Live round-trip (rolled back) when a real database is reachable
# ---------------------------------------------------------------------------


async def test_live_round_trip_if_database_available():
    dsn = os.environ.get("DATABASE_URL")
    if not dsn:
        pytest.skip("DATABASE_URL not set")
    asyncpg = pytest.importorskip("asyncpg")
    try:
        conn = await asyncpg.connect(dsn)
    except Exception as exc:  # noqa: BLE001 - DB not reachable in this env
        pytest.skip(f"postgres not reachable: {exc}")

    class OneConnPool:
        def acquire(self_inner):  # noqa: N805
            return _Acquire(conn)

    tx = conn.transaction()
    await tx.start()
    try:
        brand_id, campaign_id = str(uuid.uuid4()), str(uuid.uuid4())
        await conn.execute(
            "INSERT INTO brands (id, name, slug) VALUES ($1, 'cc-test', $2)",
            brand_id,
            f"cc-test-{brand_id[:8]}",
        )
        await conn.execute(
            "INSERT INTO campaigns (id, brand_id, name, updated_at) VALUES ($1, $2, 'cc-test', now())",
            campaign_id,
            brand_id,
        )
        store = store_mod.PostgresBriefStore(OneConnPool())
        brief = _full_brief(campaign_id)
        await store.save(brief)
        await store.save(brief)  # idempotent upsert on the unique campaign_id
        loaded = await store.load(campaign_id)
        assert loaded == brief
        row = await conn.fetchrow(
            "SELECT objective, budget FROM campaign_briefs WHERE campaign_id = $1::uuid",
            campaign_id,
        )
        assert row["objective"] == "awareness"
        assert float(row["budget"]) == 5_000_000
    finally:
        await tx.rollback()
        await conn.close()
