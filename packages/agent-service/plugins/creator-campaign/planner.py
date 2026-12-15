"""Realistic plan from a budget.

One function, no LLM. The headcount comes first and everything else is
back-tracked from it: sends are ``ceil(goal / acceptance)`` and days are those
sends over the daily cap. The people already chosen are a different number —
emailing them yields ``floor(n * acceptance)``, not the goal.

Every creator costs something, so the budget always produces a headcount: the
cash fee when there is one, otherwise the gift and its postage
(``SEED_COST_USD`` when the brief does not price them). ``recommended`` is the
tightest of the budget, inventory and timeline caps, and ``goalBasis`` names
which one it was. A missing mailbox removes the timeline cap and the schedule,
not the goal. ``insisted`` is the headcount the brand named, scored even when
it does not fit.
"""

from __future__ import annotations

import importlib.util
import math
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

# Delivery 95% × reply 25% × accept 30%. One rate for the proposal and the card.
ACCEPTANCE = 0.95 * 0.25 * 0.30
#: Mirrors DAILY_SEND_LIMIT: the brand's cap, not each mailbox's.
DAILY_CAP = 30
#: What one seeded creator costs when the brief names no cash fee — the gift
#: plus shipping, averaged, as we plan it internally. Seeding is not free, so
#: this is what turns a budget into a headcount. Without it a gifted brief has
#: no cap, no goal, and the card ends up calling the search result the target.
SEED_COST_USD = 30.0
#: Hubfluence, "TikTok Influencer Rates 2026": a branded TikTok is $10–$20
#: per 1,000 followers, and a micro (10k–100k) is $10–$15. Paid search opens
#: at 10k, so the hypothesis is that floor times the midpoint of the micro rate.
#: https://www.hubfluence.io/tiktok-influencer-rates
TIKTOK_USD_PER_THOUSAND = 12.5
PAID_TIER_FOLLOWERS = 10_000
#: The card never shows $125. Half rounds up, so $125 becomes $150.
FEE_STEP_USD = 50


def hypothesized_cash_fee(followers: float = PAID_TIER_FOLLOWERS) -> float:
    """Cash for one TikTok.

    ``(followers / 1,000) × dollars per thousand``, then the nearest $50.
    Missing followers use the paid-search floor (10k → $150). Not the $30
    seed cost, and not the campaign budget.
    """
    count = float(followers) if followers and followers > 0 else PAID_TIER_FOLLOWERS
    raw = count / 1000 * TIKTOK_USD_PER_THOUSAND
    stepped = math.floor(raw / FEE_STEP_USD + 0.5) * FEE_STEP_USD
    return max(FEE_STEP_USD, stepped)


def fee_matches_budget(fee: float, budget: float) -> bool:
    """A dollar amount equal to the campaign budget is the budget, not a fee."""
    return fee > 0 and budget > 0 and abs(fee - budget) < 0.51
#: How much longer than the send plan the candidate list is allowed to run.
#: The campaign only ever sends ``emailsNeeded``, so a list of exactly that
#: size leaves no room: every person cut has to be replaced by another search.
#: Twice the sends is the headroom to cut from, and anything past it is review
#: work that can never become an email.
LONG_LIST_MULTIPLE = 2

_COUNT = re.compile(r"\d+")
# Numbers in a free-text creator_count that name something other than a
# headcount — the send capacity, the schedule, the budget. "paced across 2
# mailboxes" must not be read as "2 creators". Stripped before the count is
# pulled, in both English (number → unit) and Korean (unit → number) order.
_NOT_HEADCOUNT = re.compile(
    r"\d+\s*-?\s*(?:mailboxes?|inboxes?|days?|weeks?|months?|hours?|years?|dollars?|cents?|percent|usd|krw)\b"
    r"|\d+\s*(?:일|주|개월|달|시간|년|달러|원|퍼센트|%)"
    r"|(?:메일함|받은편지함)\s*\d+\s*개?",
    re.IGNORECASE,
)
# A hyphen is how a duration is usually written ("4-week window", "2-day
# turnaround"), so it counts as the separator between the number and the unit.
_WEEKS = re.compile(r"(\d+)\s*-?\s*(?:주|weeks?)", re.IGNORECASE)
_DAYS = re.compile(r"(\d+)\s*-?\s*(?:일|days?)", re.IGNORECASE)
_FEE = re.compile(r"\$\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*달러")
_GIFT = re.compile(r"gift|증정|무상|시딩", re.IGNORECASE)
_OUTSIDE = re.compile(
    r"excluding product|제품.{0,16}예산 밖|예산에 포함하지|예산 밖|제외",
    re.IGNORECASE,
)


