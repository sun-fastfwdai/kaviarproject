"""The inbox and logistics tools, with Kay replaced by a routing table.

Both toolsets are thin internal HTTP calls, so what's worth pinning is the thin
part: what each refuses before spending a request, which internal path it hits,
and what it hands back to the model. ``_json_call`` on each module is the only
seam — swap it and the whole toolset runs without a web server or a DB.
"""

from __future__ import annotations

import json
import os
import sys
from typing import Any

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
sys.path.insert(0, os.path.dirname(__file__))

from fakes import FakeStore, profiles, toolset  # noqa: E402

from ascent.tools import ToolContext, registry  # noqa: E402
from hermes_plugins.creator_ops import tools as creator_ops_tools  # noqa: E402
from hermes_plugins.inbox import tools as inbox_tools  # noqa: E402
from hermes_plugins.logistics import tools as logistics_tools  # noqa: E402


class FakeKay:
    """Kay's internal API as a routing table, plus the requests it received."""

    def __init__(self, module, routes: dict[tuple[str, str], tuple[int, Any]] | None = None) -> None:
        self._module = module
        self.routes = routes or {}
        self.seen: list[tuple[str, str, dict[str, Any] | None]] = []

    def install(self) -> None:
        async def _json_call(method, path, payload=None, **_kwargs):  # type: ignore[no-untyped-def]
            self.seen.append((method, path, payload))
            matches = [
                (p, answer)
                for (m, p), answer in self.routes.items()
                if m == method and (path == p or path.startswith(p))
            ]
            if not matches:
                return 404, {"error": f"no fake route for {method} {path}"}
            matches.sort(key=lambda item: len(item[0]), reverse=True)
            return matches[0][1]

        self._module._json_call = _json_call  # type: ignore[assignment]

    def paths(self) -> list[str]:
        return [f"{m} {p}" for m, p, _ in self.seen]


def _ctx(campaign_id: str | None = None) -> ToolContext:
    return ToolContext(
        session_key="ascent:cm:http:inbox:u1:camp",
        session_id="sess-1",
        campaign_id=campaign_id,
        store=FakeStore(),
        skills_dir="/nonexistent-skills",
    )


async def _call(name: str, args: dict[str, Any], ctx: ToolContext | None = None) -> dict[str, Any]:
    return json.loads(await registry.dispatch(name, args, ctx or _ctx()))


# -- What the toolsets are --------------------------------------------------


def test_the_two_profiles_declare_only_registered_tools() -> None:
    reg = profiles()
    assert reg.get("inbox") is not None
    assert reg.get("logistics") is not None
    for name in toolset("inbox"):
        assert registry.has(name), name
    for name in toolset("logistics"):
        assert registry.has(name), name


def test_inbox_has_no_send_or_order_tools() -> None:
    tools = toolset("inbox")
    assert "create_draft" in tools and "update_draft" in tools
    # No send, no cycle, no orders/shipping: this chat drafts, a person sends.
    for banned in ("approve", "send_draft", "list_orders", "set_shipping", "list_shipments"):
        assert banned not in tools, banned


def test_logistics_has_orders_and_shipments_but_no_build_or_send() -> None:
    tools = toolset("logistics")
    for name in ("list_orders", "get_order", "list_shipments", "create_shipment"):
        assert name in tools, name
    for banned in ("create_store", "publish_store", "create_draft", "set_product_price"):
        assert banned not in tools, banned


# -- What a tool refuses before spending a request --------------------------


async def test_inbox_reads_refuse_without_a_campaign() -> None:
    kay = FakeKay(inbox_tools)
    kay.install()
    # No campaign bound and none given.
    assert "campaign" in (await _call("list_inbox", {}))["error"]
    assert "campaign" in (await _call("list_drafts", {}))["error"]
    assert kay.seen == []


async def test_get_conversation_needs_a_ci_id() -> None:
    kay = FakeKay(inbox_tools)
    kay.install()
    res = await _call("get_conversation", {}, _ctx(campaign_id="camp-1"))
    assert "ciId" in res["error"]
    assert kay.seen == []


async def test_create_draft_needs_a_creator_and_either_instruction_or_words() -> None:
    kay = FakeKay(inbox_tools)
    kay.install()
    ctx = _ctx(campaign_id="camp-1")
    assert "creator" in (await _call("create_draft", {}, ctx))["error"]
    assert "instruction" in (await _call("create_draft", {"ciId": "ci-1"}, ctx))["error"]
    assert "subject" in (await _call("create_draft", {"ciId": "ci-1", "subject": "Hi"}, ctx))["error"]
    assert kay.seen == []


