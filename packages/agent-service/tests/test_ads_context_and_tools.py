"""The ads chat: what it knows before it asks, and what it refuses to guess.

Two things are worth pinning here. The first is the same distinction the
context layer exists for — a read that failed is not an ad account that is
missing — because "Meta is not connected" sends someone off to redo an OAuth
flow they already finished. The second is narrower and specific to ads: an
account that is *connected* is not one that can *spend*. Until an ad account
is selected there is nothing to read and nothing to buy with, and a chat that
collapses those two says "ready" to a brand that is not.

The tools are thin internal HTTP calls, so ``_json_call`` is the only seam
worth swapping: with it replaced the whole toolset runs without a web server
or a database.
"""

from __future__ import annotations

import json
import os
import sys
from typing import Any

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
sys.path.insert(0, os.path.dirname(__file__))

from fakes import FakeStore, profile, profiles, toolset  # noqa: E402

from ascent.agent.profile_env import build_env  # noqa: E402
from ascent.profiles import ENV_KINDS  # noqa: E402
from ascent.session_store import SessionRecord  # noqa: E402
from ascent.tools import ToolContext, registry  # noqa: E402
from hermes_plugins.ads import tools as ads_tools  # noqa: E402

import hermes_plugins.ads as ads_plugin  # noqa: E402

BRAND = "brand-1"


class FakeKay:
    """Kay's internal API as a routing table, plus the requests it received."""

    def __init__(self, routes: dict[tuple[str, str], tuple[int, Any]] | None = None) -> None:
        self.routes = routes or {}
        self.seen: list[tuple[str, str, dict[str, Any] | None]] = []

    def install(self) -> None:
        async def _json_call(method, path, payload=None):  # type: ignore[no-untyped-def]
            self.seen.append((method, path, payload))
            for (m, p), answer in self.routes.items():
                if m == method and (path == p or path.startswith(p)):
                    return answer
            return 404, {"error": f"no fake route for {method} {path}"}

        ads_tools._json_call = _json_call  # type: ignore[assignment]


def _ctx(brand_id: str | None = BRAND) -> ToolContext:
    return ToolContext(
        session_key=f"ascent:cm:http:ads:u1:{brand_id or ''}",
        session_id="sess-1",
        campaign_id=None,
        store=FakeStore(),
        skills_dir="/nonexistent-skills",
        thread_id=brand_id,
    )


async def _call(name: str, args: dict[str, Any], ctx: ToolContext | None = None) -> dict[str, Any]:
    return json.loads(await registry.dispatch(name, args, ctx or _ctx()))


def _bundle(**over):
    ctx = ads_plugin.context_mod
    base = dict(brand_id=BRAND, brand_name="Kanco")
    base.update(over)
    return ctx.AdsContextBundle(**base)


# ---------------------------------------------------------------------------
# What the env block may and may not say
# ---------------------------------------------------------------------------


def test_a_selected_account_is_the_only_state_that_can_act():
    block = _bundle(
        meta_connected=True, meta_ready=True, ad_account_name="Kanco US", currency="USD"
    ).env_block()
    assert "광고 계정 선택됨" in block
    assert "Kanco US" in block
    assert "미연결" not in block


def test_connected_without_an_account_is_not_reported_as_ready():
    """The state a brand sits in for weeks: granted, but cannot spend."""
    block = _bundle(meta_connected=True, meta_ready=False).env_block()
    assert "계정 미선택" in block
    assert "선택됨" not in block


def test_a_failed_read_is_not_reported_as_disconnected():
    """The bug this layer exists to prevent: unknown read told as a fact."""
    block = _bundle(meta_unknown=True).env_block()
    assert "미연결" not in block
    assert "확인 실패" in block


def test_a_revoked_connection_says_reconnect_not_set_up():
    block = _bundle(meta_connected=False, meta_status="revoked").env_block()
    assert "다시 연결" in block


def test_a_signup_placeholder_is_not_a_described_brand():
    bare = _bundle(brand_name="test")
    assert bare.brand_is_known is False
    assert "이름만 등록됨" in bare.env_block()

    described = _bundle(brand_name="Kanco", brand_industry="skincare")
    assert described.brand_is_known is True
    assert "이름만 등록됨" not in described.env_block()


def test_known_pages_are_named_in_the_block():
    """The chat was saying there was no Page because the prompt never listed any."""
    block = _bundle(
        meta_connected=True,
        meta_ready=True,
        page_names=("Test-ryanchoi", "Orbitly"),
    ).env_block()
    assert "Test-ryanchoi" in block
    assert "Orbitly" in block
    assert "아직 고른 페이지 없음" in block


