"""The budget plan is one function. These lock the numbers the card and Kaya share."""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

PLUGIN_DIR = Path(__file__).resolve().parent.parent


def _planner():
    name = "creator_campaign_planner_test"
    if name in sys.modules:
        return sys.modules[name]
    spec = importlib.util.spec_from_file_location(name, PLUGIN_DIR / "planner.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def test_a_gift_budget_buys_seeds_at_the_seeding_unit_cost():
    """$1,000 does not buy fees — it buys 33 gifts. Expecting 100 needs 1,404 sends."""
    p = _planner()
    plan = p.build_plan(
        budget_usd=1000,
        fee_per_creator=0,
        product_outside_budget=True,
        mailboxes=1,
        insisted_goal=100,
        selected_with_email=100,
    )
    assert plan["costPerCreator"] == p.SEED_COST_USD
    assert plan["recommended"]["goal"] == 33
    assert plan["goalBasis"] == "budget"
    assert plan["insisted"]["emailsNeeded"] == 1404
    assert plan["insisted"]["businessDays"] == 47
    assert plan["expectedFromList"] == 7
    assert plan["productCostKnown"] is False
    assert "timeline" not in plan["breaks"]
    text = " ".join(plan["lines"])
    assert "1,404" in text
    assert "47영업일" in text
    assert "약 7명" in text
    assert "사례비는 없습니다" in text
    assert "33명분" in text


def test_a_creator_is_priced_by_fee_then_product_cost_then_the_default():
    p = _planner()
    assert p.cost_per_creator(250, None) == 250
    assert p.cost_per_creator(0, 42) == 42
    assert p.cost_per_creator(0, None) == p.SEED_COST_USD
    priced = p.build_plan(
        budget_usd=1000,
        fee_per_creator=0,
        product_cost_usd=40,
        shipping_usd=10,
        mailboxes=1,
    )
    assert priced["costPerCreator"] == 50
    assert priced["recommended"]["goal"] == 20


def test_no_mailbox_drops_the_schedule_but_keeps_the_headcount():
    plan = _planner().build_plan(
        budget_usd=1000,
        fee_per_creator=0,
        mailboxes=0,
        insisted_goal=100,
    )
    assert plan["recommended"]["goal"] == 33
    assert plan["recommended"]["businessDays"] is None
    assert plan["insisted"]["emailsNeeded"] == 1404
    assert plan["insisted"]["businessDays"] is None
    assert plan["listEmails"] is None
    assert "연결한 뒤" in " ".join(plan["lines"])


def test_a_timeline_that_cannot_finish_offers_only_three_choices():
    plan = _planner().build_plan(
        budget_usd=1000,
        fee_per_creator=0,
        mailboxes=1,
        timeline_days=14,
        insisted_goal=100,
    )
    assert plan["recommended"]["goal"] == 29
    assert plan["recommended"]["fitsTimeline"] is True
    assert plan["insisted"]["fitsTimeline"] is False
    # 100 gifts at $30 is $3,000, so the named count misses on both counts.
    assert plan["breaks"] == ["cash", "timeline"]
    assert plan["choices"] == [
        "Cut the headcount to the recommendation",
        "Stretch the timeline",
        "Connect another mailbox",
    ]


def test_a_cash_fee_caps_the_headcount_and_the_named_goal_stays():
    plan = _planner().build_plan(
        budget_usd=1000,
        fee_per_creator=100,
        mailboxes=1,
        insisted_goal=100,
    )
    assert plan["recommended"]["goal"] == 10
    assert plan["insisted"]["goal"] == 100
    assert plan["insisted"]["cashFits"] is False
    assert "cash" in plan["breaks"]


def test_emailing_the_list_is_not_divided_again():
    """93 addresses are 93 sends, not 93 / 7%."""
    plan = _planner().build_plan(
        budget_usd=1000,
        fee_per_creator=0,
        mailboxes=1,
        insisted_goal=100,
        selected_with_email=93,
    )
    assert plan["listEmails"] == 93
    assert plan["expectedFromList"] == 6
    assert plan["insisted"]["emailsNeeded"] == 1404


def test_a_bare_budget_keeps_the_old_tier_math():
    assert _planner().plan_for_fields({"budget": "$1,000"}, budget_usd=1000) is None


def test_a_hyphenated_duration_is_read_the_way_people_write_it():
    p = _planner()
    assert p.parse_timeline_days("4-week recruiting and shipping window") == 28
    assert p.parse_timeline_days("2-day turnaround") == 2
    assert p.parse_timeline_days("4 week window") == 28
    assert p.parse_timeline_days("2주") == 14


def test_a_number_tied_to_a_non_headcount_unit_is_not_a_count():
    p = _planner()
    # "2 mailboxes" is the send capacity, not the number of creators.
    assert p.parse_creator_count("Nano creators, paced across 2 mailboxes") is None
    assert p.parse_creator_count("메일함 2개로 진행") is None
    assert p.parse_creator_count("seed over a 4-week window") is None
    # Real headcounts still read.
    assert p.parse_creator_count("Up to 100 creators seeded") == 100
    assert p.parse_creator_count("5-6명") == 6
    assert p.parse_creator_count("8") == 8


def test_a_gift_brief_is_sized_by_the_budget_not_by_the_found_list():
    # Product only, no fee/inventory/timeline, count field is prose with a stray
    # "2 mailboxes". The 29 already found is progress, not the target: $1,000 of
    # product seeds 33, and reaching 33 takes 464 sends.
    plan = _planner().plan_for_fields(
        {
            "budget": "$1,000",
            "playbook": "product_seeding",
            "compensation": "Product only. No cash fee. Product and shipping are provided outside the campaign cash budget.",
            "creator_count": "Nano creators, sized conservatively for product seeding with outreach paced across 2 mailboxes",
            "timeline": "Rolling outreach now, posts going live after creators receive and test",
        },
        budget_usd=1000,
        mailboxes=2,
        daily_cap=30,
        selected_with_email=29,
    )
    assert plan is not None
    assert plan["feePerCreator"] == 0
    assert plan["recommended"]["goal"] == 33
    assert plan["recommended"]["emailsNeeded"] == 464
    assert plan["recommended"]["businessDays"] == 16
    assert plan["expectedFromList"] == 2


def test_only_the_people_the_plan_emails_are_counted_not_the_whole_long_list():
    # A board of 2,000 against a plan that sends 464 used to promise 142
    # partners for a goal of 33 — four times the campaign it describes.
    plan = _planner().build_plan(
        budget_usd=1000,
        fee_per_creator=0,
        product_outside_budget=True,
        mailboxes=2,
        daily_cap=30,
        selected_with_email=2000,
    )
    assert plan["recommended"]["goal"] == 33
    assert plan["recommended"]["emailsNeeded"] == 464
    assert plan["expectedFromList"] == 33
    assert "2000명 중 464명" in " ".join(plan["lines"])


def test_the_tightest_of_the_budget_and_the_window_wins():
    # A 4-week window fits 59 seeds, but $1,000 of product only covers 33.
    fields = {
        "budget": "$1,000",
        "playbook": "product_seeding",
        "compensation": "Product only",
        "creator_count": "Nano and light micro creators within a gifting-led seeding pool sized to the budget",
        "timeline": "4-week recruiting and shipping window",
    }
    plan = _planner().plan_for_fields(
        fields, budget_usd=1000, mailboxes=2, daily_cap=30, selected_with_email=100
    )
    assert plan is not None
    assert plan["feePerCreator"] == 0
    assert plan["recommended"]["goal"] == 33
    assert plan["goalBasis"] == "budget"


def test_the_seeding_brief_is_read_instead_of_priced_at_a_hundred_dollars():
    fields = {
        "budget": "$1,000 USD excluding product cost and shipping",
        "playbook": "product_seeding",
        "creator_count": "Up to 100 creators seeded",
        "compensation": "Gifted product only; no cash fee included in this campaign budget",
        "timeline": "Rolling seeding, no fixed window",
        "notes": "Cash is for outreach. Product and shipping are outside the budget.",
    }
    plan = _planner().plan_for_fields(fields, budget_usd=1000, mailboxes=1, selected_with_email=100)
    assert plan is not None
    assert plan["feePerCreator"] == 0
    assert plan["productOutsideBudget"] is True
    assert plan["productCostKnown"] is False
    assert plan["timelineDays"] is None
    assert plan["insisted"]["goal"] == 100
    assert plan["insisted"]["emailsNeeded"] == 1404
    assert plan["expectedFromList"] == 7


def test_a_cash_offer_does_not_fall_back_to_the_seed_cost():
    plan = _planner().plan_for_fields(
        {"budget": "$1,000", "offers": ["paid"], "compensation": "product only"},
        budget_usd=1000,
        mailboxes=1,
    )
    assert plan["feeRequired"] is False
    assert plan["feeHypothesized"] is True
    assert plan["costPerCreator"] == _planner().hypothesized_cash_fee()
    assert plan["costPerCreator"] == 150
    assert plan["costPerCreator"] % 50 == 0
    assert plan["costPerCreator"] != _planner().SEED_COST_USD
    assert plan["recommended"]["goal"] == 6
    assert any("가설" in line for line in plan["lines"])
    priced = _planner().plan_for_fields(
        {"budget": "$1,000", "offers": ["paid", "ad_creative"], "compensation": "$250"},
        budget_usd=1000,
        mailboxes=1,
    )
    assert priced["feeRequired"] is False
    assert priced["costBasis"] == "fee"
    assert priced["recommended"]["goal"] == 4
    assert priced["tierHint"] == "paid"


def test_affiliate_without_a_sample_does_not_divide_the_budget():
    plan = _planner().plan_for_fields(
        {"budget": "$1,000", "offers": ["affiliate"], "product_shipping": "no"},
        budget_usd=1000,
    )
    assert plan["costBasis"] == "named"
    assert plan["recommended"] is None
    named = _planner().plan_for_fields(
        {
            "budget": "$1,000",
            "offers": ["affiliate"],
            "product_shipping": "no",
            "creator_count": "12",
        },
        budget_usd=1000,
    )
    assert named["goalBasis"] == "named"
    assert named["recommended"]["goal"] == 12


def test_affiliate_with_a_sample_prices_the_sample_not_a_fee():
    plan = _planner().plan_for_fields(
        {"budget": "$1,000", "offers": ["affiliate"]},
        budget_usd=1000,
    )
    assert plan["costBasis"] == "sample"
    assert plan["recommended"]["goal"] == 33
    assert "샘플" in " ".join(plan["lines"])