def parse_creator_count(raw: Any) -> Optional[int]:
    """Largest whole number in a count phrase. 'Up to 100' and '5-6명' → 100 and 6."""
    if isinstance(raw, bool) or raw is None:
        return None
    if isinstance(raw, (int, float)) and raw > 0:
        return int(raw)
    text = _NOT_HEADCOUNT.sub(" ", str(raw))
    nums = [int(n) for n in _COUNT.findall(text)]
    return max(nums) if nums else None


def parse_timeline_days(raw: Any) -> Optional[int]:
    """Weeks or days when the text states them. Rolling / unparsed → None."""
    if raw is None:
        return None
    text = str(raw)
    weeks = _WEEKS.search(text)
    if weeks:
        return int(weeks.group(1)) * 7
    days = _DAYS.search(text)
    if days:
        return int(days.group(1))
    return None


def parse_budget_usd(raw: Any) -> Optional[float]:
    """First number in a budget phrase. '$1,000 USD excluding product' → 1000."""
    if isinstance(raw, bool) or raw is None:
        return None
    if isinstance(raw, (int, float)):
        return float(raw) if raw > 0 else None
    match = re.search(r"(\d[\d,]*(?:\.\d+)?)", str(raw))
    if not match:
        return None
    value = float(match.group(1).replace(",", ""))
    return value if value > 0 else None


def parse_fee(raw: Any) -> float:
    """Cash per creator. Gifted copy with no dollar amount is 0."""
    if isinstance(raw, (int, float)) and not isinstance(raw, bool):
        return float(raw) if raw > 0 else 0.0
    if not raw:
        return 0.0
    match = _FEE.search(str(raw).replace(",", ""))
    if not match:
        return 0.0
    return float(match.group(1) or match.group(2))


def product_outside_budget(fields: Dict[str, Any]) -> bool:
    blob = " ".join(str(fields.get(key) or "") for key in ("budget", "notes", "compensation"))
    return _OUTSIDE.search(blob) is not None


def _offer_module():
    """Sibling ``plays.py``. Loaded by path so this module stays importable alone."""
    name = "creator_campaign_plays"
    if name in sys.modules:
        return sys.modules[name]
    path = Path(__file__).resolve().parent / "plays.py"
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


def offer_plan(fields: Dict[str, Any]) -> Optional[Tuple[str, str]]:
    """``(cost_basis, tier_hint)`` when ``offers`` resolves, else None.

    Affiliate-only prices a sample unless the brief has turned shipping off.
    Then the budget does not buy a headcount (``named``).
    """
    raw = fields.get("offers")
    if raw in (None, "", [], ()):
        return None
    resolved, status = _offer_module().resolve_offers(raw)
    if status != "ok" or resolved is None:
        return None
    basis = resolved.cost_basis
    if basis == "sample":
        shipping = str(fields.get("product_shipping") or "").strip().lower()
        if shipping in {"no", "none", "false", "n/a", "없음", "아니오", "안 함", "안함", "미발송"}:
            basis = "named"
    return basis, resolved.tier_hint


def uses_realistic_plan(fields: Dict[str, Any]) -> bool:
    """Seeding, a stated fee, a stated headcount, or a chosen offer.

    A bare budget keeps the old tier math.
    """
    if offer_plan(fields) is not None:
        return True
    if str(fields.get("playbook") or "") == "product_seeding":
        return True
    compensation = str(fields.get("compensation") or "")
    if parse_fee(compensation) > 0:
        return True
    if parse_creator_count(fields.get("creator_count")):
        return True
    if _GIFT.search(compensation):
        return True
    return False


