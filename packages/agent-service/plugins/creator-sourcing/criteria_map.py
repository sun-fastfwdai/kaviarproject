"""Final brief criteria → IC discovery filters, deterministically.

The CM never writes filters. It agrees *criteria* with the user (see
``creator-campaign/criteria.py``); once the brief is final this module turns
those params into filters. Every mapping step is recorded as a *decision*
the log and the report can replay: ``{criterion, label, display, platform,
keys, source}``.

Two kinds of criteria, handled differently:

- **base** — market, tier, audience, format … ANDed into one filter per
  platform (:func:`map_criteria`). Too small or too large a pool moves this
  along a fixed relax / tighten ladder.
- **axes** — profile keywords, content keywords, hashtags. ANDing all of
  them describes a single person; instead :func:`build_combos` spreads them
  into the Cartesian product, one keyword per axis per combination, and each
  combination is searched on its own. An empty combination is dropped, not
  relaxed.

Never relaxed: market (``location``), account type, the niche description
(``ai_search``), excluded accounts, engagement ≥1%, 90-day recency, 3-month
follower growth, Instagram audience credibility (``normal``), and the
internal hygiene keys.
"""

from __future__ import annotations

import copy
import itertools
import json
from typing import Any, Dict, List, Optional, Sequence, Tuple

import importlib.util
import sys
from pathlib import Path as _Path


def _load_criteria():
    name = "creator_campaign_criteria"
    if name in sys.modules:
        return sys.modules[name]
    path = _Path(__file__).resolve().parent.parent / "creator-campaign" / "criteria.py"
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    assert spec.loader is not None
    spec.loader.exec_module(mod)
    return mod


crit = _load_criteria()

PLATFORMS: Tuple[str, ...] = ("instagram", "tiktok")

#: pool-size window the probe steers toward (per platform).
MIN_POOL = 50
MAX_POOL = 5_000
MAX_PROBE_ROUNDS = 10

#: A combination needs at least this many creators to be worth searching.
MIN_COMBO_POOL = 10
#: Safety net on the Cartesian product. Every brief keyword is used, but 4 bio
#: × 4 content × 4 hashtags is already 64 combos ≈ 64 probe calls, so the
#: longest axis is trimmed until the product fits.
MAX_COMBOS = 32

#: Keys the relax ladder must never remove.
PROTECTED_KEYS = frozenset(
    {
        "location",
        "type",
        "exclude_private_profile",
        "ai_search",
        "exclude_handles",
        "engagement_percent",
        "last_post",
        "follower_growth",
    }
    | crit.INTERNAL_KEYS
)

#: Audience sub-keys the relax ladder may strip (credibility stays via locked floors).
_AUDIENCE_RELAXABLE = frozenset(
    {"location", "gender", "age", "language", "interests", "brands", "brand_categories"}
)

#: The three *discriminating* axes. ANDing every keyword of all three (the old
#: behaviour) describes one narrow creator and finds almost nobody; each axis
#: is instead spread across combinations, one keyword per axis per combo.
#: Ordered least → most valuable: when combos come back empty the first axis
#: here is dropped first.
_AXIS_PARAM = {"topics": "hashtags", "content_keywords": "keywords", "bio_keywords": "keywords"}
AXES: Tuple[Tuple[str, str], ...] = tuple((f, _AXIS_PARAM[f]) for f in crit.EXPLORATION_AXES)
AXIS_FIELDS = frozenset(crit.EXPLORATION_AXES)


#: Labels for pseudo-criteria that have no entry in the shared catalog.
_EXTRA_LABELS = {"internal": "기본 위생 필터", "locked": "고정 하한", "floor": "기본 성과 하한", "combo": "탐색 조합"}


def _dec(criterion: str, platform: str, keys: Sequence[str], display: str, source: str) -> Dict[str, Any]:
    spec = crit.CRITERIA_BY_FIELD.get(criterion)
    return {
        "criterion": criterion,
        "label": spec.label if spec else _EXTRA_LABELS.get(criterion, criterion),
        "display": display,
        "platform": platform,
        "keys": sorted(keys),
        "source": source,
    }


