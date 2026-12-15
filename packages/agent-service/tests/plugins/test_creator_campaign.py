"""creator-campaign plugin running through the Ascent registry + CM wiring.

The plugin's own unit tests live in ``plugins/creator-campaign/tests``. Here we
prove the *integration*: the loader registers its four tools, the CM allowlist
exposes them, the skill is advertised, the create/update gates behave the same
when driven via ``registry.dispatch`` with a ``ToolContext``, and storage picks
Postgres vs file based on the bound campaign + session-store pool.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from fakes import FakeStore, profile, toolset  # noqa: E402

from ascent.agent.system_prompt import build_system_prompt  # noqa: E402
from ascent.config import Config, plugins_settings_from_env  # noqa: E402
from ascent.plugins import PluginLoader, load_plugins, plugin_tool_names, unload_plugins  # noqa: E402
from ascent.tools import ToolContext, registry  # noqa: E402
from ascent.tools.registry import ToolRegistry  # noqa: E402


def _enabled_tools(disabled: list[str] | None = None, name: str = "creator-campaign") -> list[str]:
    """What the profile's chat would be offered right now."""
    return profile(name).enabled_tools(plugin_tool_names(), disabled)

PKG_ROOT = Path(__file__).resolve().parents[2]
PLUGINS_DIR = PKG_ROOT / "plugins"
SKILLS_DIR = PKG_ROOT / "skills"

PLUGIN_TOOLS = [
    "campaign_context_get",
    "campaign_plan",
    "campaign_proposal_save",
    "campaign_brief_create",
    "campaign_brief_update",
    "campaign_brief_get",
    "signup_form_write",
    "signup_form_products",
    "signup_applications_list",
    "signup_application_get",
]


def _ctx(session_id: str = "sess-cc-000001", **kwargs) -> ToolContext:
    base = dict(
        session_key="ascent:cm:http:user:t",
        session_id=session_id,
        campaign_id=None,
        store=FakeStore(),
        skills_dir=str(SKILLS_DIR),
    )
    base.update(kwargs)
    return ToolContext(**base)


@pytest.fixture
def reg(tmp_path: Path, monkeypatch) -> ToolRegistry:
    """Isolated registry with the plugin loaded and briefs stored under a tmp HERMES_HOME."""
    monkeypatch.setenv("HERMES_HOME", str(tmp_path / "hermes-home"))
    isolated = ToolRegistry()
    loader = PluginLoader(registry=isolated)
    loaded = loader.load([PLUGINS_DIR], enabled=["creator-campaign"])
    assert [p.key for p in loaded] == ["creator-campaign"]
    yield isolated
    loader.unload_all()
    # Isolated loaders register turn handlers on the process-global map and
    # unregister them on unload — that empties the session's handler even though
    # default_loader still thinks plugins are loaded. Force a full reload.
    unload_plugins()
    load_plugins([PLUGINS_DIR])


async def _call(reg: ToolRegistry, name: str, args: dict, ctx: ToolContext | None = None) -> dict:
    return json.loads(await reg.dispatch(name, args, ctx or _ctx()))


# ---------------------------------------------------------------------------
# Wiring
# ---------------------------------------------------------------------------


def test_default_plugins_dir_points_at_repo_plugins(monkeypatch):
    for var in ("ASCENT_PLUGINS_DIR", "ASCENT_PLUGINS_ENABLED", "ASCENT_PLUGINS_DISABLED"):
        monkeypatch.delenv(var, raising=False)
    roots, enabled, disabled = plugins_settings_from_env({})
    assert [Path(r) for r in roots] == [PLUGINS_DIR]
    assert enabled is None and disabled == []

    cfg = Config.from_env(
        {
            "DATABASE_URL": "postgres://x",
            "ASCENT_PLUGINS_DIR": f"/a{os.pathsep}~/b",
            "ASCENT_PLUGINS_ENABLED": "creator-campaign, other",
            "ASCENT_PLUGINS_DISABLED": "other",
        }
    )
    assert cfg.plugins_dirs == ["/a", "~/b"]
    assert cfg.plugins_enabled == ["creator-campaign", "other"]
    assert cfg.plugins_disabled == ["other"]


