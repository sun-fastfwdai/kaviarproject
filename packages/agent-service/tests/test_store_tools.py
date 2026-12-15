"""The store tools, with Kay replaced by a dictionary.

Every tool here is a thin HTTP call, so what's worth testing is the thin part:
what it refuses before spending a request, what it hands back to the model, and
what the chat sees while a build runs. ``_json_call`` is the only seam — swap it
and the whole toolset is exercised without a web server, a scrape or an LLM.

The last test runs the real conversation loop over a scripted model, which is
how a build is actually driven: five stage calls, a look at the result, one fix.
"""

from __future__ import annotations

import json
import os
import sys
from typing import Any, Callable

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
sys.path.insert(0, os.path.dirname(__file__))

from fakes import FakeStore, toolset  # noqa: E402

from ascent.tools import ToolContext, registry  # noqa: E402
from hermes_plugins.store import tools as store_tools  # noqa: E402
from ascent.agent.conversation import run_conversation  # noqa: E402
from ascent.agent.llm import AssistantMessage, ScriptedLLM, ToolCall  # noqa: E402

Route = Callable[[str, str, dict[str, Any] | None], tuple[int, Any]]


class FakeKay:
    """Kay's store API as a routing table, plus the requests it received."""

    def __init__(self, routes: dict[tuple[str, str], tuple[int, Any]] | None = None) -> None:
        self.routes = routes or {}
        self.seen: list[tuple[str, str, dict[str, Any] | None]] = []

    def install(self) -> None:
        async def _json_call(method, path, payload=None, *, timeout=0):  # type: ignore[no-untyped-def]
            self.seen.append((method, path, payload))
            for (m, p), answer in self.routes.items():
                if m == method and (path == p or path.startswith(p)):
                    return answer
            return 404, {"error": f"no fake route for {method} {path}"}

        store_tools._json_call = _json_call  # type: ignore[assignment]

    def paths(self) -> list[str]:
        return [f"{m} {p}" for m, p, _ in self.seen]

    def payload(self, needle: str) -> dict[str, Any] | None:
        for _, path, payload in self.seen:
            if needle in path:
                return payload
        return None


def _step(stage: str, line: str, status: str = "ok") -> dict[str, Any]:
    return {"stage": stage, "status": status, "line": line, "agent": "cal", "widget": "store"}


def _ctx(events: list[dict[str, Any]] | None = None) -> ToolContext:
    return ToolContext(
        session_key="ascent:cm:http:store:u1:acme",
        session_id="sess-1",
        campaign_id=None,
        store=FakeStore(),
        skills_dir="/nonexistent-skills",
        on_event=(lambda event: events.append(event)) if events is not None else None,
    )


async def _call(name: str, args: dict[str, Any], ctx: ToolContext | None = None) -> dict[str, Any]:
    return json.loads(await registry.dispatch(name, args, ctx or _ctx()))


# -- What the toolset is ----------------------------------------------------


def test_the_store_profile_can_reach_every_stage_and_edit() -> None:
    tools = toolset("store")
    for name in (
        # Lifecycle and ownership.
        "validate_brand_url",
        "open_store_draft",
        "publish_store",
        "set_store_status",
        "list_stores",
        "create_store",
        # Catalogue.
        "scrape_catalog",
        "choose_products",
        "price_products",
        "edit_product_copy",
        "set_product_price",
        "set_product_visibility",
        "set_product_images",
        "add_product",
        "remove_product",
        "reorder_products",
        "set_scenes",
        "set_links",
        "set_product_group",
        # Presentation.
        "set_store_copy",
        "set_socials",
        "refresh_brand_assets",
        "get_brand_research",
        "set_hero",
        "set_template",
        "set_theme",
        "set_landing_preset",
        "replace_landing_sections",
        "patch_landing_section",
        # Commerce settings.
        "set_inventory",
        "set_shipping",
        # Read.
        "get_store",
        "get_store_stats",
        "list_orders",
    ):
        assert name in tools, name
        assert registry.has(name), name
    # Replaced by the split tools, whose names carry the confirm boundary.
    assert "edit_landing" not in tools
    assert "edit_product" not in tools


# -- What a tool refuses before spending a request --------------------------


async def test_every_stage_after_the_first_needs_the_slug() -> None:
    kay = FakeKay()
    kay.install()
    for name in ("scrape_catalog", "choose_products", "price_products", "publish_store"):
        res = await _call(name, {})
        assert "slug" in res["error"], name
    assert kay.seen == []