async def test_update_draft_needs_a_draft_id_and_keeps_the_words() -> None:
    kay = FakeKay(inbox_tools)
    kay.install()
    ctx = _ctx(campaign_id="camp-1")
    assert "draftId" in (await _call("update_draft", {}, ctx))["error"]
    empty = await _call("update_draft", {"draftId": "d-1"}, ctx)
    assert empty["ok"] is True
    assert empty["unchanged"] is True
    assert empty["draft"]["id"] == "d-1"
    assert kay.seen == []


# -- What a tool sends and hands back ---------------------------------------


async def test_list_inbox_uses_the_bound_campaign() -> None:
    kay = FakeKay(
        inbox_tools,
        {("GET", "/api/internal/inbox"): (200, {"campaignId": "camp-1", "pendingDrafts": [], "messages": []})},
    )
    kay.install()
    res = await _call("list_inbox", {}, _ctx(campaign_id="camp-1"))
    assert res["campaignId"] == "camp-1"
    assert kay.paths() == ["GET /api/internal/inbox?campaignId=camp-1"]


async def test_create_draft_with_instruction_asks_the_writer_and_not_for_a_body() -> None:
    kay = FakeKay(
        inbox_tools,
        {
            ("POST", "/api/internal/inbox/drafts/compose"): (
                201,
                {"ok": True, "action": "created", "draft": {"id": "d-wrote"}},
            )
        },
    )
    kay.install()
    res = await _call(
        "create_draft",
        {"creator": "@mina", "instruction": "Answer her question about shipping.", "thread": "reply"},
        _ctx(campaign_id="camp-1"),
    )
    assert res["ok"] is True and res["draft"]["id"] == "d-wrote"
    method, path, payload = kay.seen[0]
    assert (method, path) == ("POST", "/api/internal/inbox/drafts/compose")
    assert payload == {
        "campaignId": "camp-1",
        "creator": "@mina",
        "instruction": "Answer her question about shipping.",
        "thread": "reply",
    }
    assert "body" not in payload
    assert "subject" not in payload


async def test_create_draft_with_exact_words_does_not_call_the_writer() -> None:
    kay = FakeKay(
        inbox_tools,
        {
            ("POST", "/api/internal/inbox/drafts"): (201, {"ok": True, "draft": {"id": "d-exact"}}),
            ("POST", "/api/internal/inbox/drafts/compose"): (500, {"error": "writer should not run"}),
        },
    )
    kay.install()
    res = await _call(
        "create_draft",
        {
            "creator": "@mina",
            "subject": "Hi",
            "body": "Send this exact note.",
            "instruction": "ignore this",
        },
        _ctx(campaign_id="camp-1"),
    )
    assert res["draft"]["id"] == "d-exact"
    assert kay.paths() == ["POST /api/internal/inbox/drafts"]
    assert kay.seen[0][2]["body"] == "Send this exact note."
    assert "instruction" not in kay.seen[0][2]


async def test_update_draft_with_instruction_rewrites_and_a_bare_id_does_not() -> None:
    kay = FakeKay(
        inbox_tools,
        {
            ("POST", "/api/internal/inbox/drafts/compose"): (
                200,
                {"ok": True, "draft": {"id": "d-1", "body": "rewritten"}},
            )
        },
    )
    kay.install()
    ctx = _ctx(campaign_id="camp-1")
    bare = await _call("update_draft", {"draftId": "d-1"}, ctx)
    assert bare["unchanged"] is True
    assert kay.seen == []
    rewritten = await _call(
        "update_draft",
        {"draftId": "d-1", "instruction": "Tell her the sample shipped."},
        ctx,
    )
    assert rewritten["draft"]["body"] == "rewritten"
    assert kay.seen[0][1] == "/api/internal/inbox/drafts/compose"
    assert kay.seen[0][2]["draftId"] == "d-1"


async def test_create_drafts_with_instruction_calls_the_writer_per_person() -> None:
    kay = FakeKay(
        inbox_tools,
        {
            ("POST", "/api/internal/inbox/drafts/compose"): (
                201,
                {"ok": True, "action": "created", "draft": {"id": "d-wrote"}},
            ),
            ("POST", "/api/internal/inbox/drafts"): (
                201,
                {"ok": True, "action": "created", "draft": {"id": "d-exact"}},
            ),
        },
    )
    kay.install()
    res = await _call(
        "create_drafts",
        {
            "drafts": [
                {"creator": "mina", "instruction": "Answer the fee question.", "thread": "reply"},
                {"creator": "ari", "subject": "Hi Ari", "body": "Exact.", "thread": "new"},
            ]
        },
        _ctx(campaign_id="camp-1"),
    )
    assert [row["creator"] for row in res["staged"]] == ["mina", "ari"]
    assert kay.paths() == [
        "POST /api/internal/inbox/drafts/compose",
        "POST /api/internal/inbox/drafts",
    ]
    assert kay.seen[0][2]["instruction"] == "Answer the fee question."
    assert "body" not in kay.seen[0][2]
    assert kay.seen[1][2]["body"] == "Exact."