def test_plugin_tools_join_cm_allowlist(monkeypatch, tmp_path: Path):
    monkeypatch.setenv("HERMES_HOME", str(tmp_path))
    unload_plugins()
    try:
        assert not any(n in _enabled_tools() for n in PLUGIN_TOOLS)
        load_plugins([PLUGINS_DIR])
        # All repo plugins load, in whatever order the directory gives; what
        # matters is that every creator-campaign tool is among them.
        names = plugin_tool_names()
        assert set(PLUGIN_TOOLS) <= set(names)
        assert "search_own_creators" in names  # creator-sourcing joins too
        enabled = _enabled_tools()
        declared = toolset("creator-campaign")
        assert enabled[: len(declared)] == declared
        assert set(PLUGIN_TOOLS) <= set(enabled)
        assert "search_own_creators" in enabled
        # The board and its ops adapters are Kaya's own set.
        assert {"campaign_board_get", "creator_get", "outreach_next_batch"} <= set(enabled)
        # Borrowed by name: inbox reads + drafting, logistics reads.
        assert {"get_conversation", "create_draft", "create_drafts", "creators_get", "list_shipments", "get_shipment", "track_shipment", "track_shipments"} <= set(enabled)
        # Not borrowed: the inbox bot's own list, and every write that moves a
        # parcel. Store, marketing, research and ads stay with their bots.
        assert "list_inbox" not in enabled
        assert "create_shipment" not in enabled
        assert "update_shipment" not in enabled
        assert "create_store" not in enabled
        assert "marketing_kit_open" not in enabled
        assert "market_research_run" not in enabled
        assert "list_ad_campaigns" not in enabled
        assert "select_ad_account" not in enabled
        # Nothing here sends, pays, selects or approves — those are buttons.
        for forbidden in ("draft_send", "draft_approve", "payment_pay", "content_approve"):
            assert forbidden not in enabled
        defs = registry.get_definitions(enabled)
        assert {d["function"]["name"] for d in defs} >= set(PLUGIN_TOOLS)
        prompt = build_system_prompt(profile("creator-campaign"), skills_dir=str(SKILLS_DIR))
        assert "# Plugins" in prompt
        assert "- `creator-campaign` —" in prompt
        assert (
            "Tools: `campaign_context_get`, `campaign_plan`, `campaign_proposal_save`, "
            "`campaign_brief_create`, `campaign_brief_update`, `campaign_brief_get`, "
            "`signup_form_write`, `signup_form_products`, `signup_applications_list`, "
            "`signup_application_get`"
            in prompt
        )
        assert "research_list" in enabled
        assert "research_get_section" in enabled
        assert "market_research_run" not in enabled
        assert "campaign_brief_research" not in enabled
        unload_plugins()
        assert not registry.has("campaign_brief_create")
        assert "# Plugins" not in build_system_prompt(
            profile("creator-campaign"), skills_dir=str(SKILLS_DIR)
        )
    finally:
        load_plugins([PLUGINS_DIR])


def test_tools_disabled_removes_tools_and_their_guidance():
    cfg = Config.from_env({"DATABASE_URL": "postgres://x", "ASCENT_CREATOR_CAMPAIGN_TOOLS_DISABLED": "bind_campaign"})
    assert cfg.creator_campaign_tools_disabled == ["bind_campaign"]
    enabled = _enabled_tools(cfg.creator_campaign_tools_disabled)
    assert "bind_campaign" not in enabled
    assert "clarify" in enabled

    full = build_system_prompt(profile("creator-campaign"), skills_dir=str(SKILLS_DIR))
    trimmed = build_system_prompt(
        profile("creator-campaign"), skills_dir=str(SKILLS_DIR), disabled_tools=cfg.creator_campaign_tools_disabled
    )
    # Operating-guideline bullet that names the disabled tool is dropped.
    assert "use `bind_campaign`" in full
    assert "use `bind_campaign`" not in trimmed
    assert "Skills are mandatory" in trimmed  # unrelated guidance kept