async def test_opening_a_draft_needs_a_url_and_a_numeric_limit() -> None:
    kay = FakeKay()
    kay.install()
    assert "url" in (await _call("open_store_draft", {}))["error"]
    assert "number" in (await _call("open_store_draft", {"url": "x", "limit": "two"}))["error"]
    assert kay.seen == []


async def test_choosing_products_needs_handles_to_choose() -> None:
    kay = FakeKay()
    kay.install()
    assert "keep" in (await _call("choose_products", {"slug": "acme"}))["error"]
    assert "keep" in (await _call("choose_products", {"slug": "acme", "keep": []}))["error"]
    assert "handles" in (await _call("choose_products", {"slug": "acme", "keep": ["  "]}))["error"]
    assert kay.seen == []


async def test_a_price_override_must_be_a_number() -> None:
    kay = FakeKay()
    kay.install()
    res = await _call("price_products", {"slug": "acme", "overrides": {"tint": "cheap"}})
    assert "tint" in res["error"]
    assert kay.seen == []


async def test_each_landing_tool_validates_its_one_kind_of_change() -> None:
    kay = FakeKay()
    kay.install()
    assert "preset" in (await _call("set_landing_preset", {"slug": "acme"}))["error"]
    assert "sections" in (await _call("replace_landing_sections", {"slug": "acme"}))["error"]
    assert "index" in (await _call("patch_landing_section", {"slug": "acme"}))["error"]
    assert "patch" in (await _call("patch_landing_section", {"slug": "acme", "index": 0}))["error"]
    assert kay.seen == []


async def test_each_product_tool_refuses_an_incomplete_change() -> None:
    kay = FakeKay()
    kay.install()
    assert "handle" in (await _call("edit_product_copy", {"slug": "acme"}))["error"]
    nothing = await _call("edit_product_copy", {"slug": "acme", "handle": "tint"})
    assert "Nothing to change" in nothing["error"]
    assert "usd" in (await _call("set_product_price", {"slug": "acme", "handle": "tint"}))["error"]
    hidden = await _call("set_product_visibility", {"slug": "acme", "handle": "tint"})
    assert "hidden" in hidden["error"]
    assert "images" in (await _call("set_product_images", {"slug": "acme", "handle": "tint"}))["error"]
    assert "title" in (await _call("add_product", {"slug": "acme"}))["error"]
    assert "handle" in (await _call("remove_product", {"slug": "acme"}))["error"]
    assert "order" in (await _call("reorder_products", {"slug": "acme"}))["error"]
    assert "scenes" in (await _call("set_scenes", {"slug": "acme"}))["error"]
    assert "links" in (await _call("set_links", {"slug": "acme"}))["error"]
    assert "group" in (await _call("set_product_group", {"slug": "acme", "handle": "tint"}))["error"]
    assert kay.seen == []


# -- What the chat sees while a build runs ----------------------------------


async def test_get_store_hands_back_the_site_a_rebuild_runs_on() -> None:
    kay = FakeKay(
        {
            ("GET", "/api/stores/theraume-8cb9b4"): (
                200,
                {
                    "store": {
                        "slug": "theraume-8cb9b4",
                        "name": "Theraume",
                        "sourceUrl": "https://theraume.com/",
                        "brandId": "brand-raume",
                        "status": "live",
                        "products": [],
                    },
                    "storefrontUrl": "https://theraume-8cb9b4.dev.kayandco.io",
                },
            )
        }
    )
    kay.install()
    res = await _call("get_store", {"slug": "theraume-8cb9b4"})
    assert res["sourceUrl"] == "https://theraume.com/"
    assert res["brandId"] == "brand-raume"


async def test_a_draft_binds_the_chat_to_its_new_slug() -> None:
    """Without this the second turn has no idea which store it just made."""
    kay = FakeKay(
        {
            ("POST", "/api/stores/draft"): (
                200,
                {
                    "ok": True,
                    "slug": "acme-1a2b3c",
                    "name": "Acme",
                    "status": "draft",
                    "steps": [_step("normalize", "주소 정리"), _step("reachable", "acme.com 열림")],
                },
            )
        }
    )
    kay.install()
    events: list[dict[str, Any]] = []
    res = await _call("open_store_draft", {"url": "https://acme.com"}, _ctx(events))

    assert res["slug"] == "acme-1a2b3c"
    assert res["next"] == "scrape_catalog"
    assert {"type": "store.bound", "slug": "acme-1a2b3c", "depth": 0} in events
    assert "brandId" not in (kay.payload("/api/stores/draft") or {})
    # The build's own lines, shown as the build writes them.
    assert [e["line"] for e in events if e["type"] == "store.step"] == ["주소 정리", "acme.com 열림"]


