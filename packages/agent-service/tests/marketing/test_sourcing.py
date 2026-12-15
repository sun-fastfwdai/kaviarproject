"""The sourcing track: the pool, evidence rule, the person's keep/drop.

The expensive mistake in sourcing is not money — it is collecting fifty wrong
candidates. The evidence rule sits on every row (no URL, no candidate), and
outreach text exists only for candidates the person kept. Candidates fill a
mission's pool while it is still ``proposed`` — that list is what the person
browses and picks from one by one — and a proposed mission never advances by
itself, even when the count target is reached.
"""

from __future__ import annotations

from .conftest import BANNED_PHRASE, Ctx, call, open_kit, seed_creator_mission, seed_point

LENA = {
    "mission": "charm-haulers",
    "handle": "@charmswithlena",
    "url": "https://www.tiktok.com/@charmswithlena",
    "platform": "tiktok",
    "why": "최근 6편 중 4편이 참 하울, 향수 협찬 이력 없음",
    "followers": "84K",
}


async def _kit_with_proposal(plugin, saved_brief, target: int = 0) -> Ctx:
    ctx = Ctx()
    await open_kit(plugin, ctx, saved_brief)
    await seed_point(plugin, ctx)
    await seed_creator_mission(plugin, ctx, target=target)
    return ctx


async def test_candidates_fill_a_proposed_mission_pool(plugin, saved_brief) -> None:
    ctx = await _kit_with_proposal(plugin, saved_brief)
    reply = await call(plugin, "marketing_add_creator", LENA, ctx)
    assert reply["ok"] and reply["status"] == "proposed"


async def test_a_dropped_mission_takes_no_candidates(plugin, saved_brief) -> None:
    ctx = await _kit_with_proposal(plugin, saved_brief)
    await call(plugin, "marketing_drop_mission", {"mission": "charm-haulers", "why": "재검토"}, ctx)
    reply = await call(plugin, "marketing_add_creator", LENA, ctx)
    assert reply["error"] == "bad_status"


async def test_a_full_pool_does_not_advance_a_proposed_mission(plugin, saved_brief) -> None:
    ctx = await _kit_with_proposal(plugin, saved_brief, target=1)
    reply = await call(plugin, "marketing_add_creator", LENA, ctx)
    # Target reached, but the person is still picking — proposed stays proposed.
    assert (reply["candidates"], reply["status"]) == (1, "proposed")


async def test_keep_and_message_work_on_a_proposed_mission(plugin, saved_brief) -> None:
    ctx = await _kit_with_proposal(plugin, saved_brief)
    await call(plugin, "marketing_add_creator", LENA, ctx)
    kept = await call(
        plugin,
        "marketing_mark_candidate",
        {"mission": "charm-haulers", "id": "@charmswithlena", "verdict": "keep"},
        ctx,
    )
    assert kept["ok"]
    written = await call(
        plugin,
        "marketing_set_creator_message",
        {
            "mission": "charm-haulers",
            "handle": "@charmswithlena",
            "subject_en": "Your bag charm hauls",
            "body_en": "Hi Lena — I saw your charm haul. We make a keychain perfume.",
        },
        ctx,
    )
    assert written["ok"]
    mission = await call(plugin, "marketing_kit_get", {"mission": "charm-haulers"}, ctx)
    assert mission["mission"]["status"] == "proposed"
    assert mission["mission"]["candidates"][0]["body_en"].startswith("Hi Lena")


async def test_a_candidate_with_no_evidence_url_is_not_a_candidate(plugin, saved_brief) -> None:
    ctx = await _kit_with_proposal(plugin, saved_brief)
    await call(plugin, "marketing_mark_approved", {"mission": "charm-haulers"}, ctx)
    reply = await call(plugin, "marketing_add_creator", {**LENA, "url": "n/a"}, ctx)
    assert reply["error"] == "rejected"


