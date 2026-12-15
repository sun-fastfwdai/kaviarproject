"""The market-research plugin: 28 tools, one implementation, one save gate.

The tools must not become a second way to write a brief. These tests check the
registration, the manifest agreement, the collection primitives, and that a
brief only persists through the sanitize gate — whether it arrives in one
``market_research_run`` call or through the ``research_*`` draft sequence
(which has its own tests in ``test_draft.py``).
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from ascent.plugins import PluginLoader, discover_plugins
from ascent.tools.registry import ToolContext, ToolRegistry

from .conftest import SITE

PLUGINS_DIR = Path(__file__).resolve().parents[2] / "plugins"
TOOLSET = "market_research"

_COLLECT = {
    "research_fetch_page",
    "research_check_presence",
    "research_search",
    "research_classify",
    "research_queries",
}
_WRITE = {
    "research_draft_open",
    "research_set_headline",
    "research_set_brand",
    "research_set_position",
    "research_set_product_class",
    "research_set_prop65",
    "research_set_ftc",
    "research_add_presence",
    "research_add_competitor",
    "research_add_segment",
    "research_grade_claim",
    "research_add_blocker",
    "research_add_labeling_flag",
    "research_add_angle",
    "research_add_voc",
    "research_add_source",
    "research_add_gap",
}
_GATE = {
    "research_draft_check",
    "research_draft_get",
    "research_commit",
    "research_get_section",
    "research_list",
}
TOOL_NAMES = {"market_research_run"} | _COLLECT | _WRITE | _GATE


@pytest.fixture
def plugin(tmp_path, monkeypatch):
    """The plugin module, loaded by path (the directory name has a hyphen), with
    its brief store pointed at a temp directory."""
    monkeypatch.setenv("MARKET_RESEARCH_DIR", str(tmp_path))
    from fakes import load_plugin_module

    return load_plugin_module("market_research_plugin", PLUGINS_DIR / "market-research")


# ---------------------------------------------------------------------------
# Registration
# ---------------------------------------------------------------------------


def test_the_manifest_and_the_code_agree(plugin) -> None:
    manifest = (PLUGINS_DIR / "market-research" / "plugin.yaml").read_text(encoding="utf-8")
    for name in TOOL_NAMES:
        assert name in manifest, f"{name} is not declared in plugin.yaml"

    registered: set[str] = set()

    class Ctx:
        def register_tool(self, *, name, **_kw):
            registered.add(name)

    plugin.register(Ctx())
    assert registered == TOOL_NAMES, "plugin.yaml and register() disagree"


def test_registering_adds_the_toolset_with_valid_schemas(plugin) -> None:
    registry = ToolRegistry()
    registered: dict[str, Any] = {}

    class Ctx:
        def register_tool(self, *, name, toolset, schema, handler, emoji=None):
            registered[name] = {"toolset": toolset, "schema": schema, "handler": handler}

    plugin.register(Ctx())
    assert set(registered) == TOOL_NAMES
    assert {t["toolset"] for t in registered.values()} == {TOOLSET}
    for name, entry in registered.items():
        assert entry["schema"]["name"] == name
        assert entry["schema"]["description"].strip()
        assert entry["schema"]["parameters"]["type"] == "object"
    assert registry is not None


def test_the_plugin_is_discovered_from_the_plugins_directory() -> None:
    # discover_plugins takes the roots to scan, not one root.
    found = {m.name for m in discover_plugins([PLUGINS_DIR])}
    assert "market-research" in found


def test_plugin_context_is_not_needed_to_register(plugin) -> None:
    """Registration must not require a session or a store — the loader calls it
    once at boot, before any conversation exists."""
    calls: list[str] = []

    class Ctx:
        def register_tool(self, *, name, **_kw):
            calls.append(name)

    plugin.register(Ctx())
    assert len(calls) == len(TOOL_NAMES)
    assert ToolContext is not None and PluginLoader is not None


# ---------------------------------------------------------------------------
# run — the whole pipeline in one call (legacy: Kay and the HTTP form)
# ---------------------------------------------------------------------------


async def test_run_in_mock_mode_returns_a_summary_and_the_brief(plugin) -> None:
    payload = json.loads(await plugin.handle_run({"url": SITE, "mode": "mock"}))

    assert payload["mode"] == "mock"
    summary = payload["summary"]
    # What Kay is meant to lead with, without pasting the whole document.
    assert summary["headline"] and summary["brand"]
    assert summary["competitor_counts"] == {
        "k_brand_in_us": 1,
        "us_jtbd": 1,
        "substitute": 1,
    } or all(v >= 1 for v in summary["competitor_counts"].values())
    assert len(summary["segments"]) == 3
    assert summary["product_class"]
    assert payload["brief"]["compliance"]["disclaimer"]
    assert "legal advice" in payload["next_step"] or "legal" in payload["next_step"]


async def test_run_without_a_url_asks_for_one_instead_of_guessing(plugin) -> None:
    payload = json.loads(await plugin.handle_run({}))
    assert "url" in payload["error"]


async def test_run_with_no_model_configured_offers_the_mock(plugin, monkeypatch) -> None:
    monkeypatch.delenv("MARKET_RESEARCH_MODE", raising=False)
    monkeypatch.setattr(plugin, "_llm", lambda: (_ for _ in ()).throw(RuntimeError("no key")))
    payload = json.loads(await plugin.handle_run({"url": SITE}))
    assert payload["error"] == "llm_not_configured"
    assert "mock" in payload["next_step"]


# ---------------------------------------------------------------------------
# get_section / list — reading only, and only what passed the gate
# ---------------------------------------------------------------------------


async def test_get_section_answers_not_found_rather_than_researching(plugin) -> None:
    payload = json.loads(
        await plugin.handle_get_section(
            {"url": "https://never-researched.example", "section": "summary"}
        )
    )
    assert payload["error"] == "not_found"
    assert "research_draft_open" in payload["next_step"]


async def test_get_section_accepts_a_url_and_finds_what_was_saved(plugin) -> None:
    from research import sanitize_brief

    from .conftest import good_brief

    brief = sanitize_brief(good_brief()).brief
    assert brief is not None
    brief_id = await plugin._brief_store().save(brief)

    by_id = json.loads(await plugin.handle_get_section({"brief_id": brief_id, "section": "summary"}))
    by_url = json.loads(await plugin.handle_get_section({"url": SITE, "section": "summary"}))
    assert by_id["value"] == by_url["value"]
    assert by_id["value"]["blockers"]  # the MoCRA blocker survives the round-trip

    listed = json.loads(await plugin.handle_list({}))
    assert brief_id in listed["brief_ids"]


async def test_get_section_forgives_an_id_passed_in_the_url_slot(plugin) -> None:
    """Models put the id where the url goes; hashing an id finds nothing.

    The tool must try the typed value as an id before failing — otherwise the
    turn burns two calls on a derived id that cannot exist.
    """
    from research import sanitize_brief

    from .conftest import good_brief

    brief_id = await plugin._brief_store().save(sanitize_brief(good_brief()).brief)

    payload = json.loads(await plugin.handle_get_section({"url": brief_id, "section": "summary"}))
    assert payload.get("error") is None
    assert payload["brief_id"] == brief_id


async def test_get_section_not_found_names_the_saved_briefs(plugin) -> None:
    """A miss that lists what exists is a one-step repair, not a scavenger hunt."""
    from research import sanitize_brief

    from .conftest import good_brief

    brief_id = await plugin._brief_store().save(sanitize_brief(good_brief()).brief)

    payload = json.loads(
        await plugin.handle_get_section({"brief_id": "no-such-brief", "section": "summary"})
    )
    assert payload["error"] == "not_found"
    assert brief_id in payload["saved"]


async def test_get_section_returns_one_section_not_the_document(plugin) -> None:
    from research import sanitize_brief

    from .conftest import good_brief

    brief_id = await plugin._brief_store().save(sanitize_brief(good_brief()).brief)

    compliance = json.loads(
        await plugin.handle_get_section({"brief_id": brief_id, "section": "compliance"})
    )
    assert compliance["value"]["blockers"][0]["topic"] == "MoCRA 시설 등록"
    assert "segments" not in compliance["value"]

    # kind filters competitors — scenario B/C reads one column, not the table.
    substitutes = json.loads(
        await plugin.handle_get_section(
            {"brief_id": brief_id, "section": "competitors", "kind": "substitute"}
        )
    )
    assert [c["name"] for c in substitutes["value"]] == ["CeraVe Moisturizing Cream"]


async def test_get_section_without_an_id_or_url_is_a_usage_error(plugin) -> None:
    payload = json.loads(await plugin.handle_get_section({"section": "summary"}))
    assert "brief_id" in payload["error"]


async def test_get_section_refuses_a_section_it_does_not_have(plugin) -> None:
    payload = json.loads(
        await plugin.handle_get_section({"brief_id": "whatever", "section": "vibes"})
    )
    assert "section" in payload["error"]


# ---------------------------------------------------------------------------
# Scoping — one flat store, and a turn may only see the brand it is about
# ---------------------------------------------------------------------------


async def _save_two_brands(plugin) -> tuple[str, str]:
    """Melixir's brief and a second brand's, side by side in one store."""
    from research import sanitize_brief

    from .conftest import good_brief

    ours = await plugin._brief_store().save(sanitize_brief(good_brief()).brief)

    other = good_brief()
    other["url"] = "https://percentscience.com"
    other["brand"]["name"] = "Percent Science"
    other["brand"]["pages"] = ["https://percentscience.com"]
    theirs = await plugin._brief_store().save(sanitize_brief(other).brief)

    assert ours != theirs
    return ours, theirs


def _brief_chat(thread_id: str) -> Any:
    """A research or marketing session: ``thread_id`` is the brief id."""
    return ToolContext(
        session_key="s", session_id="s", campaign_id=None, store=None, skills_dir="", thread_id=thread_id
    )


async def test_list_hides_briefs_belonging_to_another_brand(plugin) -> None:
    ours, theirs = await _save_two_brands(plugin)

    listed = json.loads(await plugin.handle_list({}, ctx=_brief_chat(ours)))
    assert listed["brief_ids"] == [ours]
    assert theirs not in listed["brief_ids"]


async def test_get_section_will_not_serve_another_brand_s_brief(plugin) -> None:
    """The incident: a miss answered with the whole directory, and the campaign
    was written off whichever brand the model picked out of it."""
    ours, theirs = await _save_two_brands(plugin)

    payload = json.loads(
        await plugin.handle_get_section(
            {"brief_id": theirs, "section": "brand"}, ctx=_brief_chat(ours)
        )
    )
    assert payload["error"] == "not_found"
    assert payload["saved"] == [ours]
    assert theirs not in payload["saved"]


async def test_get_section_finds_the_brand_s_brief_under_a_different_path(plugin) -> None:
    """A brief committed from a collection page cannot be found by hashing the
    brand's homepage — same host is what makes it reachable again."""
    from research import brief_id_for, sanitize_brief

    from .conftest import good_brief

    deep = good_brief()
    deep["url"] = f"{SITE}/collections/best-seller"
    saved = await plugin._brief_store().save(sanitize_brief(deep).brief)
    homepage_id = brief_id_for(SITE)
    assert homepage_id != saved

    payload = json.loads(
        await plugin.handle_get_section({"url": SITE, "section": "brand"}, ctx=_brief_chat(saved))
    )
    assert payload.get("error") is None
    assert payload["brief_id"] == saved