async def test_a_draft_is_owned_by_the_signed_in_brand_when_the_model_omits_it() -> None:
    """A shop with no brand id is invisible on /store, which only lists owned shops."""
    from ascent.agent.session_env import reset_turn_brand, set_turn_brand

    kay = FakeKay(
        {
            ("POST", "/api/stores/draft"): (
                200,
                {"ok": True, "slug": "acme", "name": "Acme", "status": "draft", "steps": []},
            )
        }
    )
    kay.install()
    token = set_turn_brand("brand-raume")
    try:
        await _call("open_store_draft", {"url": "https://acme.com"})
    finally:
        reset_turn_brand(token)
    assert (kay.payload("/api/stores/draft") or {}).get("brandId") == "brand-raume"


async def test_a_failed_stage_reports_the_stage_the_reason_and_its_lines() -> None:
    kay = FakeKay(
        {
            ("POST", "/api/stores/draft"): (
                200,
                {
                    "ok": False,
                    "stage": "reachable",
                    "reason": "unreachable",
                    "error": "사이트가 응답하지 않습니다.",
                    "steps": [_step("reachable", "acme.com 응답 없음", status="fail")],
                },
            )
        }
    )
    kay.install()
    events: list[dict[str, Any]] = []
    res = await _call("open_store_draft", {"url": "https://acme.com"}, _ctx(events))

    assert res["stage"] == "reachable"
    assert res["reason"] == "unreachable"
    assert "응답" in res["error"]
    assert res["steps"] == [{"stage": "reachable", "status": "fail", "line": "acme.com 응답 없음"}]
    # A failed stage is still a stage: the chat saw it happen.
    assert [e["type"] for e in events] == ["store.step"]
    # And nothing was bound — there is no store.
    assert not any(e["type"] == "store.bound" for e in events)


async def test_running_lines_are_shown_but_not_repeated_to_the_model() -> None:
    kay = FakeKay(
        {
            ("POST", "/api/stores/acme/publish"): (
                200,
                {
                    "ok": True,
                    "slug": "acme",
                    "status": "live",
                    "storefrontUrl": "http://acme.localhost:8000",
                    "steps": [
                        _step("products", "상품 올리는 중 1/2", status="run"),
                        _step("products", "상품 2개 올림"),
                    ],
                },
            )
        }
    )
    kay.install()
    events: list[dict[str, Any]] = []
    res = await _call("publish_store", {"slug": "acme"}, _ctx(events))

    assert "Publish button" in res["error"]
    assert events == []
    assert kay.seen == []


async def test_a_price_a_person_named_is_sent_as_an_override() -> None:
    kay = FakeKay(
        {("POST", "/api/stores/acme/prices"): (200, {"ok": True, "slug": "acme", "products": []})}
    )
    kay.install()
    await _call("price_products", {"slug": "acme", "overrides": {"tint": 18}})
    assert kay.payload("/prices") == {"overrides": {"tint": 18.0}}


async def test_a_product_edit_records_who_made_it() -> None:
    kay = FakeKay(
        {
            ("PATCH", "/api/stores/acme/products/tint"): (
                200,
                {"ok": True, "slug": "acme", "changed": "가격 $16 → $18", "product": {"usd": "18"}},
            )
        }
    )
    kay.install()
    res = await _call("set_product_price", {"slug": "acme", "handle": "tint", "usd": 18})

    assert res["changed"] == "가격 $16 → $18"
    # A researched price and one somebody chose have to stay distinguishable.
    assert kay.payload("/products/tint") == {"by": "Kay", "usd": 18.0}


async def test_a_missing_product_answers_with_the_handles_that_exist() -> None:
    kay = FakeKay(
        {
            ("PATCH", "/api/stores/acme/products/nope"): (
                404,
                {"error": "nope는 이 스토어에 없습니다", "handles": ["tint", "cushion"]},
            )
        }
    )
    kay.install()
    res = await _call("set_product_visibility", {"slug": "acme", "handle": "nope", "hidden": True})
    assert "tint" in res["error"]


# -- The build, driven by a model -------------------------------------------


