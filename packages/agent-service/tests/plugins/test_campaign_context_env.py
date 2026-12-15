"""The campaign context a chat starts with: the env block and its tool.

The point of this layer is negative — the bot should stop asking for things
the database can answer. So most of what is pinned here is what the prompt
must *not* let it conclude: that a failed read means no mailbox, that a brand
row carrying only a signup name describes a brand.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from fakes import FakeStore, profile  # noqa: E402

from ascent.agent.profile_env import build_env  # noqa: E402
from ascent.plugins.loader import loaded_plugins  # noqa: E402
from ascent.session_store import SessionRecord  # noqa: E402

PKG_ROOT = Path(__file__).resolve().parents[2]


def _plugin():
    return next(p for p in loaded_plugins() if p.key == "creator-campaign").module


def _bundle(**over):
    ctx = _plugin().context_mod
    base = dict(campaign_id="camp-1", brand_name="Melixir")
    base.update(over)
    return ctx.CampaignContextBundle(**base)


# ---------------------------------------------------------------------------
# What the env block may and may not say
# ---------------------------------------------------------------------------


def test_a_connected_mailbox_settles_the_question():
    block = _bundle(
        email_connected=True, email="outreach@melixir.com", connected_mailbox_count=2
    ).env_block()
    assert "연결됨" in block
    assert "배정된 메일함 2개" in block
    assert "outreach@melixir.com" not in block
    assert "미연결" not in block


def test_a_tiktok_shop_agent_campaign_is_named_in_the_environment():
    block = _bundle(brief_intake={"fields": {"campaignType": "tiktok_shop_agent"}}).env_block()
    assert "TikTok Shop agent" in block
    assert "TikTok Shop agent" not in _bundle().env_block()


def test_a_failed_read_is_not_reported_as_no_mailbox():
    """The bug this layer exists to prevent: unknown read told as a fact."""
    block = _bundle(email_unknown=True).env_block()
    assert "미연결" not in block
    assert "확인 실패" in block


def test_a_signup_placeholder_is_not_a_described_brand():
    """A row with only a name is what signup leaves; it is not a client."""
    bare = _bundle(brand_name="test")
    assert bare.brand_is_known is False
    assert "이름만 등록됨" in bare.env_block()

    described = _bundle(brand_name="Melixir", brand_industry="skincare")
    assert described.brand_is_known is True
    assert "이름만 등록됨" not in described.env_block()


def test_the_block_tells_the_model_not_to_re_ask():
    block = _bundle().env_block()
    assert "다시 묻지 않는다" in block
    assert "campaign_context_get" in block


def test_prompts_do_not_ask_whether_a_mailbox_is_connected():
    """Environment already has the answer; leftover ask-lists were the bug."""
    soul = (PKG_ROOT / "profiles" / "creator-campaign" / "SOUL.md").read_text(encoding="utf-8")
    skill = (PKG_ROOT / "skills" / "creator-campaign" / "SKILL.md").read_text(encoding="utf-8")
    ask_list = _plugin()._ASK_LIST
    assert "연결됨 / 아직 안 됨" not in soul
    assert "아웃리치 이메일 연결 여부" not in ask_list
    ask_section = skill.split("### What you never ask")[0]
    assert "아웃리치 이메일 연결 여부" not in ask_section


def test_outreach_drafts_ask_for_anchor_links_not_bare_urls():
    """A creator was emailed a 70-character signup token as flat text.

    Two prompts write creator email. The shared composer is one; this SOUL is
    the other, and it used to say "full https:// URL", so the board's drafts
    carried the raw address however the composer was fixed. The HTML part only
    makes a link out of ``[text](url)``.
    """
    soul = (PKG_ROOT / "profiles" / "creator-campaign" / "SOUL.md").read_text(encoding="utf-8")
    assert "[link text](https://…)" in soul
    assert "full https:// URL" not in soul


def test_a_product_confirmed_earlier_is_carried_forward():
    block = _bundle(product="비건 립버터", product_url="https://melixir.com/lip").env_block()
    assert "비건 립버터" in block
    assert "https://melixir.com/lip" in block


# ---------------------------------------------------------------------------
# The tool
# ---------------------------------------------------------------------------


def test_the_tool_keeps_read_outcome_apart_from_absence():
    unknown = _bundle(email_unknown=True).as_dict()
    assert unknown["outreach_email"]["status"] == "error"
    assert unknown["outreach_email"]["connected"] is None  # not False

    absent = _bundle(email_connected=False).as_dict()
    assert absent["outreach_email"]["status"] == "ok"
    assert absent["outreach_email"]["connected"] is False


def test_the_tool_returns_no_credentials():
    payload = json.dumps(_bundle(email="a@b.com").as_dict())
    for secret in ("token", "refresh", "secret", "access_token", "password"):
        assert secret not in payload.lower()


async def test_the_tool_says_so_when_no_campaign_is_bound():
    ctx = type("Ctx", (), {"campaign_id": None, "store": None})()
    out = json.loads(await _plugin().handle_context_get({}, ctx=ctx))
    assert out["available"] is False
    assert "bind_campaign" in out["next_step"]


# ---------------------------------------------------------------------------
# Wiring into the prompt
# ---------------------------------------------------------------------------


def test_the_profile_asks_for_the_context_env():
    assert profile("creator-campaign").env == "campaign_context"


async def test_the_env_falls_back_when_nothing_can_be_read():
    """No pool, so no context. The chat still gets its campaign line."""
    session = SessionRecord(
        session_key="ascent:cm:http:user:u1:camp-1",
        session_id="sess-1",
        campaign_id="camp-1",
        chat_type="user",
        chat_id="u1",
        thread_id="camp-1",
        user_id="u1",
    )
    env = await build_env(profile("creator-campaign"), session, FakeStore())
    assert "camp-1" in env  # the campaign-macro fallback, not an empty block


@pytest.mark.parametrize("name", ["kay", "store", "logistics", "inbox", "marketing", "research", "ads"])
def test_no_other_profile_moved_to_the_context_env(name: str) -> None:
    assert profile(name).env != "campaign_context"