def cost_per_creator(fee_per_creator: float, product_ship: Optional[float]) -> float:
    """What one creator costs this campaign.

    A cash fee when there is one, the real product+shipping when the brief
    states it, otherwise the seeding default. Always positive, so a budget
    always yields a headcount.
    """
    if fee_per_creator > 0:
        return float(fee_per_creator)
    if product_ship is not None and product_ship > 0:
        return float(product_ship)
    return SEED_COST_USD


def score_goal(
    goal: int,
    *,
    budget_usd: float,
    cost_per_creator: float,
    mailboxes: int,
    daily_cap: int,
    timeline_days: Optional[int],
    inventory: Optional[int],
) -> Dict[str, Any]:
    emails = math.ceil(goal / ACCEPTANCE) if goal > 0 else 0
    # The cap belongs to the brand, not to each mailbox: more mailboxes spread
    # the same number of sends, so they buy deliverability, not speed. With no
    # mailbox at all nothing goes out and there is no schedule to give.
    per_day = daily_cap if mailboxes > 0 else 0
    days = math.ceil(emails / per_day) if per_day > 0 and emails > 0 else None
    cash = round(goal * cost_per_creator, 2)
    if timeline_days is None or days is None:
        fits_timeline: Optional[bool] = None
    else:
        fits_timeline = days <= timeline_days
    return {
        "goal": goal,
        "emailsNeeded": emails,
        "businessDays": days,
        "cashUsd": cash,
        "cashFits": cash <= budget_usd + 1e-9,
        "inventoryFits": inventory is None or goal <= inventory,
        "fitsTimeline": fits_timeline,
    }


