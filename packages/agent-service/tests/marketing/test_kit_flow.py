"""The creative track, end to end: propose → ok → produce → review → publish.

The mission grammar is the product, so what these tests pin is the grammar:
a kit cannot exist without a brief, a point cannot name a segment the brief
does not have, banned wording is refused wherever English is written,
production refuses anything short of `approved`, a redo re-renders with the
person's note, and an approved brief cannot be silently rewritten.
"""

from __future__ import annotations

from pathlib import Path

from .conftest import (
    BANNED_PHRASE,
    EVIDENCE,
    SEGMENT,
    Ctx,
    call,
    open_kit,
    seed_asset,
    seed_point,
)

# ---------------------------------------------------------------------------
# Opening the kit
# ---------------------------------------------------------------------------


async def test_a_kit_cannot_exist_without_a_brief(plugin) -> None:
    ctx = Ctx()
    reply = await call(plugin, "marketing_kit_open", {"brief_id": "nobody-000000"}, ctx)
    assert reply["error"] == "brief_not_found"
    # And nothing else works before a kit is open.
    reply = await call(plugin, "marketing_set_goal", {"objective": "x", "metric": "y"}, ctx)
    assert reply["error"] == "no_kit"


async def test_open_creates_once_and_loads_after(plugin, saved_brief) -> None:
    ctx = Ctx()
    first = await open_kit(plugin, ctx, saved_brief)
    assert first["ok"] and first["created"] is True
    assert BANNED_PHRASE in first["banned_wording"]

    await call(plugin, "marketing_set_goal", {"objective": "참 수집러 침투", "metric": "저장률"}, ctx)
    second = await open_kit(plugin, ctx, saved_brief)
    assert second["created"] is False
    goal = await call(plugin, "marketing_kit_get", {"section": "goal"}, ctx)
    assert goal["value"]["objective"] == "참 수집러 침투"


# ---------------------------------------------------------------------------
# Selling points — the relational gate and the screen
# ---------------------------------------------------------------------------


async def test_a_point_must_name_a_segment_the_brief_has(plugin, saved_brief) -> None:
    ctx = Ctx()
    await open_kit(plugin, ctx, saved_brief)
    reply = await call(
        plugin,
        "marketing_add_selling_point",
        {"name": "x", "point_en": "Nice.", "segment": "없는 고객군", "url": EVIDENCE},
        ctx,
    )
    assert reply["error"] == "rejected"
    assert SEGMENT in reply["brief_segments"]


async def test_banned_wording_is_refused_in_a_point(plugin, saved_brief) -> None:
    ctx = Ctx()
    await open_kit(plugin, ctx, saved_brief)
    reply = await call(
        plugin,
        "marketing_add_selling_point",
        {
            "name": "x",
            "point_en": f"Our {BANNED_PHRASE} formula.",
            "segment": SEGMENT,
            "url": EVIDENCE,
        },
        ctx,
    )
    assert reply["error"] == "rejected"
    assert any(BANNED_PHRASE[:10] in p for p in reply["problems"])


async def test_the_same_point_name_replaces_not_duplicates(plugin, saved_brief) -> None:
    ctx = Ctx()
    await open_kit(plugin, ctx, saved_brief)
    assert (await seed_point(plugin, ctx))["ok"]
    again = await seed_point(plugin, ctx)
    assert again.get("replaced") is True
    assert again["points_now"] == ["calm"]


# ---------------------------------------------------------------------------
# The spend gate and the review loop
# ---------------------------------------------------------------------------


async def test_production_refuses_anything_short_of_approved(plugin, saved_brief) -> None:
    ctx = Ctx()
    await open_kit(plugin, ctx, saved_brief)
    await seed_point(plugin, ctx)
    assert (await seed_asset(plugin, ctx))["status"] == "proposed"

    reply = await call(plugin, "marketing_produce_still", {"mission": "bag-walk"}, ctx)
    assert reply["error"] == "not_approved"