def test_the_block_tells_the_model_not_to_re_ask():
    block = _bundle().env_block()
    assert "다시 묻지 않는다" in block
    assert "ads_context_get" in block


# ---------------------------------------------------------------------------
# ads_context_get
# ---------------------------------------------------------------------------


def test_the_tool_keeps_read_outcome_apart_from_absence():
    unknown = _bundle(meta_unknown=True).as_dict()
    assert unknown["meta_ads"]["status"] == "error"
    assert unknown["meta_ads"]["connected"] is None  # not False
    assert unknown["meta_ads"]["ready"] is None

    absent = _bundle(meta_connected=False).as_dict()
    assert absent["meta_ads"]["status"] == "ok"
    assert absent["meta_ads"]["connected"] is False


def test_the_tool_returns_no_credentials():
    payload = json.dumps(_bundle(meta_connected=True, meta_ready=True).as_dict())
    for secret in ("token", "access_token", "secret", "password"):
        assert secret not in payload.lower()


async def test_the_tool_says_so_when_no_brand_is_bound():
    out = json.loads(await ads_plugin.handle_context_get({}, ctx=_ctx(brand_id=None)))
    assert out["available"] is False
    assert "brand" in out["next_step"].lower()


# ---------------------------------------------------------------------------
# What the toolset is
# ---------------------------------------------------------------------------


def test_the_profile_declares_only_registered_tools() -> None:
    assert profiles().get("ads") is not None
    for name in toolset("ads"):
        assert registry.has(name), name


def test_the_set_can_build_an_ad_but_never_start_one() -> None:
    """Drafting is the agent's; spending is the person's, as with the inbox."""
    tools = toolset("ads")
    for name in (
        "ads_context_get",
        "get_ads_connection",
        "list_ad_campaigns",
        "select_ad_account",
        "list_ad_pages",
        "select_ad_page",
        "draft_ad",
        "get_ad_insights",
    ):
        assert name in tools, name
    # No tool may set a campaign live or move money. `draft_ad` creates
    # everything paused; turning it on is a click on the Ads screen.
    for banned in (
        "set_campaign_status",
        "activate_ad_campaign",
        "start_ad_campaign",
        "pause_ad_campaign",
        "set_ad_budget",
        "create_store",
        "create_draft",
    ):
        assert banned not in tools, banned


# ---------------------------------------------------------------------------
# What a tool refuses before spending a request
# ---------------------------------------------------------------------------


async def test_every_read_refuses_without_a_bound_brand() -> None:
    kay = FakeKay()
    kay.install()
    ctx = _ctx(brand_id=None)
    for name in ("get_ads_connection", "list_ad_campaigns", "get_ad_insights"):
        assert "brand" in (await _call(name, {}, ctx))["error"].lower(), name
    assert "brand" in (await _call("select_ad_account", {"adAccountId": "act_1"}, ctx))["error"].lower()
    assert "brand" in (await _call("list_ad_pages", {}, ctx))["error"].lower()
    assert "brand" in (await _call("select_ad_page", {"pageId": "1"}, ctx))["error"].lower()
    assert kay.seen == []


async def test_drafting_needs_a_creative_and_a_budget_before_it_spends_a_call() -> None:
    """A made-up photo or a missing budget must not reach Meta."""
    kay = FakeKay()
    kay.install()
    full = {
        "slug": "acme",
        "name": "Spring",
        "headline": "New",
        "dailyBudgetMinor": 2000,
        "creativeUrl": "/api/stores/acme/creations/a.png",
    }
    for missing in ("slug", "name", "headline", "creativeUrl", "dailyBudgetMinor"):
        args = {k: v for k, v in full.items() if k != missing}
        out = await _call("draft_ad", args)
        assert "error" in out, missing
    assert kay.seen == []


async def test_a_draft_that_cannot_be_built_says_which_piece_is_missing() -> None:
    """A missing page is listed from here; a missing pixel is not."""
    for reason, expected in (
        ("no_page_selected", "page"),
        ("no_pixel_selected", "pixel"),
        ("not_connected", "not connected"),
    ):
        kay = FakeKay({("POST", "/api/internal/ads/draft"): (200, {"ok": False, "reason": reason})})
        kay.install()
        out = await _call(
            "draft_ad",
            {
                "slug": "acme",
                "name": "Spring",
                "headline": "New",
                "dailyBudgetMinor": 2000,
                "creativeUrl": "/api/stores/acme/creations/a.png",
            },
        )
        assert out["created"] is False
        assert out["reason"] == reason
        assert expected in out["next_step"].lower(), reason