async def test_create_draft_posts_to_the_internal_route() -> None:
    kay = FakeKay(
        inbox_tools,
        {("POST", "/api/internal/inbox/drafts"): (201, {"ok": True, "draft": {"id": "d-9"}})},
    )
    kay.install()
    res = await _call(
        "create_draft",
        {"ciId": "ci-1", "subject": "Quick question", "body": "Are you in?"},
        _ctx(campaign_id="camp-1"),
    )
    assert res["ok"] is True and res["draft"]["id"] == "d-9"
    method, path, payload = kay.seen[0]
    assert (method, path) == ("POST", "/api/internal/inbox/drafts")
    assert payload == {
        "campaignId": "camp-1",
        "creator": "ci-1",
        "subject": "Quick question",
        "body": "Are you in?",
    }


async def test_create_draft_surfaces_a_pending_conflict() -> None:
    # The service refuses a second draft; the tool passes the error through.
    kay = FakeKay(
        inbox_tools,
        {("POST", "/api/internal/inbox/drafts"): (409, {"error": "draft already pending"})},
    )
    kay.install()
    res = await _call(
        "create_draft",
        {"ciId": "ci-1", "subject": "s", "body": "b"},
        _ctx(campaign_id="camp-1"),
    )
    assert "error" in res


async def test_create_draft_sends_the_thread_choice() -> None:
    kay = FakeKay(
        inbox_tools,
        {("POST", "/api/internal/inbox/drafts"): (201, {"ok": True, "draft": {"id": "d-1"}, "action": "created"})},
    )
    kay.install()
    await _call(
        "create_draft",
        {"creator": "@mina", "subject": "Shipped", "body": "It went out today.", "thread": "new"},
        _ctx(campaign_id="camp-1"),
    )
    assert kay.seen[0][2]["thread"] == "new"
    assert kay.seen[0][2]["creator"] == "@mina"
    bad = await _call(
        "create_draft",
        {"creator": "@mina", "subject": "s", "body": "b", "thread": "sideways"},
        _ctx(campaign_id="camp-1"),
    )
    assert "thread" in bad["error"]
    assert len(kay.seen) == 1


async def test_create_drafts_posts_the_list_and_skips_nobody_locally() -> None:
    kay = FakeKay(
        inbox_tools,
        {
            ("POST", "/api/internal/inbox/drafts/batch"): (
                200,
                {
                    "ok": True,
                    "staged": [{"creator": "mina", "draftId": "d-1"}, {"creator": "ari", "draftId": "d-2"}],
                    "missing": [{"creator": "nope", "reason": "Not on this campaign."}],
                },
            )
        },
    )
    kay.install()
    res = await _call(
        "create_drafts",
        {
            "drafts": [
                {"creator": "mina", "subject": "Hi Mina", "body": "One", "thread": "reply"},
                {"creator": "ari", "subject": "Hi Ari", "body": "Two", "thread": "new"},
                {"creator": "nope", "subject": "Hi", "body": "Three", "thread": "new"},
            ]
        },
        _ctx(campaign_id="camp-1"),
    )
    assert [row["creator"] for row in res["staged"]] == ["mina", "ari"]
    assert res["missing"][0]["creator"] == "nope"
    sent = kay.seen[0][2]["drafts"]
    assert [row["creator"] for row in sent] == ["mina", "ari", "nope"]
    assert sent[1]["thread"] == "new"
    empty = await _call("create_drafts", {"drafts": []}, _ctx(campaign_id="camp-1"))
    assert "drafts" in empty["error"]


async def test_create_drafts_sends_a_campaign_list_in_one_call() -> None:
    kay = FakeKay(
        inbox_tools,
        {
            ("POST", "/api/internal/inbox/drafts/batch"): (
                200,
                {"ok": True, "staged": [{"draftId": "d"}], "missing": []},
            )
        },
    )
    kay.install()
    drafts = [
        {"creator": f"c{i}", "subject": "Hi", "body": "There", "thread": "new"}
        for i in range(31)
    ]
    res = await _call("create_drafts", {"drafts": drafts}, _ctx(campaign_id="camp-1"))
    assert len(kay.seen) == 1
    assert len(kay.seen[0][2]["drafts"]) == 31
    assert len(res["staged"]) == 1
    assert res["missing"] == []