def recommend_goal(
    *,
    budget_usd: float,
    cost_per_creator: float,
    mailboxes: int,
    daily_cap: int,
    timeline_days: Optional[int],
    inventory: Optional[int],
    insisted_goal: Optional[int],
) -> Optional[Tuple[int, str]]:
    """The headcount to plan for, and which limit set it.

    Every campaign costs something per creator — a fee, or the gift and its
    postage — so the budget always caps the headcount and there is always a
    goal to back-track from. A mailbox is only needed for the timeline cap and
    for the schedule; without one the goal still stands and the days go absent.
    """
    caps: List[Tuple[int, str]] = []
    if budget_usd > 0 and cost_per_creator > 0:
        caps.append((int(budget_usd // cost_per_creator), "budget"))
    if inventory is not None:
        caps.append((int(inventory), "inventory"))
    if timeline_days is not None and mailboxes > 0:
        # Same per-day figure ``score_goal`` schedules with. Multiplying by the
        # mailbox count let two mailboxes raise the headcount the window allows
        # while the send duration stayed put.
        caps.append((int(timeline_days * daily_cap * ACCEPTANCE), "timeline"))
    if not caps and insisted_goal:
        caps.append((int(insisted_goal), "named"))
    if not caps:
        return None
    goal, basis = min(caps, key=lambda cap: cap[0])
    return (goal, basis) if goal >= 1 else None


def pursued_point(
    recommended: Optional[Dict[str, Any]], insisted: Optional[Dict[str, Any]]
) -> Optional[Dict[str, Any]]:
    """The headcount the plan actually schedules.

    A named count that does not fit stays on ``insisted``; the plan follows the
    recommendation so the headline and the send duration describe one campaign.
    """
    if recommended and insisted and recommended["goal"] != insisted["goal"]:
        return recommended
    return insisted or recommended


def build_plan(
    *,
    budget_usd: float,
    fee_per_creator: float = 0,
    product_cost_usd: Optional[float] = None,
    shipping_usd: Optional[float] = None,
    product_outside_budget: bool = False,
    inventory: Optional[int] = None,
    timeline_days: Optional[int] = None,
    mailboxes: int = 0,
    daily_cap: int = DAILY_CAP,
    insisted_goal: Optional[int] = None,
    selected_with_email: Optional[int] = None,
    cost_basis: str = "seed",
) -> Dict[str, Any]:
    known_cost = product_cost_usd is not None or shipping_usd is not None
    per_creator = None
    if known_cost:
        per_creator = round((product_cost_usd or 0) + (shipping_usd or 0), 2)
    fee_hypothesized = False
    if cost_basis == "fee" and fee_per_creator <= 0:
        fee_per_creator = hypothesized_cash_fee()
        fee_hypothesized = True
    if cost_basis == "named":
        unit_cost = 0.0
    elif cost_basis == "fee":
        unit_cost = float(fee_per_creator)
    else:
        unit_cost = cost_per_creator(fee_per_creator, per_creator)
    if cost_basis == "named" and not insisted_goal:
        plan = {
            "acceptance": ACCEPTANCE,
            "budgetUsd": budget_usd,
            "feePerCreator": fee_per_creator,
            "costPerCreator": 0,
            "costBasis": "named",
            "feeRequired": False,
            "productOutsideBudget": product_outside_budget,
            "productCostKnown": known_cost and per_creator is not None,
            "mailboxes": mailboxes,
            "recommended": None,
            "insisted": None,
            "goalBasis": "named",
            "breaks": [],
            "lines": [
                "샘플이 없으면 예산으로 인원이 나오지 않습니다. "
                "커미션은 예산에서 빠지지 않습니다. 가설 인원을 insisted_goal로 넘겨 다시 호출하세요."
            ],
        }
        return plan
    recommendation = recommend_goal(
        budget_usd=0 if cost_basis == "named" else budget_usd,
        cost_per_creator=unit_cost if cost_basis != "named" else 0,
        mailboxes=mailboxes,
        daily_cap=daily_cap,
        timeline_days=timeline_days,
        inventory=inventory,
        insisted_goal=insisted_goal,
    )
    if cost_basis == "named" and insisted_goal:
        recommendation = (int(insisted_goal), "named")
    kwargs = dict(
        budget_usd=budget_usd,
        cost_per_creator=unit_cost,
        mailboxes=mailboxes,
        daily_cap=daily_cap,
        timeline_days=timeline_days,
        inventory=inventory,
    )
    recommended = score_goal(recommendation[0], **kwargs) if recommendation else None
    insisted = score_goal(int(insisted_goal), **kwargs) if insisted_goal else None
    goal_basis = recommendation[1] if recommendation else ("named" if insisted else None)
    # Only ``emailsNeeded`` of the list ever get written to, so the surplus
    # cannot produce partners. Counting the whole list turned a 2,000-name
    # board into "142 expected" against a goal of 33.
    pursued = pursued_point(recommended, insisted)
    if selected_with_email is None:
        expected = None
    elif pursued:
        expected = math.floor(min(selected_with_email, pursued["emailsNeeded"]) * ACCEPTANCE)
    else:
        expected = math.floor(selected_with_email * ACCEPTANCE)
    breaks: List[str] = []
    if insisted:
        if not insisted["cashFits"]:
            breaks.append("cash")
        if not insisted["inventoryFits"]:
            breaks.append("inventory")
        if insisted["fitsTimeline"] is False:
            breaks.append("timeline")
    plan = {
        "acceptance": ACCEPTANCE,
        "budgetUsd": budget_usd,
        "feePerCreator": fee_per_creator,
        "costPerCreator": unit_cost,
        "costBasis": cost_basis,
        "feeRequired": False,
        "feeHypothesized": fee_hypothesized,
        "productOutsideBudget": product_outside_budget,
        "productCostKnown": known_cost and per_creator is not None,
        "productShipPerCreator": per_creator,
        "mailboxes": mailboxes,
        "dailyCap": daily_cap,
        "timelineDays": timeline_days,
        "recommended": recommended,
        "insisted": insisted,
        "goalBasis": goal_basis,
        "listEmails": selected_with_email,
        "expectedFromList": expected,
        "breaks": breaks,
    }
    plan["lines"] = lines(plan)
    if "timeline" in breaks:
        plan["choices"] = [
            "Cut the headcount to the recommendation",
            "Stretch the timeline",
            "Connect another mailbox",
        ]
    return plan


def lines(plan: Dict[str, Any]) -> List[str]:
    """What the proposal and the card both say. Consequences, not the rate table."""
    out: List[str] = []
    recommended = plan.get("recommended")
    insisted = plan.get("insisted")
    if recommended and insisted and recommended["goal"] != insisted["goal"]:
        out.append(f"기간과 예산 안에서는 {recommended['goal']}명이 맞습니다.")
    goal = insisted or recommended
    if goal and goal["emailsNeeded"]:
        emails = f"{goal['emailsNeeded']:,}"
        if goal["businessDays"]:
            out.append(
                f"{goal['goal']}명을 기대하려면 약 {emails}통이고, "
                f"메일함 {plan['mailboxes']}개면 약 {goal['businessDays']}영업일입니다."
            )
        else:
            out.append(
                f"{goal['goal']}명을 기대하려면 약 {emails}통입니다. "
                "영업일은 메일함을 연결한 뒤에 계산됩니다."
            )
    listed = plan.get("listEmails")
    if listed is not None and goal:
        expected = plan.get("expectedFromList") or 0
        # The point the plan schedules, which is what ``expectedFromList``
        # counted, so the sentence and the number cannot disagree.
        scheduled = pursued_point(plan.get("recommended"), plan.get("insisted"))
        sends = scheduled["emailsNeeded"] if scheduled else goal["emailsNeeded"]
        sendable = min(listed, sends)
        gap = max(0, goal["goal"] - expected)
        sentence = f"리스트 {listed}명 중 {sendable}명에게 보내면 약 {expected}명이 수락합니다."
        if gap:
            sentence += f" 목표보다 약 {gap}명이 비게 됩니다."
        out.append(sentence)
    unit = float(plan.get("costPerCreator") or 0)
    basis = plan.get("costBasis") or "seed"
    if plan.get("feeHypothesized") and unit > 0:
        out.append(
            f"1인 사례비는 가설 ${unit:,.0f}입니다. 카드에서 고칩니다."
        )
    if basis == "named":
        out.append("커미션은 예산에서 빠지지 않습니다.")
    elif plan.get("feePerCreator", 0) <= 0 and plan.get("budgetUsd") and basis != "fee":
        affordable = int(plan["budgetUsd"] // unit) if unit > 0 else 0
        kind = "샘플" if basis == "sample" else "시딩"
        out.append(
            f"사례비는 없습니다. {kind} 1인당 제품·배송을 ${unit:,.0f}로 잡아, "
            f"${plan['budgetUsd']:,.0f}이면 {affordable}명분입니다."
        )
    if goal and not goal["cashFits"]:
        out.append(
            f"{goal['goal']}명은 1인당 ${unit:,.0f}라 "
            f"${plan['budgetUsd']:,.0f} 안에 들어가지 않습니다."
        )
    return out


def plan_for_fields(
    fields: Dict[str, Any],
    *,
    budget_usd: float,
    mailboxes: int = 0,
    daily_cap: int = DAILY_CAP,
    selected_with_email: Optional[int] = None,
) -> Optional[Dict[str, Any]]:
    """None when this brief still uses the tier table (no fee, no count, not seeding, no offer)."""
    if not isinstance(fields, dict) or not uses_realistic_plan(fields):
        return None
    shaped = offer_plan(fields)
    compensation = fields.get("compensation")
    cost = fields.get("product_cost")
    shipping = fields.get("shipping_cost")
    fee = parse_fee(compensation)
    if fee_matches_budget(fee, float(budget_usd)):
        fee = 0
    plan = build_plan(
        budget_usd=float(budget_usd),
        fee_per_creator=fee,
        product_cost_usd=float(cost) if isinstance(cost, (int, float)) else None,
        shipping_usd=float(shipping) if isinstance(shipping, (int, float)) else None,
        product_outside_budget=product_outside_budget(fields),
        inventory=parse_creator_count(fields.get("inventory")),
        timeline_days=parse_timeline_days(fields.get("timeline")),
        mailboxes=mailboxes,
        daily_cap=daily_cap,
        insisted_goal=parse_creator_count(fields.get("creator_count")),
        selected_with_email=selected_with_email,
        cost_basis=shaped[0] if shaped else "seed",
    )
    if shaped and isinstance(plan, dict):
        plan["tierHint"] = shaped[1]
    return plan