def test_skill_is_advertised_with_frontmatter_description():
    prompt = build_system_prompt(profile("creator-campaign"), skills_dir=str(SKILLS_DIR))
    assert "- `creator-campaign` — Campaign brief intake" in prompt
    assert "- `creator-sourcing` —" in prompt
    assert "outreach-specialist" not in prompt


async def test_skill_view_returns_plugin_skill():
    raw = await registry.dispatch("skill_view", {"name": "creator-campaign"}, _ctx())
    payload = json.loads(raw)
    assert payload["name"] == "creator-campaign"
    assert "campaign_brief_create" in payload["content"]
    assert "campaign_brief_update" in payload["content"]
    assert "delegate_task" not in payload["content"]


# ---------------------------------------------------------------------------
# Create / update gates through the registry (mirrors the plugin's own tests)
# ---------------------------------------------------------------------------

FACTS = {
    "brand": "Nike",
    "product": "Pegasus",
    "budget": "5,000,000 KRW",
    "platforms": ["instagram", "tiktok"],
    "deliverables": "1 reel + 3 stories",
    "timeline": "2026-10",
    "compensation": "제품 증정",
    # Written per campaign and checked against the play's rule: #ad, in the
    # visible part of the caption, and no 유료 협업 on a gifted offer.
    "disclosure": "캡션 앞부분에 #ad를 넣고 플랫폼 브랜디드 콘텐츠 표시를 켜 주세요. 금전 지급 없이 제품만 제공됩니다.",
}


def _criteria():
    import importlib.util
    import sys

    name = "creator_campaign_criteria"
    if name in sys.modules:
        return sys.modules[name]
    path = PLUGINS_DIR / "creator-campaign" / "criteria.py"
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    assert spec.loader is not None
    spec.loader.exec_module(mod)
    return mod


def all_criteria(**over):
    crit = {name: {"none": True} for name in _criteria().CRITERIA_FIELDS}
    crit.update(
        {
            "market": {"countries": ["South Korea"]},
            "language": {"languages": ["ko"]},
            "creator_tier": {"tier": "micro"},
            "account_type": {"type": "creator", "exclude_private": True},
            "creator_profile": {"text": "creators posting running routines"},
            "topics": {"hashtags": ["러닝", "마라톤"]},
            "content_keywords": {"keywords": ["러닝화", "기록"]},
            "bio_keywords": {"keywords": ["러너"]},
            "activity": {"posts_per_week": 1},
        }
    )
    crit.update(over)
    return crit


async def test_nothing_is_written_while_the_proposal_is_text(reg: ToolRegistry):
    empty = await _call(reg, "campaign_brief_get", {})
    assert empty["exists"] is False
    assert "campaign_brief_create" in empty["next_step"]
    assert {c["field"] for c in empty["criteria_catalog"]} >= {"market", "creator_tier", "excluded_accounts"}

    refused = await _call(reg, "campaign_brief_update", {"fields": {"budget": "7M KRW"}})
    assert refused["error"] == "no_brief"

    partial = await _call(reg, "campaign_brief_create", {"fields": {"brand": "Nike"}, "criteria": {}})
    assert partial["error"] == "brief_incomplete"
    # platforms is product-fixed (TikTok), so it is never one of the gaps.
    assert partial["missing"][:4] == ["product", "budget", "deliverables", "timeline"]
    assert "platforms" not in partial["missing"]
    assert "market" in partial["missing"]
    home = Path(os.environ["HERMES_HOME"])
    assert not (home / "campaigns").is_dir() or not list((home / "campaigns").glob("*.json"))