async def test_create_drafts_pages_a_list_past_the_http_cap() -> None:
    kay = FakeKay(
        inbox_tools,
        {
            ("POST", "/api/internal/inbox/drafts/batch"): (
                200,
                {"ok": True, "staged": [{"draftId": "d"}], "missing": []},
            )
        },
    )
    kay.install()
    drafts = [
        {"creator": f"c{i}", "subject": "Hi", "body": "There", "thread": "new"}
        for i in range(201)
    ]
    res = await _call("create_drafts", {"drafts": drafts}, _ctx(campaign_id="camp-1"))
    assert len(kay.seen) == 2
    assert len(kay.seen[0][2]["drafts"]) == 200
    assert [row["creator"] for row in kay.seen[1][2]["drafts"]] == ["c200"]
    assert len(res["staged"]) == 2
    assert res["missing"] == []


async def test_creators_get_posts_the_handle_list() -> None:
    kay = FakeKay(
        creator_ops_tools,
        {
            ("POST", "/api/internal/campaigns/camp-1/creators/lookup"): (
                200,
                {"ok": True, "creators": [{"query": "mina", "found": True, "hasThread": True}]},
            )
        },
    )
    kay.install()
    res = await _call("creators_get", {"creators": ["@mina", "Ari"]}, _ctx(campaign_id="camp-1"))
    assert res["creators"][0]["found"] is True
    assert kay.seen[0][2] == {"creators": ["@mina", "Ari"]}
    missing = await _call("creators_get", {}, _ctx(campaign_id="camp-1"))
    assert "creators" in missing["error"]


async def test_creators_get_sends_a_campaign_list_in_one_call() -> None:
    kay = FakeKay(
        creator_ops_tools,
        {
            ("POST", "/api/internal/campaigns/camp-1/creators/lookup"): (
                200,
                {"ok": True, "creators": [{"query": "mina", "found": True}]},
            )
        },
    )
    kay.install()
    names = [f"c{i}" for i in range(31)]
    res = await _call("creators_get", {"creators": names}, _ctx(campaign_id="camp-1"))
    assert len(kay.seen) == 1
    assert kay.seen[0][2]["creators"] == names
    assert len(res["creators"]) == 1


async def test_creators_get_pages_a_list_past_the_http_cap() -> None:
    kay = FakeKay(
        creator_ops_tools,
        {
            ("POST", "/api/internal/campaigns/camp-1/creators/lookup"): (
                200,
                {"ok": True, "creators": [{"query": "mina", "found": True}]},
            )
        },
    )
    kay.install()
    names = [f"c{i}" for i in range(201)]
    res = await _call("creators_get", {"creators": names}, _ctx(campaign_id="camp-1"))
    assert len(kay.seen) == 2
    assert kay.seen[0][2]["creators"] == names[:200]
    assert kay.seen[1][2]["creators"] == ["c200"]
    assert len(res["creators"]) == 2


# -- logistics: shipments ----------------------------------------------------


async def test_list_shipments_needs_a_campaign() -> None:
    kay = FakeKay(logistics_tools)
    kay.install()
    assert "campaignId" in (await _call("list_shipments", {}))["error"]
    assert kay.seen == []


async def test_shipment_reads_and_writes_need_their_ids() -> None:
    kay = FakeKay(logistics_tools)
    kay.install()
    assert "shipmentId" in (await _call("get_shipment", {}))["error"]
    assert "campaignId" in (await _call("create_shipment", {}))["error"]
    assert "campaignInfluencerId" in (await _call("create_shipment", {"campaignId": "camp-1"}))["error"]
    assert "shipmentId" in (await _call("update_shipment", {}))["error"]
    assert kay.seen == []


async def test_update_shipment_validates_delivery_status() -> None:
    kay = FakeKay(logistics_tools)
    kay.install()
    res = await _call("update_shipment", {"shipmentId": "s-1", "deliveryStatus": "lost"})
    assert "deliveryStatus" in res["error"]
    # A bare id with no fields is refused before a request.
    empty = await _call("update_shipment", {"shipmentId": "s-1"})
    assert "change" in empty["error"]
    assert kay.seen == []


