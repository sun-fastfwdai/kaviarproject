"""Funnel rate model + pull-count math for creator sourcing.

The model answers "how many contactable creators do we need?" without a fixed
target: budget → affordable partners per tier (unit cost) → required
contactable creators (collab rate). Defaults live here; the persisted copy
(``sourcing_rate_models``) starts from :func:`default_rate_model` and is
updated over time via ``funnel_model_update`` as real rates are observed.

All math is pure and deterministic — tools call these functions, tests hit
them directly.
"""

from __future__ import annotations

import math
from typing import Any, Dict, List, Optional

TIERS: tuple[str, ...] = ("nano", "micro", "mid", "macro", "mega")

#: Conservative starting points. collabRate = P(contacted creator ends up
#: collaborating): nano ~10% falling to mega ~0.15%. emailRate = share of
#: discovered creators for whom enrichment finds an email. unitCostUsd =
#: average cost of one partnership in the tier.
_DEFAULT_TIERS: Dict[str, Dict[str, Any]] = {
    "nano": {"followers": [1_000, 10_000], "collabRate": 0.10, "emailRate": 0.55, "unitCostUsd": 100},
    "micro": {"followers": [10_000, 100_000], "collabRate": 0.04, "emailRate": 0.60, "unitCostUsd": 350},
    "mid": {"followers": [100_000, 500_000], "collabRate": 0.015, "emailRate": 0.65, "unitCostUsd": 1_500},
    "macro": {"followers": [500_000, 1_000_000], "collabRate": 0.005, "emailRate": 0.65, "unitCostUsd": 5_000},
    "mega": {"followers": [1_000_000, 50_000_000], "collabRate": 0.0015, "emailRate": 0.70, "unitCostUsd": 20_000},
}

#: Seeding trades product for a post, so it runs on the smallest accounts: the
#: nano tier, and with no follower floor. The tier table starts nano at 1,000
#: because that is where a *paid* nano partnership starts; a creator with 300
#: followers will still happily take a gift, and they accept at a far higher
#: rate. The ceiling stays the nano/micro boundary.
SEED_TIER = "nano"
SEED_FOLLOWER_BAND: tuple[int, int] = (0, 10_000)

#: Share of a lookalike batch expected to be new (not already seen).
DEFAULT_UNIQUE_RATE = 0.7

#: Seed pool thresholds, all counted in *likes on the seed lane*.
#: ``MIN`` unlocks lookalike, ``TARGET`` is when the CM stops pushing for more
#: likes, ``MAX`` is the hard cap where the web UI blocks further likes. TARGET
#: is a suggestion — the user may keep swiping up to MAX to widen the seeds.
MIN_SEED_POOL = 1
SEED_POOL_TARGET = 5
SEED_POOL_MAX = 20
#: One lookalike round adds exactly this many candidates, split across every
#: liked seed. "20 more" is a button, not a computed pull count.
LOOKALIKE_BATCH = 20
#: Highest tier needs the budget to cover at least this many partners.
MIN_PARTNERS_FOR_TIER = 3


def default_rate_model() -> Dict[str, Any]:
    return {
        "tiers": {t: dict(_DEFAULT_TIERS[t]) for t in TIERS},
        "uniqueRate": DEFAULT_UNIQUE_RATE,
        "note": "default seed model",
        "updatedAt": None,
    }


def validate_model_patch(
    tier: Optional[str],
    rates: Optional[Dict[str, Any]],
    unique_rate: Optional[float],
) -> Optional[str]:
    """Return an error string if the update is invalid, else None."""
    if tier is not None and tier not in TIERS:
        return f"unknown tier '{tier}' (valid: {', '.join(TIERS)})"
    if rates:
        for key, value in rates.items():
            if key in ("collabRate", "emailRate"):
                if not isinstance(value, (int, float)) or not (0 < float(value) <= 1):
                    return f"{key} must be in (0, 1], got {value!r}"
            elif key == "unitCostUsd":
                if not isinstance(value, (int, float)) or float(value) <= 0:
                    return f"unitCostUsd must be > 0, got {value!r}"
            elif key == "followers":
                if (
                    not isinstance(value, (list, tuple))
                    or len(value) != 2
                    or not all(isinstance(v, (int, float)) and v >= 0 for v in value)
                    or value[0] >= value[1]
                ):
                    return f"followers must be [min, max] with min < max, got {value!r}"
            else:
                return f"unknown rate field '{key}' (valid: collabRate, emailRate, unitCostUsd, followers)"
    if unique_rate is not None and not (0 < float(unique_rate) <= 1):
        return f"uniqueRate must be in (0, 1], got {unique_rate!r}"
    return None