async def test_an_open_exploration_axis_is_refused(reg: ToolRegistry):
    EXPLORATION_AXES = _criteria().EXPLORATION_AXES

    # Each axis needs real keywords — the CM's own guess when the user has no
    # preference. "제한 없음" would delete search combinations, not widen them.
    for axis in EXPLORATION_AXES:
        refused = await _call(
            reg, "campaign_brief_create", {"fields": FACTS, "criteria": all_criteria(**{axis: {"none": True}})}
        )
        assert refused["error"] == "brief_incomplete"
        assert [c["field"] for c in refused["invalid_criteria"]] == [axis]
        assert "제한 없음" in refused["invalid_criteria"][0]["error"]

    ok = await _call(reg, "campaign_brief_create", {"fields": FACTS, "criteria": all_criteria()})
    assert ok["created"] is True


async def test_an_exploration_axis_cannot_be_unset(reg: ToolRegistry):
    EXPLORATION_AXES = _criteria().EXPLORATION_AXES

    await _call(reg, "campaign_brief_create", {"fields": FACTS, "criteria": all_criteria()})
    out = await _call(reg, "campaign_brief_update", {"unset": list(EXPLORATION_AXES) + ["tone"]})
    assert set(out["refused"]) == set(EXPLORATION_AXES)
    assert out["criteria"]["topics"]["params"] == {"hashtags": ["러닝", "마라톤"]}


async def test_create_then_update_persists_a_final_brief(reg: ToolRegistry):
    done = await _call(
        reg,
        "campaign_brief_create",
        {"fields": FACTS, "criteria": all_criteria(), "inferred": ["brand", "product"]},
    )
    assert done["created"] is True and done["status"] == "final" and done["version"] == 1
    # TikTok is fixed by the product: whatever the CM passed is overwritten.
    assert done["fields"]["platforms"] == ["tiktok"]
    assert done["sources"]["brand"] == "site" and done["sources"]["budget"] == "user"
    assert done["criteria"]["creator_tier"]["display"].startswith("마이크로")
    # create stops: the user edits the brief before sourcing starts.
    assert "STOP" in done["next_step"] and "Okay" in done["next_step"]
    assert "delegate_task" not in done["next_step"]

    edited = await _call(reg, "campaign_brief_update", {"fields": {"budget": "7M KRW"}})
    assert edited["changed"] == ["budget"] and edited["version"] == 2 and edited["status"] == "final"
    got = await _call(reg, "campaign_brief_get", {})
    assert got["exists"] is True and got["fields"]["budget"] == "7M KRW"
    home = Path(os.environ["HERMES_HOME"])
    assert (home / "campaigns" / "session-sess-cc-000001.json").is_file()


async def test_session_scoped_default_campaign_and_explicit_ids(reg: ToolRegistry):
    base = {"criteria": all_criteria()}
    await _call(reg, "campaign_brief_create", {**base, "fields": {**FACTS, "brand": "A"}}, _ctx("sess-aaaa"))
    await _call(
        reg, "campaign_brief_create", {**base, "fields": {**FACTS, "brand": "B"}, "campaign_id": "camp-b"}, _ctx("sess-aaaa")
    )

    same = await _call(reg, "campaign_brief_get", {}, _ctx("sess-aaaa"))
    other = await _call(reg, "campaign_brief_get", {}, _ctx("sess-zzzz"))
    explicit = await _call(reg, "campaign_brief_get", {"campaign_id": "camp-b", "list_all": True}, _ctx("sess-zzzz"))

    assert same["fields"]["brand"] == "A"
    assert other["exists"] is False
    assert explicit["fields"]["brand"] == "B"
    assert set(explicit["all_campaigns"]) == {"camp-b", "session-sess-aaaa"}