async def test_a_scripted_model_builds_a_store_stage_by_stage_and_fixes_one_thing() -> None:
    """The plan's path: draft → scrape → price → publish → look → one edit."""
    kay = FakeKay(
        {
            ("POST", "/api/stores/draft"): (
                200,
                {
                    "ok": True,
                    "slug": "acme-1a2b3c",
                    "name": "Acme",
                    "status": "draft",
                    "steps": [_step("normalize", "주소 정리")],
                },
            ),
            ("POST", "/api/stores/acme-1a2b3c/scrape"): (
                200,
                {
                    "ok": True,
                    "slug": "acme-1a2b3c",
                    "name": "Acme",
                    "products": [
                        {"handle": "tint", "title": "Tint", "images": 4, "hasDescription": True},
                        {"handle": "returns", "title": "Returns coverage", "service": True},
                    ],
                    "steps": [_step("extract", "상품 2개 찾음")],
                },
            ),
            ("POST", "/api/stores/acme-1a2b3c/curate"): (
                200,
                {"ok": True, "slug": "acme-1a2b3c", "kept": [{"handle": "tint"}], "unknown": []},
            ),
            ("POST", "/api/stores/acme-1a2b3c/prices"): (
                200,
                {
                    "ok": True,
                    "slug": "acme-1a2b3c",
                    "researched": 1,
                    "products": [{"handle": "tint", "usd": "18", "basis": "US comparables"}],
                },
            ),
            ("POST", "/api/stores/acme-1a2b3c/publish"): (
                200,
                {
                    "ok": True,
                    "slug": "acme-1a2b3c",
                    "status": "live",
                    "storefrontUrl": "http://acme-1a2b3c.localhost:8000",
                    "summary": "Acme로 세웠습니다.",
                    "steps": [_step("products", "상품 1개 올림"), _step("verify", "스토어 확인")],
                },
            ),
            ("GET", "/api/stores/acme-1a2b3c"): (
                200,
                {
                    "store": {
                        "slug": "acme-1a2b3c",
                        "name": "Acme",
                        "status": "live",
                        "products": [{"handle": "tint", "title": "Tint", "price": "18"}],
                        "landing": {
                            "template": "single",
                            # The hero says nothing but the brand name.
                            "sections": [{"type": "hero"}, {"type": "products", "title": "Shop"}],
                        },
                    },
                    "storefrontUrl": "http://acme-1a2b3c.localhost:8000",
                },
            ),
            ("PATCH", "/api/stores/acme-1a2b3c/landing"): (
                200,
                {
                    "ok": True,
                    "slug": "acme-1a2b3c",
                    "changed": "0번 hero 섹션 수정",
                    "landing": {"template": "single"},
                    "sections": ["hero", "products"],
                },
            ),
        }
    )
    kay.install()

    plan = [
        ("open_store_draft", lambda _: {"url": "https://acme.com"}),
        ("scrape_catalog", lambda r: {"slug": r["slug"]}),
        ("choose_products", lambda _: {"slug": "acme-1a2b3c", "keep": ["tint"]}),
        ("price_products", lambda _: {"slug": "acme-1a2b3c"}),
        ("publish_store", lambda _: {"slug": "acme-1a2b3c"}),
        ("get_store", lambda _: {"slug": "acme-1a2b3c"}),
        (
            "patch_landing_section",
            lambda _: {
                "slug": "acme-1a2b3c",
                "index": 0,
                "patch": {"headline": "Colour that stays"},
            },
        ),
    ]

    def script(messages: list[dict]) -> AssistantMessage:
        results = [m for m in messages if m.get("role") == "tool"]
        if len(results) >= len(plan):
            return AssistantMessage(content="Acme is live with one product; I fixed the hero line.")
        name, args_from = plan[len(results)]
        last = json.loads(results[-1]["content"]) if results else {}
        return AssistantMessage(
            tool_calls=[ToolCall(id=f"t{len(results)}", name=name, arguments=args_from(last))]
        )

    events: list[dict[str, Any]] = []
    result = await run_conversation(
        llm=ScriptedLLM(script),
        tools=registry.get_definitions(toolset("store")),
        registry=registry,
        system_prompt="sys",
        user_message="https://acme.com",
        conversation_history=[],
        ctx=_ctx(events),
        max_iterations=24,
    )

    assert result["exit_reason"] == "final_text"
    assert "live" in result["reply"]
    assert kay.paths() == [
        "POST /api/stores/draft",
        "POST /api/stores/acme-1a2b3c/scrape",
        "POST /api/stores/acme-1a2b3c/curate",
        "POST /api/stores/acme-1a2b3c/prices",
        "GET /api/stores/acme-1a2b3c",
        "PATCH /api/stores/acme-1a2b3c/landing",
    ]
    # The chat could follow the build: bound once, and every stage line shown.
    assert [e["slug"] for e in events if e["type"] == "store.bound"] == ["acme-1a2b3c"]
    assert [e["line"] for e in events if e["type"] == "store.step"] == [
        "주소 정리",
        "상품 2개 찾음",
    ]
    # Prices and hiding are the person's call; nothing here asked for either.
    assert not any("products/" in path for _, path, _ in kay.seen)