def map_criteria(
    criteria: Dict[str, Dict[str, Any]],
    *,
    platforms: Sequence[str],
    fallback_band: Optional[Tuple[int, int]] = None,
    feedback: Optional[Dict[str, Any]] = None,
    skip: Sequence[str] = (),
) -> Tuple[Dict[str, Dict[str, Any]], List[Dict[str, Any]]]:
    """Return ``(filters_by_platform, decisions)``.

    ``criteria`` is the brief's ``{name: {params, display, ...}}`` map.
    ``fallback_band`` (from the funnel model) only applies when the brief has
    no ``creator_tier``; the brief wins otherwise. ``feedback`` is the
    aggregated swipe pattern (``likedTags`` / ``passedTags`` /
    ``likedFollowerBand``) and is layered on top with ``source="feedback"``.
    ``skip`` leaves criteria out entirely — :func:`build_combos` passes the
    three discriminating axes so it can spread them across combinations.
    Locked floors (ER ≥1%, 90-day recency, 3-month growth, IG audience
    credibility) are always re-applied last.
    """
    feedback = feedback or {}
    skipped = frozenset(skip)
    out: Dict[str, Dict[str, Any]] = {}
    decisions: List[Dict[str, Any]] = []

    for platform in platforms:
        if platform not in PLATFORMS:
            continue
        filters: Dict[str, Any] = dict(crit.internal_defaults())
        decisions.append(_dec("internal", platform, list(filters), "기본 위생 필터", "internal"))

        for name in crit.CRITERIA_FIELDS:
            entry = criteria.get(name)
            if name in skipped or not isinstance(entry, dict) or "params" not in entry:
                continue
            params = entry["params"]
            mapped = crit.to_filters(name, params, platform)
            if not mapped:
                continue
            filters.update(mapped)
            decisions.append(
                _dec(name, platform, list(mapped), entry.get("display") or crit.render(name, params), "brief")
            )

        if "average_views_for_reels" not in filters and "average_views" not in filters:
            views = crit.reach_views_floor(criteria, fallback_band)
            key = "average_views_for_reels" if platform == "instagram" else "average_views"
            filters[key] = {"min": float(views)}
            decisions.append(
                _dec("reach", platform, [key], f"평균 조회 {crit._fmt_count(views)}+", "floor")
            )

        if "number_of_followers" not in filters and fallback_band:
            lo, hi = fallback_band
            filters["number_of_followers"] = {"min": int(lo), "max": int(hi)}
            decisions.append(
                _dec("creator_tier", platform, ["number_of_followers"], f"{lo:,}–{hi:,} (예산 기준 티어)", "funnel")
            )

        # -- swipe feedback overlay --
        liked_band = feedback.get("likedFollowerBand")
        if isinstance(liked_band, (list, tuple)) and len(liked_band) == 2 and liked_band[0] < liked_band[1]:
            filters["number_of_followers"] = {"min": int(liked_band[0]), "max": int(liked_band[1])}
            decisions.append(
                _dec(
                    "creator_tier", platform, ["number_of_followers"],
                    f"좋아요한 크리에이터 규모 {int(liked_band[0]):,}–{int(liked_band[1]):,}", "feedback",
                )
            )
        liked_tags = [t for t in (feedback.get("likedTags") or []) if isinstance(t, str) and t]
        # When the bio axis is spread across combos, liked tags become extra
        # combo values instead (build_combos) — ANDing them here would narrow
        # every combo at once.
        if liked_tags and "bio_keywords" not in skipped:
            merged = list(dict.fromkeys([*(filters.get("keywords_in_bio") or []), *liked_tags]))[:10]
            filters["keywords_in_bio"] = merged
            decisions.append(_dec("bio_keywords", platform, ["keywords_in_bio"], "좋아요 패턴: " + " · ".join(liked_tags), "feedback"))
        passed_tags = [t for t in (feedback.get("passedTags") or []) if isinstance(t, str) and t and t not in liked_tags]
        if passed_tags:
            merged = list(dict.fromkeys([*(filters.get("exclude_keywords_in_bio") or []), *passed_tags]))[:10]
            filters["exclude_keywords_in_bio"] = merged
            decisions.append(
                _dec("excluded_topics", platform, ["exclude_keywords_in_bio"], "패스 패턴: " + " · ".join(passed_tags), "feedback")
            )

        crit.apply_locked_floors(filters, platform)
        locked_keys = ["engagement_percent", "last_post", "follower_growth"]
        if platform == "instagram":
            locked_keys.append("audience")
        decisions.append(
            _dec(
                "locked",
                platform,
                locked_keys,
                f"ER≥{crit.LOCKED_ENGAGEMENT_MIN:g}% · 최근 {crit.LOCKED_LAST_POST}일 게시 · "
                f"3개월 성장 {crit.LOCKED_GROWTH['growth_percentage']}%+ · "
                f"오디언스 신뢰도 {crit.LOCKED_AUDIENCE_CREDIBILITY}",
                "locked",
            )
        )

        out[platform] = filters
    return out, decisions