async def test_an_unbound_call_is_not_scoped(plugin) -> None:
    """Direct calls from tests and evals have no owner to check against, so
    they keep the whole store rather than silently seeing nothing."""
    ours, theirs = await _save_two_brands(plugin)

    listed = json.loads(await plugin.handle_list({}))
    assert {ours, theirs} <= set(listed["brief_ids"])


class _Conn:
    def __init__(self, row):
        self.row = row

    async def fetchrow(self, _sql, *_args):
        return self.row


class _Acquire:
    def __init__(self, conn):
        self._conn = conn

    async def __aenter__(self):
        return self._conn

    async def __aexit__(self, *_exc):
        return False


class _Pool:
    """One row that answers both the brand and the campaign-snapshot read."""

    def __init__(self, website: str):
        self.conn = _Conn(
            {
                "id": "11111111-1111-1111-1111-111111111111",
                "name": "Melixir seeding",
                "website": website,
                "tagline": None,
                "industry": None,
                "stage": "draft",
                "playbook": "product_seeding",
                "brand_id": "22222222-2222-2222-2222-222222222222",
                "intake": "{}",
            }
        )

    def acquire(self):
        return _Acquire(self.conn)


def _campaign_chat(website: str) -> Any:
    """Kaya's session: bound to a campaign, which reaches the brand's site."""

    class _Store:
        pool = _Pool(website)

    return ToolContext(
        session_key="s",
        session_id="s",
        campaign_id="11111111-1111-1111-1111-111111111111",
        store=_Store(),
        skills_dir="",
        thread_id="11111111-1111-1111-1111-111111111111",
    )