async def test_the_full_loop_approve_produce_redo_final_publish(plugin, saved_brief, env) -> None:
    ctx = Ctx()
    await open_kit(plugin, ctx, saved_brief)
    await seed_point(plugin, ctx)
    await seed_asset(plugin, ctx)

    ok = await call(plugin, "marketing_mark_approved", {"mission": "bag-walk"}, ctx)
    assert ok["status"] == "approved"

    produced = await call(plugin, "marketing_produce_still", {"mission": "bag-walk"}, ctx)
    assert produced["status"] == "in_review"
    assert produced["mode"] == "mock"
    assert Path(produced["path"]).exists()

    # The person wants a change: redo keeps the brief, the note reaches the render.
    redo = await call(
        plugin,
        "marketing_mark_reviewed",
        {"mission": "bag-walk", "verdict": "redo", "note": "배경 밝게"},
        ctx,
    )
    assert redo["status"] == "approved"
    second = await call(plugin, "marketing_produce_still", {"mission": "bag-walk"}, ctx)
    assert "배경 밝게" in second["prompt"] if "prompt" in second else True
    mission = await call(plugin, "marketing_kit_get", {"mission": "bag-walk"}, ctx)
    assert "배경 밝게" in mission["mission"]["prompt"]

    # Publishing is locked until the review says final.
    early = await call(
        plugin, "marketing_mark_published", {"mission": "bag-walk", "channel": "tiktok_organic"}, ctx
    )
    assert early["error"] == "not_final"

    final = await call(plugin, "marketing_mark_reviewed", {"mission": "bag-walk", "verdict": "final"}, ctx)
    assert final["status"] == "final"
    once = await call(
        plugin, "marketing_mark_published", {"mission": "bag-walk", "channel": "tiktok_organic"}, ctx
    )
    twice = await call(
        plugin, "marketing_mark_published", {"mission": "bag-walk", "channel": "creator"}, ctx
    )
    assert len(once["published"]) == 1
    assert len(twice["published"]) == 2  # append-only history, never replaced


async def test_an_approved_brief_cannot_be_silently_rewritten(plugin, saved_brief) -> None:
    ctx = Ctx()
    await open_kit(plugin, ctx, saved_brief)
    await seed_point(plugin, ctx)
    await seed_asset(plugin, ctx)
    await call(plugin, "marketing_mark_approved", {"mission": "bag-walk"}, ctx)

    rewrite = await seed_asset(plugin, ctx)  # same name, now locked
    assert rewrite["error"] == "mission_locked"

    dropped = await call(
        plugin, "marketing_drop_mission", {"mission": "bag-walk", "why": "채널 재검토"}, ctx
    )
    assert dropped["status"] == "dropped"
    fresh = await seed_asset(plugin, ctx, name="bag-walk-2")
    assert fresh["status"] == "proposed"


async def test_final_captions_are_screened_like_everything_else(plugin, saved_brief) -> None:
    ctx = Ctx()
    await open_kit(plugin, ctx, saved_brief)
    await seed_point(plugin, ctx)
    await seed_asset(plugin, ctx)
    await call(plugin, "marketing_mark_approved", {"mission": "bag-walk"}, ctx)

    dirty = await call(
        plugin,
        "marketing_set_final_caption",
        {"mission": "bag-walk", "hook_en": "Hook.", "caption_en": f"Buy the {BANNED_PHRASE} now"},
        ctx,
    )
    assert dirty["error"] == "rejected"

    clean = await call(
        plugin,
        "marketing_set_final_caption",
        {
            "mission": "bag-walk",
            "hook_en": "Calm for the red cheek.",
            "caption_en": "70% centella. One cream.",
            "hashtags": ["#kbeauty", "centella"],
        },
        ctx,
    )
    assert clean["ok"]
    mission = await call(plugin, "marketing_kit_get", {"mission": "bag-walk"}, ctx)
    assert mission["mission"]["hashtags"] == ["kbeauty", "centella"]