# ---------------------------------------------------------------------------
# Relax / tighten ladder


def _drop(*keys: str):
    def step(filters: Dict[str, Any]) -> bool:
        changed = False
        for key in keys:
            if key in filters and key not in PROTECTED_KEYS:
                del filters[key]
                changed = True
        return changed

    return step


def _drop_audience_demographics(filters: Dict[str, Any]) -> bool:
    """Strip gender/age/geo/interests from audience; never touch credibility."""
    aud = filters.get("audience")
    if not isinstance(aud, dict):
        return False
    changed = False
    new_aud = dict(aud)
    for key in list(new_aud):
        if key in _AUDIENCE_RELAXABLE:
            del new_aud[key]
            changed = True
    if not changed:
        return False
    filters["audience"] = new_aud
    return True


def _widen_followers(filters: Dict[str, Any]) -> bool:
    rng = filters.get("number_of_followers")
    if not isinstance(rng, dict):
        return False
    lo = int(rng.get("min", 0))
    hi = int(rng.get("max", 0))
    new = {"min": max(1_000, lo // 2), "max": hi * 2 if hi else hi}
    if new == rng:
        return False
    filters["number_of_followers"] = new
    return True


def _narrow_followers(filters: Dict[str, Any]) -> bool:
    rng = filters.get("number_of_followers")
    if not isinstance(rng, dict):
        return False
    lo = int(rng.get("min", 0))
    hi = int(rng.get("max", 0))
    new_lo = max(lo, int(lo * 1.5)) if lo else 1_000
    if hi and new_lo >= hi:
        return False
    filters["number_of_followers"] = {"min": new_lo, "max": hi}
    return True


#: (label, fn) — applied in order until one changes the filter.
#: The three discriminating axes are NOT here: they are spread across
#: combinations by :func:`build_combos`, and a combo that finds nobody is
#: dropped rather than relaxed. This ladder only moves the *base* filter.
RELAX_STEPS: List[Tuple[str, Any]] = [
    ("평균 반응 하한 해제", _drop("average_views_for_reels", "average_views", "average_likes", "average_comments", "average_video_downloads")),
    ("오디언스 인구통계 해제", _drop_audience_demographics),
    ("게시 빈도·수익 조건 해제", _drop("income", "posting_frequency")),
    ("콘텐츠 형식 조건 해제", _drop("reels_percent", "has_videos", "does_live_streaming")),
    ("팔로워 범위 확대", _widen_followers),
]

TIGHTEN_STEPS: List[Tuple[str, Any]] = [
    ("팔로워 하한 상향", _narrow_followers),
]


def apply_step(
    filters: Dict[str, Any],
    steps: List[Tuple[str, Any]],
    start: int = 0,
    *,
    platform: str = "instagram",
) -> Tuple[Dict[str, Any], Optional[str], int]:
    """Apply the first step at index ≥ ``start`` that changes ``filters``.

    Returns ``(new_filters, label_or_None, next_index)``; ``label`` is None
    when no step could change anything (ladder exhausted). Locked floors are
    re-applied after every successful step so ER / credibility never drift.
    """
    i = start
    while i < len(steps):
        label, fn = steps[i]
        candidate = copy.deepcopy(filters)
        i += 1
        if fn(candidate):
            crit.apply_locked_floors(candidate, platform)
            return candidate, label, i
    return filters, None, i


# ---------------------------------------------------------------------------
# Filter combinations


def _axis_key(axis: str, platform: str) -> str:
    if axis == "topics":
        return "hashtags"
    if axis == "bio_keywords":
        return "keywords_in_bio"
    return "keywords_in_captions" if platform == "instagram" else "video_description"


def _axis_values(axis: str, param: str, criteria: Dict[str, Dict[str, Any]]) -> List[str]:
    entry = criteria.get(axis)
    params = entry.get("params") if isinstance(entry, dict) else None
    raw = (params or {}).get(param) or []
    out: List[str] = []
    for item in raw:
        text = str(item).strip().lstrip("#") if axis == "topics" else str(item).strip()
        if text and text not in out:
            out.append(text)
    return out


def _fit(values_by_axis: Dict[str, List[str]], max_combos: int) -> Tuple[Dict[str, List[str]], List[str]]:
    """Trim the longest axis until the Cartesian product fits ``max_combos``.

    Brief order is kept, so the keywords the user cared about most (written
    first) survive. Returns the trimmed map and the dropped values.
    """
    fitted = {a: list(v) for a, v in values_by_axis.items() if v}
    dropped: List[str] = []
    while fitted:
        size = 1
        for values in fitted.values():
            size *= len(values)
        if size <= max_combos:
            break
        longest = max(fitted, key=lambda a: len(fitted[a]))
        if len(fitted[longest]) <= 1:
            break
        dropped.append(fitted[longest].pop())
    return fitted, dropped


def axis_values(
    criteria: Dict[str, Dict[str, Any]],
    *,
    feedback: Optional[Dict[str, Any]] = None,
    drop_axes: Sequence[str] = (),
    max_combos: int = MAX_COMBOS,
) -> Tuple[Dict[str, List[str]], List[str]]:
    """Keywords per axis, trimmed to fit ``max_combos``.

    Everything the brief listed is used — no picking. Tags the user liked
    while swiping join the bio axis, so a liked pattern opens new combos
    instead of narrowing every existing one.
    """
    feedback = feedback or {}
    dropped_axes = frozenset(drop_axes)
    out: Dict[str, List[str]] = {}
    for axis, param in AXES:
        if axis in dropped_axes:
            continue
        values = _axis_values(axis, param, criteria)
        if axis == "bio_keywords":
            for tag in feedback.get("likedTags") or []:
                text = str(tag).strip()
                if text and text not in values:
                    values.append(text)
        if values:
            out[axis] = values
    return _fit(out, max_combos)


def expand_combos(
    base: Dict[str, Dict[str, Any]], values_by_axis: Dict[str, List[str]]
) -> List[Dict[str, Any]]:
    """Base filter × one keyword per axis → one searchable filter per combo.

    With no axis values this is just the base as a single combo, so callers
    never have to special-case a keyword-free brief.
    """
    axis_names = [a for a, _ in AXES if values_by_axis.get(a)]
    if not axis_names:
        return [
            {
                "key": "c1",
                "axes": {},
                "label": combo_label({}),
                "filters": {p: copy.deepcopy(f) for p, f in base.items()},
            }
        ]
    combos: List[Dict[str, Any]] = []
    products = itertools.product(*[values_by_axis[a] for a in axis_names])
    for index, picked in enumerate(products, start=1):
        axes = dict(zip(axis_names, picked))
        filters: Dict[str, Dict[str, Any]] = {}
        for platform, base_filters in base.items():
            one = copy.deepcopy(base_filters)
            for axis, value in axes.items():
                one[_axis_key(axis, platform)] = [value]
            crit.apply_locked_floors(one, platform)
            filters[platform] = one
        combos.append(
            {"key": f"c{index}", "axes": axes, "label": combo_label(axes), "filters": filters}
        )
    return combos


def build_combos(
    criteria: Dict[str, Dict[str, Any]],
    *,
    platforms: Sequence[str],
    fallback_band: Optional[Tuple[int, int]] = None,
    feedback: Optional[Dict[str, Any]] = None,
    drop_axes: Sequence[str] = (),
    max_combos: int = MAX_COMBOS,
) -> Tuple[Dict[str, Dict[str, Any]], List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Return ``(base_by_platform, combos, decisions)``.

    The base is every non-axis criterion, ANDed as usual. Each combo is that
    base plus exactly one bio keyword, one content keyword and one hashtag —
    the Cartesian product of everything the brief listed, so the space gets
    explored instead of collapsing into one over-narrow AND. Combos are not
    probed here; the caller owns the IC client.
    """
    base, decisions = map_criteria(
        criteria,
        platforms=platforms,
        fallback_band=fallback_band,
        feedback=feedback,
        skip=AXIS_FIELDS,
    )
    fitted, dropped = axis_values(
        criteria, feedback=feedback, drop_axes=drop_axes, max_combos=max_combos
    )
    if dropped:
        decisions.append(
            _dec("combo", "all", [], f"조합 수 상한({max_combos})으로 제외: " + " · ".join(dropped), "combo")
        )
    combos = expand_combos(base, fitted)
    if fitted:
        decisions.append(
            _dec(
                "combo",
                "all",
                [_axis_key(a, "instagram") for a in fitted],
                f"{len(combos)}개 조합 · " + " × ".join(f"{a}({len(v)})" for a, v in fitted.items()),
                "combo",
            )
        )
    return base, combos, decisions


def combo_label(axes: Dict[str, str]) -> str:
    """`founder × video × #AI` — what the user sees on the candidate card.

    Read in the order a person describes a creator: who they say they are,
    what they post, where they post it.
    """
    parts = [
        f"#{axes[axis]}" if axis == "topics" else axes[axis]
        for axis, _ in reversed(AXES)
        if axes.get(axis)
    ]
    return " × ".join(parts) or "기본 필터"


def _place_parts(name: str) -> List[str]:
    return [p.strip().lower() for p in name.split(",") if p.strip()]


def pick_location(name: str, candidates: Sequence[str]) -> Optional[str]:
    """The dictionary entry ``name`` means, or None.

    ``Los Angeles`` → ``Los Angeles, California, United States``. When a bare
    name fits several entries (``New York`` the city and the state), the one
    with the fewest parts wins: it is the wider place, and the market is OR, so
    widening never drops a creator the user asked for.
    """
    wanted = _place_parts(name)
    if not wanted:
        return None
    matches: List[Tuple[int, str]] = []
    for candidate in candidates:
        parts = _place_parts(candidate)
        if parts == wanted:
            return candidate
        if parts and parts[0] == wanted[0] and all(p in parts[1:] for p in wanted[1:]):
            matches.append((len(parts), candidate))
    return min(matches)[1] if matches else None


def canonical(filters_by_platform: Dict[str, Dict[str, Any]]) -> str:
    return json.dumps(filters_by_platform, sort_keys=True, ensure_ascii=False, default=str)


def is_identical(a: Optional[Dict[str, Dict[str, Any]]], b: Optional[Dict[str, Dict[str, Any]]]) -> bool:
    if a is None or b is None:
        return False
    return canonical(a) == canonical(b)


def platforms_from_brief(fields: Dict[str, Any]) -> List[str]:
    raw = fields.get("platforms") or []
    if isinstance(raw, str):
        raw = [raw]
    out = [str(p).strip().lower() for p in raw if str(p).strip().lower() in PLATFORMS]
    return out or ["instagram"]