async def test_a_campaign_chat_sees_only_its_own_brand_s_research(plugin) -> None:
    """The incident path. Kaya is bound to a campaign, not to a brief, so the
    brand's website is what decides which research she is allowed to read."""
    ours, theirs = await _save_two_brands(plugin)

    ctx = _campaign_chat(SITE)
    listed = json.loads(await plugin.handle_list({}, ctx=ctx))
    assert listed["brief_ids"] == [ours]

    payload = json.loads(
        await plugin.handle_get_section({"brief_id": theirs, "section": "brand"}, ctx=ctx)
    )
    assert payload["error"] == "not_found"
    assert payload["saved"] == [ours]


async def test_a_brand_uuid_on_the_thread_is_not_read_as_a_brief_id(plugin) -> None:
    """Brand-threaded chats put a UUID where brief-threaded ones put a brief
    id. Reading one as the other would scope a turn to a host that cannot
    exist, hiding every brief."""
    ours, theirs = await _save_two_brands(plugin)

    ctx = _brief_chat("3f2a1b4c-7d8e-4f10-9a2b-0c1d2e3f4a5b")
    listed = json.loads(await plugin.handle_list({}, ctx=ctx))
    assert {ours, theirs} <= set(listed["brief_ids"])


# ---------------------------------------------------------------------------
# search — the model brings the queries, the code runs them in parallel
# ---------------------------------------------------------------------------