async def test_a_built_ad_is_reported_as_paused_and_not_as_running() -> None:
    kay = FakeKay(
        {
            ("POST", "/api/internal/ads/draft"): (
                201,
                {
                    "ok": True,
                    "draft": {"campaignId": "c1", "adSetId": "s1", "adId": "a1", "status": "PAUSED"},
                },
            )
        }
    )
    kay.install()
    out = await _call(
        "draft_ad",
        {
            "slug": "acme",
            "name": "Spring",
            "headline": "New",
            "dailyBudgetMinor": 2000,
            "creativeUrl": "/api/stores/acme/creations/a.png",
        },
    )
    assert out["created"] is True
    assert out["draft"]["status"] == "PAUSED"
    step = out["next_step"].lower()
    assert "paused" in step
    # The bot must not promise to start it — it has no tool that can.
    assert "no tool to start" in step or "have no tool" in step


async def test_the_budget_is_sent_as_given_in_minor_units() -> None:
    """Passing dollars where cents are meant spends 100x. Pin the pass-through."""
    kay = FakeKay({("POST", "/api/internal/ads/draft"): (201, {"ok": True, "draft": {}})})
    kay.install()
    await _call(
        "draft_ad",
        {
            "slug": "acme",
            "name": "Spring",
            "headline": "New",
            "dailyBudgetMinor": 2500,
            "creativeUrl": "/api/stores/acme/creations/a.png",
        },
    )
    _method, _path, payload = kay.seen[0]
    assert payload["dailyBudgetMinor"] == 2500


async def test_zero_purchases_are_not_reported_as_failed_ads() -> None:
    """An unconfigured pixel looks exactly like a shop nobody buys from."""
    kay = FakeKay(
        {
            ("GET", "/api/internal/ads/insights"): (
                200,
                {"ok": True, "rows": [{"spend": 42.0, "purchases": 0}]},
            )
        }
    )
    kay.install()
    out = await _call("get_ad_insights", {})
    assert out["available"] is True
    assert "pixel" in out["next_step"].lower()


async def test_the_brand_is_the_session_thread_not_an_argument() -> None:
    """A model-supplied brand would be a way into another tenant's account."""
    kay = FakeKay({("GET", "/api/internal/ads/connection"): (200, {"connection": {}})})
    kay.install()
    await _call("get_ads_connection", {"brandId": "someone-else"})
    _method, path, _payload = kay.seen[0]
    assert f"brandId={BRAND}" in path
    assert "someone-else" not in path


async def test_selecting_an_account_needs_the_id() -> None:
    kay = FakeKay()
    kay.install()
    assert "adAccountId" in (await _call("select_ad_account", {}))["error"]
    assert "pageId" in (await _call("select_ad_page", {}))["error"]
    assert kay.seen == []


async def test_an_empty_page_list_does_not_offer_to_create_one() -> None:
    """Meta does not let an app create a Page, so the tool must not imply it can."""
    kay = FakeKay({("GET", "/api/internal/ads/pages"): (200, {"ok": True, "pages": []})})
    kay.install()
    out = await _call("list_ad_pages", {})
    assert out["ok"] is True
    assert out["pages"] == []
    assert "pages/create" in out["next_step"]
    assert "reconnect" not in out["next_step"].lower()


_DRAFT = {
    "slug": "shop",
    "name": "Spring",
    "headline": "Glow",
    "dailyBudgetMinor": 1000,
    "creativeUrl": "/api/stores/shop/creations/a.png",
}


async def test_a_laptop_only_shop_asks_where_clicks_go() -> None:
    kay = FakeKay(
        {
            ("POST", "/api/internal/ads/draft"): (
                200,
                {
                    "ok": False,
                    "reason": "no_public_link",
                    "tried": "http://localhost:3000/s/shop",
                    "brandSite": "https://percentscience.com/",
                },
            )
        }
    )
    kay.install()
    out = await _call("draft_ad", _DRAFT)
    assert out["created"] is False
    assert "https://percentscience.com/" in out["next_step"]
    assert "linkUrl" in out["next_step"]


