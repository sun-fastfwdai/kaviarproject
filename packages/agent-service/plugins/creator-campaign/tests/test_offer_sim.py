"""Plan simulation for paid+affiliate and affiliate-only, on the real planner.

No fixture numbers. Each row is budget × offer × what the brief already says,
and the assertions are the headcount, the unit, and whether chat would be
asked for a fee (it must not).
"""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

PLUGIN_DIR = Path(__file__).resolve().parent.parent


def _load(name: str, filename: str):
    if name in sys.modules:
        return sys.modules[name]
    spec = importlib.util.spec_from_file_location(name, PLUGIN_DIR / filename)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


def _planner():
    return _load("offer_sim_planner", "planner.py")


def _plays():
    return _load("offer_sim_plays", "plays.py")


BUDGETS = (500, 1_000, 2_000, 10_000)


def test_paid_plus_affiliate_fills_150_and_never_asks():
    p = _planner()
    plays = _plays()
    resolved, status = plays.resolve_offers(["paid", "affiliate"])
    assert status == "ok"
    assert resolved.play.playbook == "paid_collab_call"
    assert resolved.cost_basis == "fee"
    assert resolved.tier_hint == "paid"
    assert resolved.call is True
    assert "15%" in resolved.play.defaults["commission_rate"]

    fee = p.hypothesized_cash_fee()
    assert fee == 150
    assert fee % 50 == 0

    for budget in BUDGETS:
        plan = p.plan_for_fields(
            {"budget": budget, "offers": ["paid", "affiliate"], "compensation": "product + commission"},
            budget_usd=budget,
            mailboxes=2,
        )
        assert plan["feeRequired"] is False
        assert plan["feeHypothesized"] is True
        assert plan["costBasis"] == "fee"
        assert plan["costPerCreator"] == 150
        assert plan["tierHint"] == "paid"
        assert plan["recommended"]["goal"] == budget // 150
        assert plan["recommended"]["cashUsd"] == (budget // 150) * 150
        assert all("제안" not in line and "물어" not in line for line in plan["lines"])
        assert any("가설 $150" in line for line in plan["lines"])


def test_a_fee_equal_to_the_budget_is_not_a_fee():
    p = _planner()
    plan = p.plan_for_fields(
        {"offers": ["paid", "affiliate"], "compensation": "$1,000 cash + 20% commission"},
        budget_usd=1000,
        mailboxes=1,
    )
    assert p.fee_matches_budget(1000, 1000)
    assert plan["feeHypothesized"] is True
    assert plan["costPerCreator"] == 150
    assert plan["recommended"]["goal"] == 6


def test_paid_plus_affiliate_keeps_a_stated_fee():
    p = _planner()
    plan = p.plan_for_fields(
        {
            "budget": "$2,000",
            "offers": ["paid", "affiliate"],
            "compensation": "$400 + product + 15% commission",
        },
        budget_usd=2000,
        mailboxes=1,
    )
    assert plan["feeHypothesized"] is False
    assert plan["costPerCreator"] == 400
    assert plan["recommended"]["goal"] == 5
    assert not any("가설" in line for line in plan["lines"])


def test_affiliate_only_prices_a_sample_and_not_a_fee():
    p = _planner()
    plays = _plays()
    resolved, status = plays.resolve_offers(["affiliate"])
    assert status == "ok"
    assert resolved.play.playbook == "affiliate"
    assert resolved.cost_basis == "sample"
    assert resolved.call is False
    assert resolved.play.defaults["compensation"] == "샘플 + 커미션"

    for budget in BUDGETS:
        plan = p.plan_for_fields(
            {
                "budget": budget,
                "offers": ["affiliate"],
                "compensation": "샘플 + 커미션",
                "product_shipping": "yes",
            },
            budget_usd=budget,
            mailboxes=1,
        )
        assert plan["feeHypothesized"] is False
        assert plan["feePerCreator"] == 0
        assert plan["costBasis"] == "sample"
        assert plan["costPerCreator"] == p.SEED_COST_USD
        assert plan["tierHint"] == "open"
        assert plan["recommended"]["goal"] == int(budget // p.SEED_COST_USD)
        assert not any("가설 $" in line for line in plan["lines"])


def test_affiliate_without_a_sample_does_not_invent_a_headcount():
    p = _planner()
    plan = p.plan_for_fields(
        {
            "budget": "$2,000",
            "offers": ["affiliate"],
            "compensation": "15% commission, no sample",
            "product_shipping": "no",
        },
        budget_usd=2000,
    )
    assert plan["costBasis"] == "named"
    assert plan["recommended"] is None
    assert plan["costPerCreator"] == 0
    assert any("인원이 나오지 않습니다" in line for line in plan["lines"])


def test_edges_round_only_the_missing_fee():
    """A stated fee stays as written. Only the empty one snaps to $50."""
    p = _planner()
    stated = {
        "$175 + product": (175, 11),
        "$400": (400, 5),
        "$1,200 + 15%": (1200, 1),
        "$149": (149, 13),
    }
    for text, (fee, goal) in stated.items():
        plan = p.plan_for_fields(
            {"offers": ["paid", "affiliate"], "compensation": text},
            budget_usd=2000,
            mailboxes=1,
        )
        assert plan["feeHypothesized"] is False, text
        assert plan["costPerCreator"] == fee, text
        assert plan["recommended"]["goal"] == goal, text

    for text in ("", "product only", "샘플 + 커미션", None):
        plan = p.plan_for_fields(
            {"offers": ["paid"], "compensation": text},
            budget_usd=2000,
        )
        assert plan["feeHypothesized"] is True, text
        assert plan["costPerCreator"] == 150, text


def test_budget_edges_for_the_150_fee():
    p = _planner()
    cases = {
        149: None,  # one creator does not fit
        150: 1,
        151: 1,
        299: 1,
        300: 2,
        999: 6,
        1000: 6,
        2000: 13,
        10000: 66,
    }
    for budget, goal in cases.items():
        plan = p.plan_for_fields(
            {"offers": ["paid", "affiliate"], "compensation": "product + commission"},
            budget_usd=budget,
            mailboxes=4,
        )
        got = None if plan["recommended"] is None else plan["recommended"]["goal"]
        assert got == goal, budget
        assert plan["mailboxes"] == 4


def test_inventory_and_timeline_can_cut_the_paid_roster():
    p = _planner()
    tight = p.plan_for_fields(
        {
            "offers": ["paid", "affiliate"],
            "compensation": "product + commission",
            "inventory": "4개",
        },
        budget_usd=2000,
        mailboxes=2,
    )
    assert tight["recommended"]["goal"] == 4
    assert tight["goalBasis"] == "inventory"

    # One day at 30 sends, acceptance 0.07125, fits 2 people. The budget fits 13.
    paced = p.plan_for_fields(
        {
            "offers": ["paid", "affiliate"],
            "compensation": "product + commission",
            "timeline": "1 day",
        },
        budget_usd=2000,
        mailboxes=2,
    )
    assert paced["goalBasis"] == "timeline"
    assert paced["recommended"]["goal"] == 2

    # No mailbox: the timeline does not shrink the roster.
    unsent = p.plan_for_fields(
        {
            "offers": ["paid", "affiliate"],
            "compensation": "product + commission",
            "timeline": "1 day",
        },
        budget_usd=2000,
        mailboxes=0,
    )
    assert unsent["recommended"]["goal"] == 13
    assert unsent["recommended"]["businessDays"] is None


def test_a_named_headcount_that_does_not_fit_stays_a_break():
    p = _planner()
    plan = p.plan_for_fields(
        {
            "offers": ["paid", "affiliate"],
            "compensation": "$150 + product",
            "creator_count": "40명",
        },
        budget_usd=2000,
        mailboxes=1,
    )
    assert plan["recommended"]["goal"] == 13
    assert plan["insisted"]["goal"] == 40
    assert plan["insisted"]["cashFits"] is False
    assert "cash" in plan["breaks"]


def test_offer_matrix_playbook_and_cost():
    plays = _plays()
    p = _planner()
    rows = [
        (["paid"], "ok", "paid_collab_call", "fee", "paid", True),
        (["paid", "affiliate"], "ok", "paid_collab_call", "fee", "paid", True),
        (["affiliate"], "ok", "affiliate", "sample", "open", False),
        (["ad_creative"], "ok", "paid_direct", "fee", "open", False),
        (["paid", "ad_creative"], "ok", "paid_collab_call", "fee", "paid", True),
        (["gifted"], "ok", "product_seeding", "seed", "nano", False),
        (["gifted", "paid"], "exclusive", None, None, None, None),
        (["gifted", "affiliate"], "exclusive", None, None, None, None),
    ]
    for offers, status, playbook, basis, tier, call in rows:
        resolved, got = plays.resolve_offers(offers)
        assert got == status, offers
        if status != "ok":
            assert p.plan_for_fields({"offers": offers, "compensation": "x"}, budget_usd=2000) is None
            continue
        assert resolved.play.playbook == playbook, offers
        assert resolved.call is call, offers
        plan = p.plan_for_fields(
            {"offers": offers, "compensation": "product only", "product_shipping": "yes"},
            budget_usd=2000,
            mailboxes=1,
        )
        assert plan["costBasis"] == basis, offers
        assert plan["tierHint"] == tier, offers
        if basis == "fee":
            assert plan["costPerCreator"] == 150
            assert plan["feeHypothesized"] is True
        elif basis == "sample":
            assert plan["costPerCreator"] == 30
            assert plan["feePerCreator"] == 0
        elif basis == "seed":
            assert plan["costPerCreator"] == 30
            assert plan["feeHypothesized"] is False


def test_affiliate_with_a_stated_sample_cost_uses_that_cost():
    p = _planner()
    plan = p.plan_for_fields(
        {
            "budget": "$2,000",
            "offers": ["affiliate"],
            "compensation": "샘플 + 커미션",
            "product_cost": 20,
            "shipping_cost": 10,
        },
        budget_usd=2000,
    )
    assert plan["costBasis"] == "sample"
    assert plan["costPerCreator"] == 30
    assert plan["recommended"]["goal"] == 66
