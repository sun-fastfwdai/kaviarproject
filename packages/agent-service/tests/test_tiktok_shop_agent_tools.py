"""TikTok Shop agent tools: the bound campaign, and what they refuse to invent."""

from __future__ import annotations

import json
import os
import sys
from typing import Any

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
sys.path.insert(0, os.path.dirname(__file__))

from fakes import FakeStore, profiles, toolset  # noqa: E402

from ascent.tools import ToolContext, registry  # noqa: E402
from hermes_plugins.tiktok_shop_agent import tools as tts_tools  # noqa: E402


class FakeKay:
    def __init__(self, routes: dict[tuple[str, str], tuple[int, Any]] | None = None) -> None:
        self.routes = routes or {}
        self.seen: list[tuple[str, str, dict[str, Any] | None]] = []

    def install(self) -> None:
        async def _json_call(method, path, payload=None, **_kwargs):  # type: ignore[no-untyped-def]
            self.seen.append((method, path, payload))
            for (m, p), answer in self.routes.items():
                if m == method and path == p:
                    return answer
            return 404, {"error": f"no fake route for {method} {path}"}

        tts_tools._json_call = _json_call  # type: ignore[assignment]


def _ctx(campaign_id: str | None = "camp-1") -> ToolContext:
    return ToolContext(
        session_key="ascent:cm:http:user:u1:camp",
        session_id="sess-1",
        campaign_id=campaign_id,
        store=FakeStore(),
        skills_dir="/nonexistent-skills",
    )


async def _call(name: str, args: dict[str, Any], ctx: ToolContext | None = None) -> dict[str, Any]:
    return json.loads(await registry.dispatch(name, args, ctx or _ctx()))


def test_kaya_has_the_shop_agent_tools() -> None:
    kaya = profiles().get("creator-campaign")
    assert kaya is not None
    assert "tiktok_shop_agent" in kaya.toolsets
    enabled = set(kaya.enabled_tools(plugin_tools=[]))
    assert "tts_search_creators" in enabled
    assert "tts_send_text" in enabled
    assert "list_channel_products" not in enabled
    for name in toolset("creator-campaign"):
        if name.startswith("tts_"):
            assert registry.has(name), name


async def test_a_chat_with_no_campaign_does_not_call_kay() -> None:
    kay = FakeKay()
    kay.install()
    out = await _call("tts_search_creators", {"keyword": "serum"}, _ctx(None))
    assert "No campaign" in out["error"]
    assert kay.seen == []


async def test_the_wrong_campaign_type_is_a_refusal() -> None:
    kay = FakeKay({
        ("POST", "/api/internal/campaigns/camp-1/tiktok-shop"): (200, {"ok": False, "reason": "wrong_campaign_type"}),
    })
    kay.install()
    out = await _call("tts_send_text", {"conversationId": "44", "text": "hello"})
    assert out["available"] is False
    assert out["reason"] == "wrong_campaign_type"
    assert "not a TikTok Shop agent" in out["next_step"]


async def test_not_connected_stops_before_a_creator_is_invented() -> None:
    kay = FakeKay({
        ("POST", "/api/internal/campaigns/camp-1/tiktok-shop"): (200, {"ok": False, "reason": "not_connected"}),
    })
    kay.install()
    out = await _call("tts_latest_unread", {})
    assert out == {
        "available": False,
        "reason": "not_connected",
        "next_step": tts_tools._REFUSAL["not_connected"],
    }


def test_a_shop_board_names_dms_to_review() -> None:
    from hermes_plugins.creator_ops import tools as creator_ops_tools

    summary = creator_ops_tools._board_summary({
        "byTurn": {"user": 1, "them": 0, "done": 0},
        "actionCounts": {"review_reply": 2},
        "reviewLabel": "DMs to review",
        "sendsToday": {},
    })
    assert "DMs to review 2" in summary
    assert "Emails to review" not in summary


async def test_send_text_posts_the_conversation_and_the_text() -> None:
    kay = FakeKay({
        ("POST", "/api/internal/campaigns/camp-1/tiktok-shop"): (200, {"ok": True, "messageId": "99"}),
    })
    kay.install()
    out = await _call("tts_send_text", {"conversationId": "44", "text": "hello"})
    assert out["messageId"] == "99"
    assert kay.seen == [(
        "POST",
        "/api/internal/campaigns/camp-1/tiktok-shop",
        {"action": "send-text", "conversationId": "44", "text": "hello"},
    )]