async def test_a_meta_rejection_never_suggests_switching_to_traffic() -> None:
    kay = FakeKay(
        {("POST", "/api/internal/ads/draft"): (502, {"error": "ad set: Invalid parameter"})}
    )
    kay.install()
    out = await _call("draft_ad", _DRAFT)
    assert out["created"] is False
    assert "Do not switch the objective to traffic" in out["next_step"]


async def test_a_development_mode_app_is_named_as_the_blocker() -> None:
    kay = FakeKay(
        {
            ("POST", "/api/internal/ads/draft"): (
                502,
                {
                    "error": "creative: Ads creative post was created by an app "
                    "that is in development mode."
                },
            )
        }
    )
    kay.install()
    out = await _call("draft_ad", _DRAFT)
    assert "Live" in out["next_step"]


# ---------------------------------------------------------------------------
# What a tool hands back
# ---------------------------------------------------------------------------


async def test_a_refused_read_is_never_an_empty_account() -> None:
    """`available: false` with a reason — not zero campaigns."""
    for reason, expected in (
        ("not_connected", "not connected"),
        ("no_account_selected", "no ad account is selected"),
        ("token_unusable", "reconnect"),
    ):
        kay = FakeKay({("GET", "/api/internal/ads/campaigns"): (200, {"ok": False, "reason": reason})})
        kay.install()
        out = await _call("list_ad_campaigns", {})
        assert out["available"] is False
        assert out["reason"] == reason
        assert expected in out["next_step"].lower(), reason


async def test_a_readable_account_hands_back_what_is_running() -> None:
    kay = FakeKay(
        {
            ("GET", "/api/internal/ads/campaigns"): (
                200,
                {
                    "ok": True,
                    "mode": "live",
                    "adAccountId": "act_1",
                    "adAccountName": "Kanco US",
                    "currency": "USD",
                    "campaigns": [{"id": "c1", "name": "Spring", "status": "ACTIVE"}],
                },
            )
        }
    )
    kay.install()
    out = await _call("list_ad_campaigns", {})
    assert out["available"] is True
    assert out["mode"] == "live"
    assert out["campaigns"][0]["name"] == "Spring"


async def test_the_connection_read_says_what_is_still_missing() -> None:
    cases = {
        "not connected": {"connected": False, "ready": False},
        "no ad account is selected": {"connected": True, "ready": False},
        "ready": {"connected": True, "ready": True},
    }
    for expected, connection in cases.items():
        kay = FakeKay({("GET", "/api/internal/ads/connection"): (200, {"connection": connection})})
        kay.install()
        out = await _call("get_ads_connection", {})
        assert expected in out["next_step"].lower(), expected


async def test_a_kay_failure_is_an_error_not_a_quiet_empty() -> None:
    kay = FakeKay({("GET", "/api/internal/ads/campaigns"): (502, {"error": "upstream down"})})
    kay.install()
    out = await _call("list_ad_campaigns", {})
    assert "error" in out
    assert "502" in out["error"]


# ---------------------------------------------------------------------------
# Wiring into the prompt
# ---------------------------------------------------------------------------


def test_the_profile_asks_for_the_ads_env():
    assert profile("ads").env == "ads_brand"
    assert "ads_brand" in ENV_KINDS


async def test_the_env_names_the_brand_when_nothing_can_be_read():
    """No pool, so no snapshot. The chat still knows whose ads these are."""
    session = SessionRecord(
        session_key=f"ascent:cm:http:ads:u1:{BRAND}",
        session_id="sess-1",
        campaign_id=None,
        chat_type="ads",
        chat_id="u1",
        thread_id=BRAND,
        user_id="u1",
    )
    env = await build_env(profile("ads"), session, FakeStore())
    assert BRAND in env


async def test_an_unbound_ads_chat_says_so_rather_than_guessing():
    session = SessionRecord(
        session_key="ascent:cm:http:ads:u1:",
        session_id="sess-1",
        campaign_id=None,
        chat_type="ads",
        chat_id="u1",
        thread_id=None,
        user_id="u1",
    )
    env = await build_env(profile("ads"), session, FakeStore())
    assert "No brand is bound" in env


def test_the_ads_env_hook_cannot_answer_for_the_campaign_chat():
    """`_plugin_env_block` takes the first plugin exposing `env_block`.

    An ads block named that would be handed a campaign id by a chat it knows
    nothing about — and would starve the campaign chat of its own block.
    """
    assert not hasattr(ads_plugin, "env_block")
    assert hasattr(ads_plugin, "ads_env_block")