def apply_model_patch(
    model: Dict[str, Any],
    *,
    tier: Optional[str] = None,
    rates: Optional[Dict[str, Any]] = None,
    unique_rate: Optional[float] = None,
    note: str = "",
) -> Dict[str, Any]:
    out = {
        "tiers": {t: dict(v) for t, v in model["tiers"].items()},
        "uniqueRate": model.get("uniqueRate", DEFAULT_UNIQUE_RATE),
        "note": note or model.get("note", ""),
        "updatedAt": model.get("updatedAt"),
    }
    if tier and rates:
        out["tiers"][tier].update(rates)
    if unique_rate is not None:
        out["uniqueRate"] = float(unique_rate)
    return out


def pick_tier(budget_usd: float, model: Dict[str, Any]) -> str:
    """Highest tier the budget can afford at least MIN_PARTNERS_FOR_TIER partners;
    nano when even that fails (small budgets still source nano creators)."""
    best = "nano"
    for tier in TIERS:
        unit = float(model["tiers"][tier]["unitCostUsd"])
        if budget_usd / unit >= MIN_PARTNERS_FOR_TIER:
            best = tier
    return best


def plan_targets(budget_usd: float, model: Dict[str, Any], tier: Optional[str] = None) -> Dict[str, Any]:
    """budget → tier → partnersNeeded → targetCandidates, with the rationale
    the CM can quote verbatim.

    ``targetCandidates`` is how many creators must end up in the final
    candidate table — email availability is not part of this math.
    """
    chosen = tier if tier in TIERS else pick_tier(budget_usd, model)
    spec = model["tiers"][chosen]
    unit = float(spec["unitCostUsd"])
    collab = float(spec["collabRate"])
    partners = max(1, int(budget_usd // unit))
    target = math.ceil(partners / collab)
    return {
        "tier": chosen,
        "unitCostUsd": unit,
        "collabRate": collab,
        "partnersNeeded": partners,
        "targetCandidates": target,
        "rationale": (
            f"budget ${budget_usd:,.0f} / ${unit:,.0f} per {chosen} partner ≈ {partners} partners; "
            f"at a {collab:.1%} collaboration rate we need ceil({partners}/{collab}) = {target} candidates"
        ),
    }


def split_per_seed(total: int, seeds: List[str]) -> List[Dict[str, Any]]:
    """Even split with the remainder given to the first seeds."""
    if not seeds or total <= 0:
        return []
    base, rem = divmod(total, len(seeds))
    return [
        {"handle": seed, "count": base + (1 if i < rem else 0)}
        for i, seed in enumerate(seeds)
        if base + (1 if i < rem else 0) > 0
    ]


def lookalike_allocation(seeds: List[str], *, batch: int = LOOKALIKE_BATCH, offset: int = 0) -> List[Dict[str, Any]]:
    """Split one ``batch`` across ``seeds``, at least 1 per seed we use.

    With 3 seeds and a batch of 20 that is 7/7/6. With more seeds than the
    batch size, only ``batch`` of them are used this round, starting at
    ``offset`` and wrapping — consecutive rounds rotate through every seed
    instead of always hitting the first 20.
    """
    if not seeds or batch <= 0:
        return []
    if len(seeds) > batch:
        start = offset % len(seeds)
        rotated = seeds[start:] + seeds[:start]
        seeds = rotated[:batch]
    return split_per_seed(batch, seeds)