async def test_search_needs_a_non_empty_query_array(plugin) -> None:
    for args in ({}, {"queries": []}, {"queries": ["  "]}):
        payload = json.loads(await plugin.handle_search(args))
        assert "queries" in payload["error"]


async def test_search_runs_the_whole_batch_and_cites_only_hits(plugin, monkeypatch) -> None:
    from research.search import SearchBatch, SearchHit

    seen: dict[str, Any] = {}

    async def fake_batch(queries, *, label="search", max_results=5, search=None):
        seen["queries"] = list(queries)
        seen["max_results"] = max_results
        return SearchBatch(
            label=label,
            queries=list(queries),
            hits=[SearchHit(title="t", url="https://example.com/a", snippet="$28", query=queries[0])],
            errors=["dead query — Boom"],
        )

    monkeypatch.setattr(plugin, "search_web_batch", fake_batch)
    payload = json.loads(
        await plugin.handle_search({"queries": ['"Anua" price', "melixir reddit"], "max_results": 3})
    )

    assert seen["queries"] == ['"Anua" price', "melixir reddit"]
    assert seen["max_results"] == 3
    assert payload["hits"][0]["url"] == "https://example.com/a"
    assert payload["errors"] == ["dead query — Boom"]


# ---------------------------------------------------------------------------
# queries — the catalog stays in code
# ---------------------------------------------------------------------------


async def test_queries_refuses_a_kind_it_does_not_have(plugin) -> None:
    payload = json.loads(await plugin.handle_queries({"kind": "vibes", "brand": "Melixir"}))
    assert "kind" in payload["error"]


async def test_queries_needs_a_brand_except_for_seeds(plugin) -> None:
    payload = json.loads(await plugin.handle_queries({"kind": "market"}))
    assert "brand" in payload["error"]

    seeds = json.loads(await plugin.handle_queries({"kind": "competitor_seeds", "category": "serum"}))
    assert "Anua" in seeds["seeds"]


async def test_compliance_queries_are_keyed_to_class_and_claims(plugin) -> None:
    payload = json.loads(
        await plugin.handle_queries(
            {
                "kind": "compliance",
                "brand": "Melixir",
                "product_class": "cosmetic",
                "claims": ["잡티를 옅게 하는 미백 기능성"],
                "ingredients": ["retinol"],
            }
        )
    )
    queries = payload["queries"]
    assert any("MoCRA" in q for q in queries), "cosmetic rules did not make the batch"
    assert any("미백" in q for q in queries), "the site's own claim is not being checked"
    assert any("Prop 65" in q for q in queries)