async def test_create_shipment_posts_carrier_and_tracking() -> None:
    kay = FakeKay(
        logistics_tools,
        {("POST", "/api/internal/shipments"): (201, {"ok": True, "shipment": {"id": "s-9"}})},
    )
    kay.install()
    res = await _call(
        "create_shipment",
        {
            "campaignId": "camp-1",
            "campaignInfluencerId": "ci-1",
            "carrier": "USPS",
            "trackingNumber": "9400111",
        },
    )
    assert res["ok"] is True and res["shipment"]["id"] == "s-9"
    _, path, payload = kay.seen[0]
    assert path == "/api/internal/shipments"
    assert payload["carrier"] == "USPS" and payload["trackingNumber"] == "9400111"


async def test_track_shipment_posts_the_number_and_carrier() -> None:
    kay = FakeKay(
        logistics_tools,
        {
            ("POST", "/api/internal/shipments/track"): (
                200,
                {
                    "ok": True,
                    "tracking": {"status": "in_transit", "estimatedDelivery": "2026-10-21"},
                    "updated": [{"shipmentId": "s-1", "board": "shipped"}],
                },
            )
        },
    )
    kay.install()
    missing = await _call("track_shipment", {"trackingNumber": "9400"})
    assert "carrier" in missing["error"]
    res = await _call("track_shipment", {"trackingNumber": "9400111", "carrier": "USPS"})
    assert res["tracking"]["estimatedDelivery"] == "2026-10-21"
    assert res["updated"] == [{"shipmentId": "s-1", "board": "shipped"}]
    method, path, payload = kay.seen[0]
    assert (method, path) == ("POST", "/api/internal/shipments/track")
    assert payload == {"trackingNumber": "9400111", "carrier": "USPS"}


async def test_track_shipments_posts_the_campaign() -> None:
    kay = FakeKay(
        logistics_tools,
        {
            ("POST", "/api/internal/shipments/track-campaign"): (
                200,
                {
                    "ok": True,
                    "checked": 2,
                    "delivered": [{"handle": "mina", "trackingNumber": "9400"}],
                    "unchanged": [],
                    "errors": [],
                },
            )
        },
    )
    kay.install()
    missing = await _call("track_shipments", {})
    assert "campaignId" in missing["error"]
    res = await _call("track_shipments", {}, _ctx(campaign_id="camp-1"))
    assert res["delivered"][0]["handle"] == "mina"
    assert kay.seen[0][2] == {"campaignId": "camp-1"}


async def test_check_posted_saves_only_the_brand_tagged_video(monkeypatch) -> None:
    monkeypatch.setenv("TIKHUB_API_KEY", "test-key")

    async def posts(handle: str, since: int = 0) -> list[dict]:
        assert handle == "mina"
        assert since < 0
        return [
            {"aweme_id": "1", "create_time": 1_000, "desc": "routine #skincare"},
            {"aweme_id": "2", "create_time": 2_000, "desc": "unbox #TheRaume"},
        ]

    creator_ops_tools._user_posts = posts  # type: ignore[method-assign]
    kay = FakeKay(
        creator_ops_tools,
        {
            ("GET", "/api/internal/campaigns/camp-1/ops/content/watch"): (
                200,
                {
                    "ok": True,
                    "brandTag": "TheRaume",
                    "creators": [
                        {
                            "handle": "mina",
                            "deliveredAt": "1970-01-01T00:00:00+00:00",
                            "postId": "post-1",
                            "usedUrls": [],
                        }
                    ],
                },
            ),
            ("PATCH", "/api/internal/campaigns/camp-1/ops/content/post-1/posted"): (
                200,
                {"ok": True, "post": {"id": "post-1"}},
            ),
        },
    )
    kay.install()
    res = await _call("check_posted", {}, _ctx(campaign_id="camp-1"))
    assert "error" not in res, res
    assert res["posted"] == [
        {"handle": "mina", "posted": True, "postUrl": "https://www.tiktok.com/@mina/video/2"}
    ]
    assert kay.seen[1][2] == {"postUrl": "https://www.tiktok.com/@mina/video/2"}


async def test_update_shipment_patches_delivery_status() -> None:
    kay = FakeKay(
        logistics_tools,
        {("PATCH", "/api/internal/shipments/s-1"): (200, {"ok": True, "shipment": {"id": "s-1"}})},
    )
    kay.install()
    res = await _call("update_shipment", {"shipmentId": "s-1", "deliveryStatus": "delivered"})
    assert res["ok"] is True
    method, path, payload = kay.seen[0]
    assert (method, path) == ("PATCH", "/api/internal/shipments/s-1")
    assert payload == {"deliveryStatus": "delivered"}