async def test_the_same_handle_replaces_and_the_target_moves_to_review(plugin, saved_brief) -> None:
    ctx = await _kit_with_proposal(plugin, saved_brief, target=2)
    await call(plugin, "marketing_mark_approved", {"mission": "charm-haulers"}, ctx)

    first = await call(plugin, "marketing_add_creator", LENA, ctx)
    assert (first["candidates"], first["status"]) == (1, "approved")
    fixed = await call(plugin, "marketing_add_creator", {**LENA, "followers": "91K"}, ctx)
    assert fixed.get("replaced") is True and fixed["candidates"] == 1

    second = await call(
        plugin,
        "marketing_add_creator",
        {**LENA, "handle": "@pocketcharms", "url": "https://www.tiktok.com/@pocketcharms"},
        ctx,
    )
    assert (second["candidates"], second["status"]) == (2, "in_review")


async def test_mark_collected_needs_candidates_and_says_list_ready(plugin, saved_brief) -> None:
    ctx = await _kit_with_proposal(plugin, saved_brief)
    await call(plugin, "marketing_mark_approved", {"mission": "charm-haulers"}, ctx)

    empty = await call(plugin, "marketing_mark_collected", {"mission": "charm-haulers"}, ctx)
    assert empty["error"] == "empty_list"

    await call(plugin, "marketing_add_creator", LENA, ctx)
    ready = await call(plugin, "marketing_mark_collected", {"mission": "charm-haulers"}, ctx)
    assert ready["status"] == "in_review"


async def test_outreach_text_exists_only_for_kept_candidates(plugin, saved_brief) -> None:
    ctx = await _kit_with_proposal(plugin, saved_brief)
    await call(plugin, "marketing_mark_approved", {"mission": "charm-haulers"}, ctx)
    await call(plugin, "marketing_add_creator", LENA, ctx)

    message = {
        "mission": "charm-haulers",
        "handle": "@charmswithlena",
        "subject_en": "Your bag charm hauls",
        "body_en": "Hi Lena — I saw your charm haul. We make a keychain perfume.",
    }
    pending = await call(plugin, "marketing_set_creator_message", message, ctx)
    assert pending["error"] == "not_kept"

    await call(
        plugin,
        "marketing_mark_candidate",
        {"mission": "charm-haulers", "id": "@charmswithlena", "verdict": "keep"},
        ctx,
    )
    dirty = await call(
        plugin,
        "marketing_set_creator_message",
        {**message, "body_en": f"Hi — our {BANNED_PHRASE} serum."},
        ctx,
    )
    assert dirty["error"] == "rejected"

    clean = await call(plugin, "marketing_set_creator_message", message, ctx)
    assert clean["ok"]
    mission = await call(plugin, "marketing_kit_get", {"mission": "charm-haulers"}, ctx)
    assert mission["mission"]["candidates"][0]["body_en"].startswith("Hi Lena")


async def test_retailers_walk_the_same_grammar(plugin, saved_brief) -> None:
    ctx = Ctx()
    await open_kit(plugin, ctx, saved_brief)
    await seed_point(plugin, ctx)
    proposal = await call(
        plugin,
        "marketing_add_retailer_proposal",
        {"name": "la-boutiques", "point": "calm", "store_kind": "boutique", "region": "LA"},
        ctx,
    )
    assert proposal["status"] == "proposed"

    lead = {
        "mission": "la-boutiques",
        "name": "Beau Beauty",
        "url": "https://beaubeauty.example.com",
        "why": "K-beauty 선반이 이미 있음",
    }
    # The pool fills while the mission is still proposed — same as creators.
    assert (await call(plugin, "marketing_add_retailer", lead, ctx))["ok"]

    pitch = {
        "mission": "la-boutiques",
        "name": "Beau Beauty",
        "pitch_en": "A keychain perfume your charm wall is missing.",
        "terms": "마진 50% · MOQ 24",
    }
    assert (await call(plugin, "marketing_set_retailer_pitch", pitch, ctx))["error"] == "not_kept"
    await call(
        plugin,
        "marketing_mark_candidate",
        {"mission": "la-boutiques", "id": "Beau Beauty", "verdict": "keep"},
        ctx,
    )
    assert (await call(plugin, "marketing_set_retailer_pitch", pitch, ctx))["ok"]