async def test_bad_arguments_return_plugin_errors_not_crashes(reg: ToolRegistry):
    await _call(reg, "campaign_brief_create", {"fields": FACTS, "criteria": all_criteria()})
    empty = await _call(reg, "campaign_brief_update", {})
    assert empty["error"].startswith("Nothing to update")
    wrong = await _call(reg, "campaign_brief_update", {"fields": "budget=5M"})
    assert "`fields` must be an object" in wrong["error"]
    wrong = await _call(reg, "campaign_brief_create", {"fields": FACTS, "criteria": "x"})
    assert "`criteria` must be an object" in wrong["error"]


# ---------------------------------------------------------------------------
# Storage selection: Postgres for the bound campaign, file otherwise
# ---------------------------------------------------------------------------


class _FakeConn:
    def __init__(self):
        self.saved_intake: str | None = None
        self.calls: list[tuple[str, str, tuple]] = []

    async def fetchrow(self, sql: str, *args):
        self.calls.append(("fetchrow", sql, args))
        return {"intake": self.saved_intake} if self.saved_intake is not None else None

    async def fetch(self, sql: str, *args):
        self.calls.append(("fetch", sql, args))
        return []

    async def execute(self, sql: str, *args):
        self.calls.append(("execute", sql, args))
        self.saved_intake = args[2]  # $3 intake json
        return "INSERT 0 1"


class _Acquire:
    def __init__(self, conn):
        self._conn = conn

    async def __aenter__(self):
        return self._conn

    async def __aexit__(self, *exc):
        return False


class _FakePool:
    def __init__(self, conn):
        self._conn = conn

    def acquire(self):
        return _Acquire(self._conn)


class PooledStore(FakeStore):
    """FakeStore that also exposes a live-looking asyncpg pool."""

    def __init__(self, conn):
        super().__init__()
        self.pool = _FakePool(conn)


BOUND = "11111111-1111-1111-1111-111111111111"


async def test_bound_campaign_with_pool_uses_postgres_not_files(reg: ToolRegistry, tmp_path):
    conn = _FakeConn()
    ctx = _ctx(campaign_id=BOUND, store=PooledStore(conn))

    out = await _call(
        reg, "campaign_brief_create", {"fields": {**FACTS, "brand": "Melixir"}, "criteria": all_criteria()}, ctx
    )
    assert out["campaign_id"] == BOUND
    executes = [c for c in conn.calls if c[0] == "execute" and "INSERT INTO campaign_briefs" in c[1]]
    assert executes
    assert all(call[2][1] == BOUND for call in executes)
    # Nothing landed on disk (HERMES_HOME is the tmp dir from the fixture).
    home = Path(os.environ["HERMES_HOME"])
    assert not list((home / "campaigns").glob("*.json")) if (home / "campaigns").is_dir() else True

    got = await _call(reg, "campaign_brief_get", {}, ctx)
    assert got["exists"] is True and got["fields"]["brand"] == "Melixir"


async def test_bound_campaign_wins_over_model_supplied_campaign_id(reg: ToolRegistry):
    conn = _FakeConn()
    ctx = _ctx(campaign_id=BOUND, store=PooledStore(conn))
    out = await _call(
        reg,
        "campaign_brief_create",
        {"fields": {**FACTS, "brand": "X"}, "criteria": all_criteria(), "campaign_id": "camp-made-up-by-llm"},
        ctx,
    )
    assert out["campaign_id"] == BOUND
    executes = [c for c in conn.calls if c[0] == "execute"]
    assert executes[0][2][1] == BOUND


async def test_pool_without_bound_campaign_falls_back_to_files(reg: ToolRegistry):
    conn = _FakeConn()
    ctx = _ctx(campaign_id=None, store=PooledStore(conn))
    await _call(reg, "campaign_brief_create", {"fields": {**FACTS, "brand": "FileBrand"}, "criteria": all_criteria()}, ctx)
    assert conn.calls == []  # Postgres untouched
    home = Path(os.environ["HERMES_HOME"])
    assert list((home / "campaigns").glob("*.json"))


