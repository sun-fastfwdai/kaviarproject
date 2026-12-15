"""The marketing profile as shipped: its allowlist, and the prompt env.

The profile is an allowlist, so what it excludes is as load-bearing as what it
includes: the one-call research pipeline stays out (the proposal/approval
split IS the product), and the env block has to tell the agent its first move
before any tool call happens.
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from fakes import profile  # noqa: E402

from ascent.agent.profile_env import build_env  # noqa: E402
from ascent.session_store import SessionRecord  # noqa: E402

from .conftest import SESSION, Ctx, call, open_kit, seed_asset, seed_point  # noqa: E402


def _session(brief_id: str | None) -> SessionRecord:
    return SessionRecord(
        session_key=SESSION,
        session_id="sess-1",
        campaign_id=None,
        chat_type="marketing",
        chat_id="u1",
        thread_id=brief_id,
        user_id="u1",
    )


# ---------------------------------------------------------------------------
# The allowlist
# ---------------------------------------------------------------------------


def test_the_profile_reads_research_but_cannot_run_it() -> None:
    p = profile("marketing")
    # Its own job is the marketing set, whole. Research is borrowed, so it is
    # four named reads — not the analyst's set, and not the one-call pipeline.
    assert p.toolsets == ("marketing",)
    for reader in ("research_get_section", "research_list", "research_search", "research_fetch_page"):
        assert reader in p.tools
    assert "market_research" not in p.toolsets
    assert "market_research_run" not in p.tools
    assert p.plugins is False  # and nothing else's tools leak in


def test_the_profile_serves_the_marketing_chat_type() -> None:
    p = profile("marketing")
    assert p.chat_type == "marketing"
    assert p.thread_role == "brief"
    assert p.env == "marketing_kit"
    assert p.max_iterations == 40


# ---------------------------------------------------------------------------
# The env block — the first move is in the prompt
# ---------------------------------------------------------------------------


async def test_env_with_no_brief_says_research_comes_first(env) -> None:
    text = await build_env(profile("marketing"), _session(None), store=None)
    assert "research_list" in text


async def test_env_with_a_brief_but_no_kit_says_build_one() -> None:
    text = await build_env(profile("marketing"), _session("some-brief"), store=None)
    assert "some-brief" in text
    assert "marketing_kit_open" in text


async def test_env_with_a_kit_still_names_the_brief() -> None:
    text = await build_env(profile("marketing"), _session("some-brief"), store=None)
    assert "some-brief" in text
    assert "marketing_kit_get" in text


async def test_every_write_streams_a_kit_event(plugin, saved_brief) -> None:
    """The screen fills in as the kit is written — the events are the seam."""
    ctx = Ctx()
    await open_kit(plugin, ctx, saved_brief)
    await seed_point(plugin, ctx)
    kinds = [e.get("type") for e in ctx.events]
    assert kinds.count("marketing.kit") >= 2
    changed = [e.get("changed") for e in ctx.events if e.get("type") == "marketing.kit"]
    assert "open" in changed and "selling_points" in changed