async def test_competitor_voc_queries_carry_the_seeds(plugin) -> None:
    payload = json.loads(
        await plugin.handle_queries(
            {"kind": "competitors_voc", "brand": "Melixir", "category": "serum", "job": "brightening serum"}
        )
    )
    assert "Anua" in payload["seeds"]
    assert any("Anua" in q for q in payload["queries"])


# ---------------------------------------------------------------------------
# fetch_page — reads one page, writes nothing
# ---------------------------------------------------------------------------


async def test_fetch_page_reports_a_dead_page_without_raising(plugin, monkeypatch) -> None:
    async def boom(url, **_kw):
        raise plugin.FetchFailed("HTTP 403")

    monkeypatch.setattr(plugin, "fetch_page", boom)
    payload = json.loads(await plugin.handle_fetch_page({"url": SITE}))
    assert payload["error"] == "fetch_failed"
    assert "403" in payload["reason"]
    assert "retry" in payload["next_step"]


async def test_fetch_page_needs_a_url(plugin) -> None:
    payload = json.loads(await plugin.handle_fetch_page({}))
    assert "url" in payload["error"]


async def test_fetch_page_suggests_the_links_worth_a_second_fetch(plugin, monkeypatch) -> None:
    from research.brand import Page

    async def fake_fetch(url, **_kw):
        return Page(
            url=url,
            text="Vegan Rescue Cream ₩28,000",
            title="Melixir",
            links=[f"{SITE}/products/rescue-cream", f"{SITE}/cart", f"{SITE}/about"],
        )

    monkeypatch.setattr(plugin, "fetch_page", fake_fetch)
    payload = json.loads(await plugin.handle_fetch_page({"url": SITE}))
    assert f"{SITE}/products/rescue-cream" in payload["suggested_links"]
    assert f"{SITE}/cart" not in payload["suggested_links"]
    assert "₩28,000" in payload["text"]


# ---------------------------------------------------------------------------
# classify — deterministic, and only a hint
# ---------------------------------------------------------------------------


async def test_classify_needs_text(plugin) -> None:
    payload = json.loads(await plugin.handle_classify({}))
    assert "text" in payload["error"]


async def test_classify_is_deterministic_and_owns_nothing(plugin) -> None:
    args = {"text": "저자극 비건 세럼 · brightening serum for sensitive skin"}
    first = json.loads(await plugin.handle_classify(args))
    second = json.loads(await plugin.handle_classify(args))
    assert first["category"] == second["category"] == "serum"
    assert first["product_class"] == "cosmetic"
    # The hint is a keyword guess; the model keeps the final say.
    assert "disagree" in first["next_step"] or "trust the claims" in first["next_step"]


# ---------------------------------------------------------------------------
# The documentation around the tools
# ---------------------------------------------------------------------------


def test_the_skill_tells_who_reads_vs_writes() -> None:
    skill = (
        Path(__file__).resolve().parents[2] / "skills" / "market-research" / "SKILL.md"
    ).read_text(encoding="utf-8")
    assert "market_research_run" in skill
    assert "research_get_section" in skill
    assert "campaign_brief_research" not in skill


async def test_check_presence_without_a_key_does_not_invent_absence(plugin, monkeypatch) -> None:
    monkeypatch.delenv("TIKHUB_API_KEY", raising=False)
    payload = json.loads(
        await plugin.handle_check_presence(
            {
                "urls": [
                    "https://www.instagram.com/melixir_official/",
                    "https://www.amazon.com/s?k=melixir",
                ]
            }
        )
    )
    assert payload["error"] == "tikhub_not_configured"
    assert payload["amazon"] == ["https://www.amazon.com/s?k=melixir"]
    assert "Do not write none" in payload["next_step"]


def test_teo_knows_the_research_skill_exists() -> None:
    kay = (
        Path(__file__).resolve().parents[2] / "profiles" / "creator-campaign" / "SOUL.md"
    ).read_text(encoding="utf-8")
    assert "market-research" in kay or "research_get_section" in kay
    assert "살 사람" in kay or "segments" in kay