class _AppsPool:
    def __init__(self, rows: list[dict]):
        self.rows = rows
        self.calls: list[tuple] = []

    async def fetch(self, sql: str, *args):
        self.calls.append(("fetch", sql, args))
        return self.rows

    async def fetchrow(self, sql: str, *args):
        self.calls.append(("fetchrow", sql, args))
        wanted = str(args[0])
        for row in self.rows:
            if str(row["id"]) == wanted:
                return row
        return None


class _AppsStore(FakeStore):
    def __init__(self, pool: _AppsPool):
        super().__init__()
        self.pool = pool


async def test_signup_applications_are_readable_and_omit_payment(reg: ToolRegistry):
    from datetime import datetime, timezone

    row = {
        "id": "22222222-2222-2222-2222-222222222222",
        "campaign_influencer_id": None,
        "full_name": "Mina Park",
        "email": "mina@example.com",
        "phone": "555-0100",
        "handle": "mina",
        "platform": "tiktok",
        "channels": [{"platform": "tiktok", "handle": "@mina"}],
        "address": {"line1": "1 Main St", "city": "Butte", "state": "MT", "country": "US", "postalCode": "59701"},
        "future_campaigns": True,
        "has_payment": True,
        "via": "open",
        "submitted_at": datetime(2026, 9, 28, tzinfo=timezone.utc),
        "payment_details": "ciphertext-must-not-leak",
    }
    pool = _AppsPool([row])
    ctx = _ctx(campaign_id=BOUND, store=_AppsStore(pool))

    listed = await _call(reg, "signup_applications_list", {"limit": 500}, ctx)
    assert listed["count"] == 1
    assert listed["applications"][0]["email"] == "mina@example.com"
    assert listed["applications"][0]["hasPayment"] is True
    # Every creator the campaign writes to gets the same link, so the row has
    # to say whether this was one of them confirming or a stranger applying.
    assert listed["applications"][0]["via"] == "open"
    assert "ciphertext" not in json.dumps(listed)
    assert pool.calls[0][2] == (BOUND, 100)

    one = await _call(reg, "signup_application_get", {"id": row["id"]}, ctx)
    assert one["application"]["fullName"] == "Mina Park"
    assert one["application"]["address"]["postalCode"] == "59701"

    missing = await _call(
        reg, "signup_application_get", {"id": "33333333-3333-3333-3333-333333333333"}, ctx
    )
    assert missing["error"] == "not_found"


async def test_signup_applications_without_a_database(reg: ToolRegistry):
    out = await _call(reg, "signup_applications_list", {}, _ctx(campaign_id=BOUND))
    assert out["error"] == "no_database"


# ---------------------------------------------------------------------------
# Products the brand pastes into chat
# ---------------------------------------------------------------------------


class _FormPool:
    """One campaign_forms row, seen through the SQL the tool actually writes."""

    def __init__(self, products: str | None = None):
        self.products = products
        self.calls: list[tuple] = []

    async def fetchrow(self, sql: str, *args):
        self.calls.append(("fetchrow", sql, args))
        return {"products": self.products}

    async def execute(self, sql: str, *args):
        self.calls.append(("execute", sql, args))
        self.products = args[3]
        return "INSERT 0 1"


class _FormStore(FakeStore):
    def __init__(self, pool: _FormPool):
        super().__init__()
        self.pool = pool


@pytest.fixture
def previews(monkeypatch):
    """Stand in for the one network request the preview makes."""
    from ascent import link_preview

    seen: list[str] = []

    def fake(url: str, **_kw):
        seen.append(url)
        if "nameless" in url:
            return link_preview.LinkPreview(url=url)
        return link_preview.LinkPreview(
            url=url, title="Glow C Serum", image="https://cdn.test/serum.jpg", price="39900 KRW"
        )

    monkeypatch.setattr(link_preview, "preview_link", fake)
    return seen


