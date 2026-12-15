"""Shared plumbing for the marketing kit tests.

Every test gets a fresh world: its own kit/asset/brief directories via env
vars, a freshly executed plugin module (so the module-level store caches
cannot leak a previous test's tmp dir), and one committed brief on disk —
the same fixture brief the research tests use, so the banned wording and the
segment names the kit tools validate against are the real gate's.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from market_research.conftest import SITE, good_brief  # noqa: E402

from research import sanitize_brief  # noqa: E402
from research.store import FileBriefStore, brief_id_for  # noqa: E402

SESSION = "ascent:marketing:http:marketing:u1"

#: The fixture brief's facts the tests lean on.
BANNED_PHRASE = "잡티를 옅게 하는 미백 기능성"
SEGMENT = "가을마다 볼이 붉어지는 사람"
EVIDENCE = "https://www.sephora.com/brand/glow-recipe"


class Ctx:
    """A tool context that collects the events a turn would have streamed."""

    def __init__(self, session_key: str = SESSION) -> None:
        self.session_key = session_key
        self.events: list[dict] = []

    def on_event(self, event: dict) -> None:
        self.events.append(event)


@pytest.fixture
def env(tmp_path, monkeypatch):
    """Fresh directories for kits, assets and briefs; mock modes everywhere."""
    monkeypatch.setenv("MARKETING_KITS_DIR", str(tmp_path / "kits"))
    monkeypatch.setenv("MARKETING_ASSETS_DIR", str(tmp_path / "assets"))
    monkeypatch.setenv("MARKET_RESEARCH_DIR", str(tmp_path / "briefs"))
    monkeypatch.setenv("MARKETING_MODE", "mock")
    monkeypatch.setenv("MARKETING_VIDEO_MODE", "mock")
    return tmp_path


@pytest.fixture
def plugin(env):
    """The marketing plugin, freshly executed so its store caches start empty."""
    from fakes import load_plugin_module

    return load_plugin_module(
        "marketing_plugin_under_test",
        Path(__file__).resolve().parents[2] / "plugins" / "marketing",
    )


@pytest.fixture
async def saved_brief(env):
    """The fixture brief, committed to the brief store the plugin reads."""
    brief = sanitize_brief(good_brief()).brief
    assert brief is not None
    brief_id = await FileBriefStore(env / "briefs").save(brief)
    assert brief_id == brief_id_for(SITE)
    return brief_id


def handler(plugin: Any, name: str):
    """A tool handler by its registered name."""
    for tool_name, _schema, tool_handler, _emoji in plugin._TOOLS:
        if tool_name == name:
            return tool_handler
    raise AssertionError(f"no tool named {name!r} in the marketing plugin")


async def call(plugin: Any, name: str, args: dict, ctx: Ctx) -> dict:
    """Invoke one tool the way the loader would, and parse its JSON reply."""
    raw = await handler(plugin, name)(args, ctx=ctx)
    return json.loads(raw)


async def open_kit(plugin: Any, ctx: Ctx, brief_id: str) -> dict:
    return await call(plugin, "marketing_kit_open", {"brief_id": brief_id}, ctx)


async def seed_point(plugin: Any, ctx: Ctx, name: str = "calm") -> dict:
    """One valid selling point, anchored to the fixture brief's first segment."""
    return await call(
        plugin,
        "marketing_add_selling_point",
        {
            "name": name,
            "point_en": "70% centella for the cheek that goes red every fall.",
            "segment": SEGMENT,
            "proof": "성분표 맨 앞이 병풀",
            "url": EVIDENCE,
        },
        ctx,
    )


async def seed_asset(plugin: Any, ctx: Ctx, name: str = "bag-walk", point: str = "calm") -> dict:
    return await call(
        plugin,
        "marketing_add_asset_brief",
        {
            "name": name,
            "point": point,
            "channel": "tiktok",
            "visual": "토트백에 참을 다는 클로즈업, 자연광",
            "hook_en": "Calm for the cheek that goes red every fall.",
            "success_metric": "저장률",
        },
        ctx,
    )


async def seed_creator_mission(plugin: Any, ctx: Ctx, name: str = "charm-haulers", target: int = 0) -> dict:
    return await call(
        plugin,
        "marketing_add_creator_proposal",
        {
            "name": name,
            "point": "calm",
            "platform": "tiktok",
            "follower_range": "20k-150k",
            "niche": "가방 참 하울",
            "angle": "다는 순간과 하루 착용",
            "count_target": target,
            "criteria": ["향수 협찬 이력 없음"],
        },
        ctx,
    )
