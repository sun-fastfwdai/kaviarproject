"""Play specs decide which brief fields are required. Run from the repo:

    cd packages/agent-service && .venv/bin/python -m pytest plugins/creator-campaign/tests/test_plays.py -q
"""

from __future__ import annotations

import asyncio
import importlib.util
import json
import sys
from pathlib import Path

import pytest

PLUGIN_DIR = Path(__file__).resolve().parent.parent


def _load_plugin_package():
    name = "creator_campaign_under_test"
    if name in sys.modules:
        return sys.modules[name]
    spec = importlib.util.spec_from_file_location(name, PLUGIN_DIR / "__init__.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def plugin(tmp_path, monkeypatch):
    monkeypatch.setenv("HERMES_HOME", str(tmp_path / "hermes"))
    return _load_plugin_package()


def _call(handler, args, session_id="sess-plays"):
    return json.loads(asyncio.run(handler(args, session_id=session_id, task_id="t", user_task="")))


def _criteria(plugin, **over):
    crit = {name: {"none": True} for name in plugin.brief_mod.CRITERIA_FIELDS}
    crit.update(
        {
            "market": {"countries": ["United States"]},
            "language": {"languages": ["en"]},
            "creator_tier": {"tier": "nano"},
            "account_type": {"type": "creator", "exclude_private": True},
            "creator_profile": {"text": "skincare creators posting routines"},
            "topics": {"hashtags": ["skincare"]},
            "content_keywords": {"keywords": ["routine"]},
            "bio_keywords": {"keywords": ["esthetician"]},
            "activity": {"posts_per_week": 1},
        }
    )
    crit.update(over)
    return crit


#: Satisfies the rule for every play: carries #ad, says where it goes, and
#: never calls the collaboration paid.
DISCLOSURE = (
    'Put #ad in the visible part of your caption, not behind "more", and switch on your '
    "platform's branded-content setting."
)


def _facts(**over):
    fields = {
        "brand": "Melixir",
        "product": "lip butter",
        "budget": "$1,000",
        "deliverables": "1 tiktok",
        "timeline": "4 weeks",
        "disclosure": DISCLOSURE,
    }
    fields.update(over)
    return fields


def test_play_ids_are_closed(plugin):
    ids = set(plugin.brief_mod.plays_mod.PLAY_IDS)
    assert ids == {
        "seeding",
        "organic_ugc",
        "ad_creative",
        "affiliate",
        "influencer_partnership",
    }


def test_unknown_type_is_refused_and_not_stored(plugin):
    out = _call(
        plugin.handle_brief_create,
        {"fields": _facts(campaign_type="superstar"), "criteria": _criteria(plugin)},
    )
    assert out["error"] == "brief_incomplete"
    assert "campaign_type" in out["missing"]
    assert _call(plugin.handle_brief_get, {})["exists"] is False


def test_seeding_defaults_and_drops_commission(plugin):
    out = _call(
        plugin.handle_brief_create,
        {
            "fields": _facts(campaign_type="시딩", commission_rate="15%"),
            "criteria": _criteria(plugin),
        },
    )
    assert out["created"] is True
    fields = out["fields"]
    assert fields["campaign_type"] == "seeding"
    assert fields["playbook"] == "product_seeding"
    assert fields["compensation"] == "제품 증정"
    assert "commission_rate" not in fields
    # Gifted: no money, so nothing to hold back. Neither term exists here, and
    # a value for one has to be absent rather than "0"/"no" — the form and the
    # reply print what the brief holds.
    assert "revision_rounds" not in fields
    assert "approval_required" not in fields
    assert fields["disclosure"] == DISCLOSURE


def test_a_gifted_brief_refuses_approval_before_posting(plugin):
    """Set at create and set by a later edit are the same refusal.

    It cannot be stored and then ignored by whoever reads it: the signup form
    and Kaya's replies both print the brief's own fields, so a value here
    promises the creator a review step the campaign has no money to ask for.
    """
    _call(
        plugin.handle_brief_create,
        {
            "fields": _facts(campaign_type="organic_ugc", approval_required="yes"),
            "criteria": _criteria(plugin),
        },
    )
    assert "approval_required" not in _call(plugin.handle_brief_get, {})["fields"]

    out = _call(
        plugin.handle_brief_update,
        {"fields": {"approval_required": "yes", "revision_rounds": "2"}},
    )
    assert sorted(out["refused"]) == ["approval_required", "revision_rounds"]
    assert out["changed"] == []
    assert "approval_required" not in _call(plugin.handle_brief_get, {})["fields"]


def test_a_brief_written_before_the_play_dropped_a_field_sheds_it(plugin):
    """The play stopped having these after briefs were already carrying them.

    Only clearing on a type change would leave those briefs promising approval
    forever, since nothing makes a live campaign change its type.
    """
    _call(
        plugin.handle_brief_create,
        {"fields": _facts(campaign_type="organic_ugc"), "criteria": _criteria(plugin)},
    )
    campaign_id = _call(plugin.handle_brief_get, {})["campaign_id"]
    store = plugin.brief_mod.FileBriefStore()
    raw = asyncio.run(store.load(campaign_id))
    raw["fields"]["approval_required"] = "yes"
    raw["fields"]["revision_rounds"] = "1"
    asyncio.run(store.save(raw))

    out = _call(plugin.handle_brief_update, {"fields": {"budget": "$2,000"}})
    assert out["changed"] == ["budget"]
    assert sorted(out["cleared"]) == ["approval_required", "revision_rounds"]
    fields = _call(plugin.handle_brief_get, {})["fields"]
    assert "approval_required" not in fields and "revision_rounds" not in fields


def test_a_paid_play_still_has_both_terms(plugin):
    out = _call(
        plugin.handle_brief_create,
        {
            "fields": _facts(
                campaign_type="ad_creative",
                compensation="$200 per asset",
                asset_count="3",
                content_formats="talking head",
            ),
            "criteria": _criteria(plugin),
        },
    )
    assert out["created"] is True
    assert out["fields"]["revision_rounds"] == "2"
    assert out["fields"]["approval_required"] == "yes"


def test_ad_creative_blocks_until_rate_count_and_formats_exist(plugin):
    out = _call(
        plugin.handle_brief_create,
        {"fields": _facts(campaign_type="ad_creative"), "criteria": _criteria(plugin)},
    )
    assert out["error"] == "brief_incomplete"
    assert "ad_creative:compensation" in out["missing"]
    assert "ad_creative:asset_count" in out["missing"]
    assert "ad_creative:content_formats" in out["missing"]

    done = _call(
        plugin.handle_brief_create,
        {
            "fields": _facts(
                campaign_type="ad_creative",
                compensation="$200 per asset",
                asset_count="3",
                content_formats="talking head, hook variations",
            ),
            "criteria": _criteria(plugin),
        },
    )
    assert done["created"] is True
    assert done["fields"]["revision_rounds"] == "2"
    assert done["fields"]["usage_rights"] == "paid_usage:12"
    assert done["fields"]["playbook"] == "paid_collab_call"


def test_a_shipping_brief_records_where_it_ships_in_codes(plugin):
    """One stored shape, however it was written.

    "미국", "United States" and "us" are the same answer, and the signup form
    decides whether an address is deliverable by comparing country codes — so
    the brief holds the code and nothing downstream has to parse prose.
    """
    out = _call(
        plugin.handle_brief_create,
        {
            "fields": _facts(campaign_type="시딩", shipping_regions="미국, Canada"),
            "criteria": _criteria(plugin),
        },
    )
    assert out["created"] is True
    assert out["fields"]["shipping_regions"] == "US, CA"


def test_a_region_we_cannot_ship_to_is_refused_not_narrowed(plugin):
    """Keeping the part we understood is the bug, not the fix.

    "US, EU" stored as "US" leaves the brief card reading as if Europe were
    covered, while the form refuses every address in it and Kaya is told she
    may not bend. The creator finds out at the last step.
    """
    out = _call(
        plugin.handle_brief_create,
        {
            "fields": _facts(campaign_type="시딩", shipping_regions="US, EU"),
            "criteria": _criteria(plugin),
        },
    )
    assert out["reasons"]["shipping_regions"] == "shipping_regions_unknown"
    # The model is told what the value has to be, not just that it was wrong.
    assert "US" in out["rules"]["shipping_regions"]
    assert _call(plugin.handle_brief_get, {})["exists"] is False

    _call(
        plugin.handle_brief_create,
        {"fields": _facts(campaign_type="시딩"), "criteria": _criteria(plugin)},
    )
    edit = _call(plugin.handle_brief_update, {"fields": {"shipping_regions": "Mars"}})
    assert edit["refused"] == ["shipping_regions"]
    assert edit["reasons"]["shipping_regions"] == "shipping_regions_unknown"
    assert _call(plugin.handle_brief_get, {})["fields"]["shipping_regions"] == "US"


def test_a_campaign_that_mails_nothing_is_never_asked_where(plugin):
    """Files handed to the brand, cash only — there is no parcel to address."""
    out = _call(
        plugin.handle_brief_create,
        {
            "fields": _facts(
                campaign_type="ad_creative",
                compensation="$200 per asset",
                asset_count="3",
                content_formats="talking head",
            ),
            "criteria": _criteria(plugin),
        },
    )
    assert out["created"] is True
    assert "shipping_regions" not in out["fields"]
    assert not [m for m in out.get("missing", []) if "shipping_regions" in m]


def test_adding_a_sample_to_an_affiliate_brief_asks_where_it_ships(plugin):
    """The play did not change. What the brief says did.

    `required` is per-play and static; shipping follows the product, so the
    same play owes an answer once a parcel goes out and did not before.
    """
    _call(
        plugin.handle_brief_create,
        {
            "fields": _facts(campaign_type="affiliate", commission_rate="20%"),
            "criteria": _criteria(plugin),
        },
    )
    assert "shipping_regions" not in _call(plugin.handle_brief_get, {})["fields"]

    out = _call(plugin.handle_brief_update, {"fields": {"product_shipping": "yes"}})
    assert "shipping_regions" in out["changed"]
    assert _call(plugin.handle_brief_get, {})["fields"]["shipping_regions"] == "US"


def test_a_shipping_brief_cannot_be_left_without_a_region(plugin):
    _call(
        plugin.handle_brief_create,
        {"fields": _facts(campaign_type="시딩"), "criteria": _criteria(plugin)},
    )
    out = _call(plugin.handle_brief_update, {"unset": ["shipping_regions"]})
    assert out["refused"] == ["shipping_regions"]
    assert _call(plugin.handle_brief_get, {})["fields"]["shipping_regions"] == "US"


def test_a_brief_written_before_the_field_existed_gains_it_on_the_next_save(plugin):
    """US is not a guess — it is what the submit handler already enforced.

    Those briefs read as if shipping were unknown while every address outside
    the US was refused anyway, so writing it down states a fact that was
    already true.
    """
    _call(
        plugin.handle_brief_create,
        {"fields": _facts(campaign_type="시딩"), "criteria": _criteria(plugin)},
    )
    campaign_id = _call(plugin.handle_brief_get, {})["campaign_id"]
    store = plugin.brief_mod.FileBriefStore()
    raw = asyncio.run(store.load(campaign_id))
    del raw["fields"]["shipping_regions"]
    asyncio.run(store.save(raw))

    out = _call(plugin.handle_brief_update, {"fields": {"budget": "$2,000"}})
    assert sorted(out["changed"]) == ["budget", "shipping_regions"]
    fields = _call(plugin.handle_brief_get, {})["fields"]
    assert fields["shipping_regions"] == "US"
    assert _call(plugin.handle_brief_get, {})["sources"]["shipping_regions"] == "site"


def test_commission_is_not_locked_at_fifteen_percent(plugin):
    plays = plugin.brief_mod.plays_mod
    assert "업계 평균이 아님" in plays.COMMISSION_HYPOTHESIS
    out = _call(
        plugin.handle_brief_create,
        {
            "fields": _facts(campaign_type="affiliate", commission_rate="20%"),
            "criteria": _criteria(plugin),
        },
    )
    assert out["created"] is True
    assert out["fields"]["commission_rate"] == "20%"
    assert out["fields"]["playbook"] == "affiliate"


def test_follower_count_is_not_a_create_gate(plugin):
    """Nano tier on a partnership brief still creates. 10k is a reason, not a wall."""
    out = _call(
        plugin.handle_brief_create,
        {
            "fields": _facts(campaign_type="influencer_partnership", compensation="$500 + product"),
            "criteria": _criteria(plugin, creator_tier={"tier": "nano"}),
        },
    )
    assert out["created"] is True
    assert out["criteria"]["creator_tier"]["params"]["tier"] == "nano"


def test_the_rule_is_handed_to_the_model_before_it_writes(plugin):
    catalog = _call(plugin.handle_brief_get, {})["play_catalog"]
    assert catalog
    for play in catalog:
        rule = play["disclosure_rule"]
        assert "#ad" in rule
        assert "paid partnership" in rule


def test_a_brief_without_a_usable_disclosure_is_not_written(plugin):
    missing = _call(
        plugin.handle_brief_create,
        {
            "fields": _facts(campaign_type="organic_ugc", disclosure=""),
            "criteria": _criteria(plugin),
        },
    )
    assert missing["reasons"]["disclosure"] == "disclosure_missing"
    assert "#ad" in missing["rules"]["disclosure"]
    assert _call(plugin.handle_brief_get, {})["exists"] is False

    no_tag = _call(
        plugin.handle_brief_create,
        {
            "fields": _facts(
                campaign_type="organic_ugc",
                disclosure="Disclose the collaboration in your caption.",
            ),
            "criteria": _criteria(plugin),
        },
    )
    assert no_tag["reasons"]["disclosure"] == "disclosure_missing_ad"
    assert _call(plugin.handle_brief_get, {})["exists"] is False


def test_a_gifted_brief_cannot_call_itself_a_paid_partnership(plugin):
    out = _call(
        plugin.handle_brief_create,
        {
            "fields": _facts(
                campaign_type="seeding",
                disclosure="Paid partnership disclosure required under FTC guidelines. Use #ad.",
            ),
            "criteria": _criteria(plugin),
        },
    )
    assert out["reasons"]["disclosure"] == "disclosure_paid_on_gifted"
    assert _call(plugin.handle_brief_get, {})["exists"] is False

    # Explaining TikTok's own label is not the same claim.
    ok = _call(
        plugin.handle_brief_create,
        {
            "fields": _facts(
                campaign_type="seeding",
                disclosure=(
                    "You receive free product, not payment. Add #ad to the caption and switch "
                    'on the branded-content setting, which TikTok labels "Paid partnership".'
                ),
            ),
            "criteria": _criteria(plugin),
        },
    )
    assert ok["created"] is True


def test_the_disclosure_is_written_in_the_language_the_creators_read(plugin):
    out = _call(
        plugin.handle_brief_create,
        {
            "fields": _facts(campaign_type="seeding", disclosure="#ad 를 캡션에 넣어 주세요."),
            "criteria": _criteria(plugin),  # language: en
        },
    )
    assert out["reasons"]["disclosure"] == "disclosure_language"

    korean_creators = _call(
        plugin.handle_brief_create,
        {
            "fields": _facts(campaign_type="seeding", disclosure="#ad 를 캡션에 넣어 주세요."),
            "criteria": _criteria(plugin, language={"languages": ["ko"]}),
        },
    )
    assert korean_creators["created"] is True


def test_disclosure_stays_required_and_is_rechecked_on_every_edit(plugin):
    _call(
        plugin.handle_brief_create,
        {"fields": _facts(campaign_type="seeding"), "criteria": _criteria(plugin)},
    )
    cleared = _call(plugin.handle_brief_update, {"unset": ["disclosure"]})
    assert "disclosure" in cleared["refused"]
    blanked = _call(plugin.handle_brief_update, {"fields": {"disclosure": ""}})
    assert "disclosure" in blanked["refused"]

    # The wording was fine for a gifted offer. Adding cash is accepted; going
    # back to gifted with paid wording is not, and takes the fee with it.
    paid = _call(
        plugin.handle_brief_update,
        {
            "fields": {
                "compensation": "$300 and the product",
                "disclosure": "This is a paid partnership. Use #ad in the caption.",
            }
        },
    )
    assert paid["changed"] == ["compensation", "disclosure"]

    back = _call(plugin.handle_brief_update, {"fields": {"compensation": "제품 증정"}})
    assert back["reasons"]["disclosure"] == "disclosure_paid_on_gifted"
    assert back["changed"] == []
    assert back["fields"]["compensation"] == "$300 and the product"
    assert "#ad" in back["rules"]["disclosure"]

    fixed = _call(
        plugin.handle_brief_update,
        {
            "fields": {
                "compensation": "제품 증정",
                "disclosure": "You receive free product, not payment. Add #ad to your caption.",
            }
        },
    )
    assert set(fixed["changed"]) == {"compensation", "disclosure"}


def _old_disclosure_brief(plugin, wording="FTC disclosure required"):
    _call(
        plugin.handle_brief_create,
        {
            "fields": _facts(campaign_type="seeding", compensation="Gifted product only"),
            "criteria": _criteria(plugin),
        },
    )
    campaign_id = _call(plugin.handle_brief_get, {})["campaign_id"]
    store = plugin.brief_mod.FileBriefStore()
    raw = asyncio.run(store.load(campaign_id))
    raw["fields"]["disclosure"] = wording
    asyncio.run(store.save(raw))


def _card_save(plugin, args):
    raw = asyncio.run(
        plugin.handle_brief_update(
            args, session_id="sess-plays", task_id="t", user_task="", repair_disclosure=True
        )
    )
    return json.loads(raw)


def test_the_brief_card_repairs_a_disclosure_that_predates_the_rule(plugin):
    """The person saving the card never wrote that disclosure and has no model
    to rewrite it, so their budget change must not be refused over it."""
    _old_disclosure_brief(plugin)

    out = _card_save(plugin, {"fields": {"budget": "$2,000"}})
    assert out["reasons"] == {}
    assert out["repaired"] == ["disclosure"]
    assert set(out["changed"]) == {"budget", "disclosure"}
    fields = _call(plugin.handle_brief_get, {})["fields"]
    assert fields["budget"] == "$2,000"
    assert fields["disclosure"] == plugin.brief_mod.fallback_disclosure(
        {"fields": fields, "criteria": {"language": {"params": {"languages": ["en"]}}}}
    )
    assert "#ad" in fields["disclosure"]
    assert "not payment" in fields["disclosure"]


def test_the_card_does_not_override_a_disclosure_the_person_wrote(plugin):
    _old_disclosure_brief(plugin)
    out = _card_save(plugin, {"fields": {"disclosure": "Disclose it in the caption."}})
    assert out["reasons"]["disclosure"] == "disclosure_missing_ad"
    assert not out.get("repaired")
    assert _call(plugin.handle_brief_get, {})["fields"]["disclosure"] == "FTC disclosure required"


def test_chat_edits_still_leave_the_disclosure_to_the_model(plugin):
    _old_disclosure_brief(plugin)
    out = _call(plugin.handle_brief_update, {"fields": {"budget": "$2,000"}})
    assert out["reasons"]["disclosure"] == "disclosure_missing_ad"
    assert _call(plugin.handle_brief_get, {})["fields"]["budget"] == "$1,000"


def test_switching_play_clears_fields_the_new_play_does_not_use(plugin):
    _call(
        plugin.handle_brief_create,
        {
            "fields": _facts(campaign_type="affiliate", commission_rate="12%"),
            "criteria": _criteria(plugin),
        },
    )
    out = _call(plugin.handle_brief_update, {"fields": {"campaign_type": "seeding"}})
    assert out["fields"]["campaign_type"] == "seeding"
    assert out["fields"]["playbook"] == "product_seeding"
    assert "commission_rate" not in out["fields"]


def test_offers_matrix(plugin):
    plays = plugin.brief_mod.plays_mod
    cases = {
        ("gifted",): ("product_seeding", "seeding", "seed", False),
        ("paid",): ("paid_collab_call", "influencer_partnership", "fee", True),
        ("affiliate",): ("affiliate", "affiliate", "sample", False),
        ("ad_creative",): ("paid_direct", "ad_creative", "fee", False),
        ("paid", "affiliate"): ("paid_collab_call", "influencer_partnership", "fee", True),
        ("paid", "ad_creative"): ("paid_collab_call", "influencer_partnership", "fee", True),
        ("affiliate", "ad_creative"): ("paid_direct", "ad_creative", "fee", False),
        ("paid", "affiliate", "ad_creative"): ("paid_collab_call", "influencer_partnership", "fee", True),
    }
    for ids, (playbook, campaign_type, basis, call) in cases.items():
        resolved, status = plays.resolve_offers(list(ids))
        assert status == "ok" and resolved is not None
        assert resolved.play.playbook == playbook
        assert resolved.play.id == campaign_type
        assert resolved.cost_basis == basis
        assert resolved.call is call
        assert resolved.posts is (ids != ("ad_creative",))
        assert resolved.files is ("ad_creative" in ids)


def test_gifted_cannot_combine(plugin):
    plays = plugin.brief_mod.plays_mod
    resolved, status = plays.resolve_offers(["gifted", "paid"])
    assert resolved is None and status == "exclusive"
    out = _call(
        plugin.handle_brief_create,
        {"fields": _facts(offers=["gifted", "affiliate"]), "criteria": _criteria(plugin)},
    )
    assert out["error"] == "brief_incomplete"
    assert out["reasons"]["offers"] == "offers_exclusive"
    assert _call(plugin.handle_brief_get, {})["exists"] is False


def test_a_combined_offer_splits_the_percent_from_the_fee(plugin):
    """15% is the affiliate rate. The flat fee stays on compensation."""
    out = _call(
        plugin.handle_brief_create,
        {
            "fields": _facts(
                offers=["paid", "affiliate"],
                compensation="$50 flat fee per creator plus product and 15% affiliate commission",
                commission_rate="15%",
            ),
            "criteria": _criteria(plugin),
        },
    )
    assert out["created"] is True
    assert out["fields"]["compensation"] == "$50 flat fee per creator plus product"
    assert out["fields"]["commission_rate"] == "15%"


def test_paid_plus_affiliate_keeps_commission_and_the_call(plugin):
    out = _call(
        plugin.handle_brief_create,
        {
            "fields": _facts(offers=["affiliate", "paid"], compensation="$200 + product"),
            "criteria": _criteria(plugin),
        },
    )
    assert out["created"] is True
    fields = out["fields"]
    assert fields["offers"] == ["paid", "affiliate"]
    assert fields["playbook"] == "paid_collab_call"
    assert fields["campaign_type"] == "influencer_partnership"
    assert "15%" in fields["commission_rate"]
    assert fields["approval_required"] == "yes"
    assert "asset_count" not in fields


def test_ad_only_is_paid_direct_and_does_not_require_a_post(plugin):
    out = _call(
        plugin.handle_brief_create,
        {
            "fields": _facts(
                offers=["ad_creative"],
                compensation="$150 per asset",
                asset_count="3",
                content_formats="hook variations",
            ),
            "criteria": _criteria(plugin),
        },
    )
    assert out["created"] is True
    fields = out["fields"]
    assert fields["playbook"] == "paid_direct"
    assert fields["posting_mode"] == "files_to_brand"
    assert fields["usage_rights"] == "paid_usage:12"
    assert "commission_rate" not in fields


def test_gifted_offer_drops_money_fields(plugin):
    out = _call(
        plugin.handle_brief_create,
        {
            "fields": _facts(offers="offers:gifted", commission_rate="15%", compensation="$50"),
            "criteria": _criteria(plugin),
        },
    )
    assert out["created"] is True
    fields = out["fields"]
    assert fields["playbook"] == "product_seeding"
    assert fields["compensation"] == "$50"
    assert "commission_rate" not in fields
    assert "revision_rounds" not in fields