async def test_pasted_links_land_on_the_form_with_a_preview(reg: ToolRegistry, previews):
    pool = _FormPool()
    ctx = _ctx(campaign_id=BOUND, store=_FormStore(pool))

    out = await _call(
        reg,
        "signup_form_products",
        {"products": [{"url": "https://kross.test/products/serum"}]},
        ctx,
    )
    assert out["ok"] is True
    assert out["products"] == [
        {
            "url": "https://kross.test/products/serum",
            "title": "Glow C Serum",
            "price": "39900 KRW",
            "image": "https://cdn.test/serum.jpg",
        }
    ]
    assert out["link_only"] == []
    assert previews == ["https://kross.test/products/serum"]
    assert json.loads(pool.products)[0]["title"] == "Glow C Serum"


async def test_a_nameless_page_is_reported_so_the_reply_can_say_so(reg: ToolRegistry, previews):
    ctx = _ctx(campaign_id=BOUND, store=_FormStore(_FormPool()))
    out = await _call(
        reg, "signup_form_products", {"products": [{"url": "https://shop.test/nameless"}]}, ctx
    )
    assert out["products"] == [
        {"url": "https://shop.test/nameless", "title": None, "price": None, "image": None}
    ]
    assert out["link_only"] == ["https://shop.test/nameless"]


async def test_a_brand_stated_title_skips_the_fetch(reg: ToolRegistry, previews):
    ctx = _ctx(campaign_id=BOUND, store=_FormStore(_FormPool()))
    out = await _call(
        reg,
        "signup_form_products",
        {"products": [{"url": "https://shop.test/nameless", "title": "Rice Toner"}]},
        ctx,
    )
    assert out["products"][0]["title"] == "Rice Toner"
    assert previews == []


async def test_add_keeps_what_is_there_and_remove_drops_one(reg: ToolRegistry, previews):
    existing = json.dumps(
        [{"url": "https://kross.test/a", "title": "A", "price": None, "image": None}]
    )
    pool = _FormPool(existing)
    ctx = _ctx(campaign_id=BOUND, store=_FormStore(pool))

    added = await _call(
        reg,
        "signup_form_products",
        {"action": "add", "products": [{"url": "https://kross.test/b", "title": "B"}]},
        ctx,
    )
    assert [item["url"] for item in added["products"]] == [
        "https://kross.test/a",
        "https://kross.test/b",
    ]

    removed = await _call(
        reg,
        "signup_form_products",
        {"action": "remove", "products": [{"url": "https://kross.test/a"}]},
        ctx,
    )
    assert [item["url"] for item in removed["products"]] == ["https://kross.test/b"]
    # Removing never reaches out to the page it is dropping.
    assert previews == []


async def test_refuses_a_link_that_is_not_a_link(reg: ToolRegistry, previews):
    ctx = _ctx(campaign_id=BOUND, store=_FormStore(_FormPool()))
    out = await _call(reg, "signup_form_products", {"products": [{"url": "serum"}]}, ctx)
    assert "url" in out["error"]
    out = await _call(reg, "signup_form_products", {"products": []}, ctx)
    assert "error" in out


async def test_campaign_plan_scores_a_gifted_hundred_without_a_mailbox(reg: ToolRegistry):
    out = await _call(
        reg,
        "campaign_plan",
        {
            "budget_usd": 1000,
            "fee_per_creator": 0,
            "product_outside_budget": True,
            "insisted_goal": 100,
        },
    )
    assert out["ok"] is True
    plan = out["plan"]
    # No mailbox costs the schedule, not the headcount: $1,000 of gifts is 33.
    assert plan["recommended"]["goal"] == 33
    assert plan["recommended"]["businessDays"] is None
    assert plan["insisted"]["emailsNeeded"] == 1404
    assert plan["insisted"]["businessDays"] is None
    assert "1,404" in " ".join(plan["lines"])