"""creator-sourcing plugin — final brief → filter → search → swipe → lookalike loop.

The gate is the brief: ``generate_creator_filter`` refuses until the
creator-campaign plugin has created it, then maps the approved criteria to
IC discovery filters deterministically (``criteria_map``). The CM never
writes raw filters or sees raw creator payloads — tools return summaries,
durable state lives in the sourcing store (Postgres when Ascent binds a pool,
in-memory otherwise). The seen set is the ``(campaign_id, platform,
canonical_handle)`` unique key: a creator surfaces once per campaign, ever.

Two lanes, two questions. The **seed lane** asks "what kind of creator?" —
the brief's profile keywords, content keywords and hashtags are expanded into
*combinations* (one keyword per axis), every combination is searched, and the
user swipes the mixed batch. The **outreach lane** asks "which ones?" — liked
seeds drive lookalike pulls of exactly 20, which land in the final candidate
table where the user selects against the target.

Tool flow (skill: ``skills/creator-sourcing/SKILL.md``):

    [brief final] → generate_creator_filter (builds + probes the combos)
        → search_creators (≤2 per version, spread across combos)
        → (user swipes in the web UI) → process_swipe_feedback → loop
    liked ≥ 1 (pool.seedReady) → generate_lookalikes — 20 per call, split
        across every liked seed; repeat for 20 more
    liked == 20 (pool.seedFull) → seed lane is closed, lookalike only
    calculate_top_up — selected candidates vs target.
    enrich_creator_emails — optional, off the critical path.
    funnel_model_get / funnel_model_update — the budget→target math, editable.
    extract_brand_signals — optional brand snapshot for the session.
"""

from __future__ import annotations

import asyncio
import importlib.util
import json
import logging
import os
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger("ascent.plugins.creator_sourcing")

_HERE = Path(__file__).resolve().parent


def _load_sibling(name: str):
    qualname = f"{__name__}.{name}"
    if qualname in sys.modules:
        return sys.modules[qualname]
    spec = importlib.util.spec_from_file_location(qualname, _HERE / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[qualname] = module
    spec.loader.exec_module(module)
    return module


funnel_mod = _load_sibling("funnel")
store_mod = _load_sibling("store")
signals_mod = _load_sibling("signals")
filters_mod = _load_sibling("filters")
criteria_mod = _load_sibling("criteria_map")
ic_mod = _load_sibling("ic_client")


def _planner():
    """The campaign plan. Loaded by path so a file-path import of this plugin still finds it."""
    qualname = "campaign_realistic_planner"
    if qualname in sys.modules:
        return sys.modules[qualname]
    spec = importlib.util.spec_from_file_location(
        qualname, _HERE.parent / "creator-campaign" / "planner.py"
    )
    module = importlib.util.module_from_spec(spec)
    sys.modules[qualname] = module
    spec.loader.exec_module(module)
    return module


async def _mailbox_count(ctx: Any, campaign_id: Optional[str]) -> int:
    """Connected mailboxes that can send. Zero when this chat has no database."""
    if ctx is None or not campaign_id:
        return 0
    store = getattr(ctx, "store", None)
    pool = None
    if store is not None:
        try:
            pool = store.pool
        except Exception:  # noqa: BLE001 - a store with no pool is "not connected"
            pool = None
    if pool is None:
        return 0
    try:
        from ascent.context import ContextScope, load_email_connection

        result = await load_email_connection(pool, ContextScope(campaign_id=campaign_id))
    except Exception:  # noqa: BLE001 - a failed mailbox read must not invent capacity
        logger.warning("mailbox count failed for %s", campaign_id, exc_info=True)
        return 0
    if not result.is_ok or result.data is None:
        return 0
    return int(result.data.mailbox_count or 0)


def _assign_plan(
    session: Dict[str, Any],
    fields: Dict[str, Any],
    budget: float,
    model: Dict[str, Any],
    want_tier: Optional[str],
    mailboxes: int,
) -> Dict[str, Any]:
    """Write the search target. Seeding uses the realistic plan; a bare budget keeps the tier table."""
    realistic = _planner().plan_for_fields(fields, budget_usd=float(budget), mailboxes=mailboxes)
    point = None
    if realistic:
        point = realistic.get("recommended") or realistic.get("insisted")
    if point:
        # A gift is not a fee: paying nobody means the budget cannot buy a
        # bigger tier, so `pick_tier` must not climb into micro just because
        # the budget is large. Seeding stays nano whatever the number is.
        seeding = float(realistic.get("feePerCreator") or 0) <= 0
        if seeding:
            tier = funnel_mod.SEED_TIER
        else:
            tier = want_tier if want_tier in funnel_mod.TIERS else funnel_mod.pick_tier(float(budget), model)
        session.update(
            {
                "budgetUsd": float(budget),
                "tier": tier,
                "seeding": seeding,
                "partnersNeeded": point["goal"],
                "targetCandidates": point["emailsNeeded"],
                "targetRationale": None,
                "realisticPlan": realistic,
            }
        )
        return {
            "tier": tier,
            "partnersNeeded": point["goal"],
            "targetCandidates": point["emailsNeeded"],
            "rationale": "",
        }
    plan = funnel_mod.plan_targets(float(budget), model, tier=want_tier)
    session.update(
        {
            "budgetUsd": float(budget),
            "tier": plan["tier"],
            "seeding": False,
            "partnersNeeded": plan["partnersNeeded"],
            "targetCandidates": plan["targetCandidates"],
            "targetRationale": plan["rationale"],
            "realisticPlan": None,
        }
    )
    return plan

TOOLSET = "creator_sourcing"

#: test hooks — set by tests/eval to bypass network / real LLM.
client_override: Any = None
extractor_override: Any = None  # async (page) -> signals dict
fetch_opener: Any = None
brief_override: Any = None  # a final brief dict, bypassing the brief store

#: Two pages per filter version; after that the filter must change (new
#: swipes or a brief edit) — re-running the same filter only refetches dupes.
MAX_SEARCHES_PER_FILTER = 2
#: Creators per combination per search. Small on purpose: the point of a batch
#: is to compare combinations against each other, not to exhaust one of them.
PER_COMBO_LIMIT = 4
#: A batch is the surviving combos × PER_COMBO_LIMIT, so the default has to
#: fit MAX_COMBOS worth of them rather than a single filter's page.
DEFAULT_SEARCH_LIMIT = criteria_mod.MAX_COMBOS * PER_COMBO_LIMIT
MAX_SEARCH_LIMIT = 200
#: Hard ceiling on one search of our own data, so a runaway query cannot pull
#: the whole graph into memory. It is not the size of the board — the plan is.
OWN_SEARCH_MAX = 2000
#: How much longer than the send plan the board runs. The campaign only emails
#: ``targetCandidates`` of them, so a board of exactly that size leaves nothing
#: to cut: every person passed on needs another search to replace. Twice the
#: sends is the headroom to choose from, and anything past it is review work
#: that can never become an email. Mirrors ``LONG_LIST_MULTIPLE`` in
#: ``plugins/creator-campaign/planner.py`` and ``apps/web/src/lib/campaign/realistic.ts``.
LONG_LIST_MULTIPLE = 2
MAX_PULL_PER_CALL = 100
MAX_ENRICH_PER_CALL = 50
LOOKALIKE_CONCURRENCY = 3
#: A combo that has been swiped this many times with nobody liked is dropped
#: from later batches — the user has told us it is the wrong direction.
COMBO_PRUNE_MIN_SWIPES = 4


def _dump(payload: Dict[str, Any]) -> str:
    return json.dumps(payload, ensure_ascii=False)


def _client() -> Any:
    return client_override if client_override is not None else ic_mod.make_client()


def _campaign(args: Dict[str, Any], campaign_id: Optional[str], session_id: Optional[str]) -> str:
    return (
        (args.get("campaign_id") or "").strip()
        or (campaign_id or "").strip()
        or f"session-{session_id or 'anon'}"
    )


def _new_session(campaign_id: str) -> Dict[str, Any]:
    return {
        "campaign_id": campaign_id,
        "status": "searching",  # searching | expanding | done
        "brandSignals": None,
        "budgetUsd": None,
        "tier": None,
        "seeding": False,
        "partnersNeeded": None,
        "targetCandidates": None,
        "targetRationale": None,
        "filterHistory": [],
        "lastFeedback": None,
        "observed": {"emailRate": None, "uniqueRate": None},
        "enrichTotals": {"found": 0, "missing": 0, "failed": 0},
        "dedupeTotals": {"new": 0, "duplicates": 0},
        "lookalikeRounds": 0,
        "lookalikePages": {},  # seed handle → next IC Similar page
        "creditsUsed": 0.0,
        "roundCount": 0,
    }


async def _session(store: Any, campaign_id: str) -> Dict[str, Any]:
    data = await store.load_session(campaign_id)
    if data is None:
        return _new_session(campaign_id)
    # Sessions written before email left the critical path carry the old name.
    if "targetCandidates" not in data:
        data["targetCandidates"] = data.pop("targetContactable", None)
    data.setdefault("lookalikeRounds", 0)
    data.setdefault("lookalikePages", {})
    return data


async def _pool(store: Any, campaign_id: str, session: Dict[str, Any]) -> Dict[str, Any]:
    rows = await store.fetch_candidates(campaign_id)
    return store_mod.pool_status(rows, int(session.get("targetCandidates") or 0))


def _summarize(rows: List[Dict[str, Any]], limit: int = 20) -> List[Dict[str, Any]]:
    return [
        {
            "handle": r["handle"],
            "platform": r["platform"],
            "followers": r["followers"],
            "er": r["engagement_rate"],
            "tags": r["tags"],
        }
        for r in rows[:limit]
    ]


def _band(followers: int) -> str:
    for name, spec in funnel_mod.default_rate_model()["tiers"].items():
        lo, hi = spec["followers"]
        if lo <= followers < hi:
            return name
    return "nano" if followers < 1_000 else "mega"


# ---------------------------------------------------------------------------
# extract_brand_signals


EXTRACT_SCHEMA = {
    "name": "extract_brand_signals",
    "description": (
        "Fetch the brand's website and distill it into sourcing signals: product, "
        "category, target audience, price band, tone and suitable content types, "
        "plus an explicit list of assumptions. Call once when sourcing starts with "
        "a URL (and again only if the URL changes) — do not call for text-only "
        "briefs. Returns the signals; on an unreachable site returns "
        "error=fetch_failed and you proceed from the user's own words. Saves the "
        "signals to the sourcing session."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "url": {"type": "string", "description": "Brand website URL (http/https)."},
            "campaign_id": {"type": "string", "description": "Campaign id; omit to use the bound campaign."},
        },
        "required": ["url"],
    },
}


async def handle_extract_brand_signals(
    args: Dict[str, Any],
    campaign_id: Optional[str] = None,
    session_id: Optional[str] = None,
    ctx: Any = None,
) -> str:
    cid = _campaign(args, campaign_id, session_id)
    store = store_mod.select_store(ctx)
    url = (args.get("url") or "").strip()
    if not url:
        return _dump({"error": "url is required"})
    try:
        page = signals_mod.fetch_page(url, opener=fetch_opener) if fetch_opener else signals_mod.fetch_page(url)
    except signals_mod.fetch_failed_type() as exc:
        return _dump(
            {
                "error": "fetch_failed",
                "reason": exc.reason,
                "next_step": "Proceed with what the user told you; state your assumptions in the reply.",
            }
        )
    if extractor_override is not None:
        signals = await extractor_override(page)
    else:
        signals = await signals_mod.extract_signals(page, getattr(ctx, "llm", None))
    session = await _session(store, cid)
    session["brandSignals"] = signals
    await store.save_session(cid, session)
    return _dump(
        {
            "ok": True,
            "signals": signals,
            "assumptions": signals.get("assumptions", []),
            "next_step": (
                "Signals saved. Sourcing still needs a FINAL brief: if it is not final yet, "
                "continue the creator-campaign proposal; otherwise call generate_creator_filter."
            ),
        }
    )


# ---------------------------------------------------------------------------
# generate_creator_filter


FILTER_SCHEMA = {
    "name": "generate_creator_filter",
    "description": (
        "Turn the campaign brief into the discovery filter for the next "
        "search. Deterministic: every criterion the user approved in the brief "
        "(market, language, tier, topics, activity, …) is mapped by code, the "
        "latest swipe feedback is layered on, the pool size is probed (cheap "
        "count call) and the filter is relaxed/tightened along a fixed ladder "
        "when the pool is too small/large. Refuses with `brief_not_final` until "
        "campaign_brief_create ran, and with `identical_filter` when nothing "
        "changed since the last version (no brief edit, no new swipes) — then "
        "ask the user to swipe or change the brief instead of retrying. Returns "
        "the new version, the decisions (criterion → conditions), the probe "
        "result and the budget→target math. Criteria changes go through "
        "campaign_brief_update, never through this tool."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "budget_usd": {
                "type": "number",
                "description": (
                    "Total campaign budget in USD (convert the brief's budget). "
                    "Optional after the first call; the code also parses the brief "
                    "budget when omitted."
                ),
            },
            "tier": {
                "type": "string",
                "enum": list(funnel_mod.TIERS),
                "description": "Force the funnel tier for the target math (rare; the brief's creator_tier already drives the follower band).",
            },
            "campaign_id": {"type": "string"},
        },
    },
}

_KRW_PER_USD = 1_400.0
_BUDGET_TOKEN = re.compile(r"(\d+(?:\.\d+)?)\s*(k|m|천|만|억)?(?![a-zA-Z0-9])", re.IGNORECASE)
_BUDGET_MULT = {"k": 1_000, "m": 1_000_000, "천": 1_000, "만": 10_000, "억": 100_000_000}


def budget_usd_from_brief(raw: Any) -> Optional[float]:
    """Best-effort USD number from the brief's budget text; None for ranges
    or unparsable text. KRW-looking amounts are converted at a rough rate."""
    if raw is None:
        return None
    if isinstance(raw, (int, float)):
        return float(raw) if raw > 0 else None
    text = str(raw).replace(",", "")
    tokens = [t for t in _BUDGET_TOKEN.findall(text) if t[0]]
    if len(tokens) != 1:
        return None
    number, suffix = tokens[0]
    value = float(number) * _BUDGET_MULT.get(suffix.lower(), 1)
    lowered = text.lower()
    if any(m in lowered for m in ("원", "krw", "₩")):
        value = value / _KRW_PER_USD
    return round(value, 2) if value > 0 else None


async def _probe(client: Any, platform: str, filters: Dict[str, Any]) -> Optional[int]:
    count = getattr(client, "count", None)
    if count is None:
        return None
    try:
        return await count(platform, filters)
    except ic_mod.ICError as exc:
        logger.info("sourcing probe error platform=%s status=%s", platform, exc.status)
        return None


async def _probe_combos(client: Any, combos: List[Dict[str, Any]]) -> int:
    """Count the pool behind every combo, in parallel. Writes ``counts`` and
    ``total`` onto each combo and returns how many count calls were billed.

    ``total = None`` means the client cannot count (mock/offline) — callers
    treat that as "assume it is fine" rather than "empty".
    """
    tasks = [
        (combo, platform, _probe(client, platform, filters))
        for combo in combos
        for platform, filters in combo["filters"].items()
    ]
    results = await asyncio.gather(*[t[2] for t in tasks])
    billed = 0
    for (combo, platform, _), total in zip(tasks, results):
        combo.setdefault("counts", {})[platform] = total
        if total is not None:
            billed += 1
    for combo in combos:
        counts = [c for c in combo.get("counts", {}).values() if c is not None]
        combo["total"] = sum(counts) if counts else None
    return billed


def _alive(combos: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Combos worth searching: an unprobed one counts, an empty one does not."""
    return [c for c in combos if c.get("total") is None or c["total"] >= criteria_mod.MIN_COMBO_POOL]


def _combo_valid(combo: Dict[str, Any]) -> bool:
    try:
        filters_mod.validate_all(combo["filters"])
    except filters_mod.FilterInvalid as exc:
        logger.info("sourcing combo %s rejected by validator: %s", combo.get("key"), exc)
        return False
    return True


def _combo_summary(combos: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """What the CM and the UI see — labels and sizes, never raw filter keys."""
    return [
        {
            "key": c["key"],
            "label": c["label"],
            "pool": c.get("total"),
            "searches": c.get("searches", 0),
            "swiped": c.get("swiped", 0),
            "liked": c.get("liked", 0),
            "likeRate": c.get("likeRate"),
        }
        for c in combos
    ]


def _active_combos(fv: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Combos still worth searching.

    A combo is retired once the user has swiped enough of its creators to be
    sure and liked none of them — that is the user saying "wrong direction",
    and it is a stronger signal than any pool count.
    """
    combos = fv.get("combos") or []
    active = [
        c
        for c in combos
        if not (c.get("swiped", 0) >= COMBO_PRUNE_MIN_SWIPES and not c.get("liked"))
        and c.get("searches", 0) < MAX_SEARCHES_PER_FILTER
    ]
    return active


def _public_decisions(decisions: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    return [
        {k: d[k] for k in ("criterion", "label", "display", "platform", "source")}
        for d in decisions
        if d["source"] != "internal"
    ]


async def _resolve_market(
    client: Any, criteria: Dict[str, Any], platform: str
) -> Tuple[Dict[str, Any], List[str]]:
    """Swap the brief's places for the search's own dictionary names.

    ``location`` matches exact dictionary strings only, so ``Los Angeles``
    alone finds nobody. Places with no entry are left out of the OR (the rest
    still search) and reported; when none resolve the brief's words are kept so
    the empty pool surfaces instead of a silently missing market.
    """
    crit = criteria_mod.crit
    entry = criteria.get("market")
    params = entry.get("params") if isinstance(entry, dict) else None
    if not isinstance(params, dict) or crit.is_none(params) or not hasattr(client, "locations"):
        return criteria, []
    resolved: List[str] = []
    missing: List[str] = []
    for place in crit.market_locations(params):
        name = crit.country_en(place)
        try:
            candidates = await client.locations(platform, name)
        except ic_mod.ICError as exc:
            logger.warning("location lookup failed for %r: %s", name, exc)
            return criteria, []
        hit = criteria_mod.pick_location(name, candidates)
        if hit is None:
            missing.append(place)
        elif hit not in resolved:
            resolved.append(hit)
    if not resolved:
        return criteria, [f"지역 {', '.join(missing)}을(를) 검색 지역 목록에서 찾지 못함"] if missing else []
    notes = [f"지역 '{place}'은(는) 검색 지역 목록에 없어 제외" for place in missing]
    return {**criteria, "market": {**entry, "params": {"locations": resolved}}}, notes


async def _explore(
    client: Any,
    criteria: Dict[str, Any],
    *,
    platforms: List[str],
    fallback_band: tuple,
    feedback: Optional[Dict[str, Any]],
) -> Dict[str, Any]:
    """Build the combinations and probe until some of them find creators.

    Two escapes when everything comes back empty, in order: drop the least
    valuable axis (hashtags, then content keywords) so the remaining keywords
    combine more loosely, and only then relax the base filter along the
    ladder. Both are recorded in ``adjustments`` so the CM can tell the user
    which brief conditions are no longer in play.
    """
    dropped_axes: List[str] = []
    adjustments: List[str] = []
    probe_log: List[Dict[str, Any]] = []
    billed = 0
    relax_i = 0
    base: Dict[str, Dict[str, Any]] = {}
    combos: List[Dict[str, Any]] = []
    decisions: List[Dict[str, Any]] = []
    relaxed_base: Optional[Dict[str, Dict[str, Any]]] = None

    for attempt in range(1, criteria_mod.MAX_PROBE_ROUNDS + 1):
        if relaxed_base is None:
            base, combos, decisions = criteria_mod.build_combos(
                criteria,
                platforms=platforms,
                fallback_band=fallback_band,
                feedback=feedback,
                drop_axes=dropped_axes,
            )
        else:
            base = relaxed_base
            fitted, _ = criteria_mod.axis_values(
                criteria, feedback=feedback, drop_axes=dropped_axes
            )
            combos = criteria_mod.expand_combos(base, fitted)
        billed += await _probe_combos(client, combos)
        alive = _alive(combos)
        probe_log.append(
            {
                "attempt": attempt,
                "combos": len(combos),
                "alive": len(alive),
                "best": max((c["total"] for c in combos if c.get("total") is not None), default=None),
                "droppedAxes": list(dropped_axes),
            }
        )
        if alive:
            break

        remaining = [a for a, _ in criteria_mod.AXES if a not in dropped_axes]
        if len(remaining) > 1:
            dropped_axes.append(remaining[0])
            spec = criteria_mod.crit.CRITERIA_BY_FIELD.get(remaining[0])
            adjustments.append(f"{spec.label if spec else remaining[0]} 조건 해제")
            relaxed_base = None
            continue

        step_label: Optional[str] = None
        for platform in list(base):
            stepped, label, used_i = criteria_mod.apply_step(
                base[platform], criteria_mod.RELAX_STEPS, relax_i, platform=platform
            )
            if label:
                base[platform] = stepped
                step_label, relax_i = label, used_i
        if step_label is None:
            break
        adjustments.append(f"완화: {step_label}")
        relaxed_base = base

    return {
        "base": base,
        "combos": combos,
        "alive": _alive(combos),
        "decisions": decisions,
        "probe": probe_log,
        "adjustments": adjustments,
        "billed": billed,
    }


async def handle_generate_creator_filter(
    args: Dict[str, Any],
    campaign_id: Optional[str] = None,
    session_id: Optional[str] = None,
    ctx: Any = None,
) -> str:
    cid = _campaign(args, campaign_id, session_id)
    store = store_mod.select_store(ctx)
    session = await _session(store, cid)
    model = await store.get_rate_model()

    brief = brief_override if brief_override is not None else await store_mod.load_brief(store, cid)
    if not isinstance(brief, dict) or brief.get("status") != "final":
        return _dump(
            {
                "error": "brief_not_final",
                "brief_status": (brief or {}).get("status") if isinstance(brief, dict) else None,
                "next_step": (
                    "There is no campaign brief yet. Do not search. Keep proposing in "
                    "chat text (campaign_brief_get gives the criteria catalog); when the "
                    "user approves the whole proposal call campaign_brief_create with every "
                    "fact and criterion, then call this tool again."
                ),
            }
        )
    fields = brief.get("fields") or {}
    criteria = brief.get("criteria") or {}
    brief_version = int(brief.get("version") or 0)

    # Re-validate against the CURRENT catalog rules — briefs created before a
    # rule existed (e.g. English-only ai_search, no placeholder handles) must be
    # fixed before they can drive a search.
    crit = criteria_mod.crit
    stale: Dict[str, str] = {}
    for name, entry in criteria.items():
        params = (entry or {}).get("params") if isinstance(entry, dict) else None
        if name not in crit.CRITERIA_BY_FIELD or not isinstance(params, dict):
            continue
        try:
            crit.validate_params(name, params)
        except crit.CriteriaInvalid as exc:
            stale[name] = str(exc)
    if stale:
        return _dump(
            {
                "error": "invalid_criteria",
                "invalid": stale,
                "next_step": (
                    "These brief criteria are no longer valid (the brief predates "
                    "current rules) — do NOT search. Fix exactly these fields with "
                    "campaign_brief_update (the 어떤-크리에이터인지 description must "
                    "be English; handles/domains must be real values; no keyword "
                    "may BE a placeholder like 'none' or '없음' — pass real "
                    "keywords, or {'none': true} for the whole criterion), tell the "
                    "user in one line what you corrected, then call this tool again "
                    "in the same turn."
                ),
            }
        )

    budget = args.get("budget_usd")
    if budget is not None:
        try:
            budget = float(budget)
        except (TypeError, ValueError):
            return _dump({"error": "budget_usd must be a number"})
        if budget <= 0:
            return _dump({"error": "budget_usd must be > 0"})
    budget = budget or session.get("budgetUsd") or budget_usd_from_brief(fields.get("budget"))
    if not budget:
        return _dump(
            {
                "error": "budget_required",
                "brief_budget": fields.get("budget"),
                "next_step": "Convert the brief budget to a USD number and retry with budget_usd.",
            }
        )

    forced_tier = args.get("tier")
    if forced_tier is not None and forced_tier not in funnel_mod.TIERS:
        return _dump({"error": f"unknown tier '{forced_tier}'"})
    tier_params = (criteria.get("creator_tier") or {}).get("params") or {}
    brief_tier = tier_params.get("tier") if tier_params.get("tier") in funnel_mod.TIERS else None
    want_tier = forced_tier or brief_tier
    retarget = (
        session.get("targetCandidates") is None
        or float(budget) != session.get("budgetUsd")
        # A seeding session pins the tier to nano, so a brief asking for micro
        # is not a mismatch to chase — comparing would retarget every turn.
        or (want_tier and not session.get("seeding") and want_tier != session.get("tier"))
    )
    if retarget:
        mailboxes = await _mailbox_count(ctx, cid)
        _assign_plan(session, fields, float(budget), model, want_tier, mailboxes)

    platforms = criteria_mod.platforms_from_brief(fields)
    client = _client()
    criteria, location_notes = await _resolve_market(client, criteria, platforms[0])
    band = (
        funnel_mod.SEED_FOLLOWER_BAND
        if session.get("seeding")
        else model["tiers"][session["tier"]]["followers"]
    )
    # The plain AND of every criterion is not searched — it is the fingerprint
    # the identical-filter check compares, so a brief edit or a new swipe
    # pattern is still detected before any credits are spent.
    mapped, _ = criteria_mod.map_criteria(
        criteria,
        platforms=platforms,
        fallback_band=(int(band[0]), int(band[1])),
        feedback=session.get("lastFeedback"),
    )
    try:
        filters_mod.validate_all(mapped)
    except filters_mod.FilterInvalid as exc:
        return _dump(
            {
                "error": "invalid_filter",
                "reason": str(exc),
                "next_step": "A brief criterion maps to something the search API rejects. Fix that criterion with campaign_brief_update and retry.",
            }
        )

    history = session["filterHistory"]
    last = history[-1] if history else None
    if last and last.get("briefVersion") == brief_version and criteria_mod.is_identical(last.get("mapped"), mapped):
        remaining = MAX_SEARCHES_PER_FILTER - int(last.get("searches", 0))
        return _dump(
            {
                "error": "identical_filter",
                "filter_version": last["version"],
                "searches_remaining": max(0, remaining),
                "next_step": (
                    f"Nothing changed since filter v{last['version']} (same brief version, no "
                    "new swipe pattern). "
                    + (
                        f"Call search_creators — this version still has {remaining} search(es) left."
                        if remaining > 0
                        else "Do NOT rebuild it. Ask the user in one line to swipe the pending "
                        "candidates, or to change a criterion in the brief (that goes through "
                        "campaign_brief_update), then come back."
                    )
                ),
            }
        )

    explored = await _explore(
        client,
        criteria,
        platforms=platforms,
        fallback_band=(int(band[0]), int(band[1])),
        feedback=session.get("lastFeedback"),
    )
    combos = [c for c in explored["alive"] if _combo_valid(c)]
    decisions = explored["decisions"]
    probe_log = explored["probe"]
    adjustments = location_notes + explored["adjustments"]
    if getattr(client, "mode", "mock") == "live":
        session["creditsUsed"] = round(
            session.get("creditsUsed", 0.0) + explored["billed"] * ic_mod.CREDIT_PER_PROBE, 4
        )

    # Nothing left even after dropping axes and relaxing the base: searching
    # would burn credits on nothing. The usual culprit is a text criterion in
    # the wrong language (a Korean 어떤-크리에이터인지 for a US market cut a 510k
    # pool to 3 in testing) or placeholder words like '경쟁사'.
    if not combos:
        await store.save_session(cid, session)  # keep billed credits
        logger.info(
            "sourcing filter rejected (empty pool) campaign=%s probe=%s",
            cid,
            json.dumps(probe_log, ensure_ascii=False),
        )
        return _dump(
            {
                "error": "empty_pool",
                "probe": probe_log,
                "decisions": _public_decisions(explored["decisions"]),
                "adjustments": adjustments,
                "next_step": (
                    "Every keyword combination is EMPTY — do NOT call "
                    "search_creators. Check the brief for (1) the '어떤 "
                    "크리에이터인지' description not being in ENGLISH (it must always "
                    "be English, whatever the market), (2) hashtags / content / bio "
                    "keywords not in the language creators post in, (3) "
                    "placeholder values like '경쟁사' instead of real names/domains, "
                    "and (4) 시장 · 지역 places the search could not find (see "
                    "`adjustments`; write them in English as 'City, State, Country'). "
                    "Fix those with campaign_brief_update, tell the user in one line "
                    "what you corrected, then call this tool again in the same turn."
                ),
            }
        )

    for combo in combos:
        combo["searches"] = 0
        combo["likeRate"] = None
        combo["swiped"] = 0
        combo["liked"] = 0
    fv = {
        "version": len(history) + 1,
        "briefVersion": brief_version,
        "platforms": platforms,
        "base": explored["base"],
        "combos": combos,
        "mapped": mapped,
        "decisions": decisions,
        "probe": probe_log,
        "adjustments": adjustments,
        "searches": 0,
        "likeRate": None,
    }
    history.append(fv)
    await store.save_session(cid, session)
    # Debug trail: every combo's IC filter, greppable in the server log (full
    # history also lives in sourcing_sessions.data.filterHistory).
    logger.info(
        "sourcing filter v%s campaign=%s brief_v%s tier=%s combos=%s probe=%s decisions=%s",
        fv["version"],
        cid,
        brief_version,
        session["tier"],
        json.dumps([{k: c[k] for k in ("key", "label", "total", "filters")} for c in combos], ensure_ascii=False),
        json.dumps(probe_log, ensure_ascii=False),
        json.dumps(decisions, ensure_ascii=False),
    )
    totals = [c["total"] for c in combos if c.get("total") is not None]
    out: Dict[str, Any] = {
        "ok": True,
        "filter": {"version": fv["version"], "briefVersion": brief_version, "platforms": platforms},
        "combos": _combo_summary(combos),
        "comboCount": len(combos),
        "decisions": _public_decisions(decisions),
        "probe": probe_log,
        "adjustments": adjustments,
        "target": {
            "tier": session["tier"],
            "partnersNeeded": session["partnersNeeded"],
            "targetCandidates": session["targetCandidates"],
            "rationale": session["targetRationale"],
        },
        "next_step": (
            f"{len(combos)} keyword combinations have creators. Call search_creators "
            "now — it pulls a few from each so the user can compare them. When you "
            "describe this, name the combinations in plain words (프로필 키워드 × "
            "콘텐츠 키워드 × 해시태그), never filter key names."
        ),
    }
    if totals and max(totals) < criteria_mod.MIN_POOL:
        out["warning"] = "pool_small"
        out["next_step"] = (
            f"The best combination has only ~{max(totals)} creators"
            + (f" even after {len(adjustments)} relaxation(s) (see `adjustments`)" if adjustments else "")
            + ". Call search_creators, but tell the user in one line that the pool is "
            "very small and suggest loosening a criterion (campaign_brief_update) "
            "for a bigger next batch."
        )
    return _dump(out)


# ---------------------------------------------------------------------------
# search_creators


SEARCH_SCHEMA = {
    "name": "search_creators",
    "description": (
        "Search EVERY keyword combination of the current filter version and put "
        "the mixed batch on the swipe card, so the user's likes tell you which "
        "combination works. Each combination contributes a few creators; "
        "combinations the user has consistently passed on are dropped from later "
        "batches. Already-seen creators are skipped automatically. Call right "
        "after generate_creator_filter; at most 2 searches per filter version — "
        "after that, improve the filter first. Never returns raw API payloads. "
        "Refuses with no_filter_yet if no filter exists."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "limit": {
                "type": "integer",
                "description": (
                    f"Total creators to fetch across all combinations (default "
                    f"{DEFAULT_SEARCH_LIMIT}, max {MAX_SEARCH_LIMIT}). Leave it alone unless "
                    "the user asked for a smaller batch."
                ),
            },
            "campaign_id": {"type": "string"},
        },
    },
}


async def handle_search_creators(
    args: Dict[str, Any],
    campaign_id: Optional[str] = None,
    session_id: Optional[str] = None,
    ctx: Any = None,
) -> str:
    cid = _campaign(args, campaign_id, session_id)
    store = store_mod.select_store(ctx)
    session = await _session(store, cid)
    if not session["filterHistory"]:
        return _dump(
            {"error": "no_filter_yet", "next_step": "Call generate_creator_filter first."}
        )
    pool = await _pool(store, cid, session)
    if pool.get("seedFull"):
        return _dump(
            {
                "error": "seed_pool_full",
                "pool": pool,
                "next_step": (
                    f"The seed pool has hit its cap ({pool['liked']}/{pool['seedMax']} likes). "
                    "Do NOT search for more swipe candidates. Call generate_lookalikes "
                    "to pull 20 similar creators into the final candidate table, then "
                    "calculate_top_up."
                ),
            }
        )
    fv = session["filterHistory"][-1]
    if fv.get("searches", 0) >= MAX_SEARCHES_PER_FILTER:
        return _dump(
            {
                "error": "search_limit_reached",
                "next_step": (
                    "This filter version already ran twice (both pages). DO NOT end "
                    "the turn and DO NOT say you 'will' improve the filter — act now, "
                    "in this same turn: (1) call process_swipe_feedback. (2) Call "
                    "generate_creator_filter (new swipes and brief edits are applied "
                    "automatically) and then search_creators. (3) If it answers "
                    "`identical_filter`, nothing changed: tell the user in one line to "
                    "swipe the pending candidates or to change a criterion (e.g. "
                    "'해시태그를 바꿔볼까요?'), which you then save with "
                    "campaign_brief_update before searching again."
                ),
            }
        )
    limit = min(int(args.get("limit") or DEFAULT_SEARCH_LIMIT), MAX_SEARCH_LIMIT)
    platforms = fv["platforms"]
    active = _active_combos(fv)
    if not active:
        return _dump(
            {
                "error": "no_combo_left",
                "next_step": (
                    "Every keyword combination has been swiped without a single like. "
                    "Do NOT search again. Ask the user which condition to change "
                    "(different profile keywords? different hashtags?) and save it with "
                    "campaign_brief_update, then call generate_creator_filter."
                ),
            }
        )
    per_combo = max(1, min(PER_COMBO_LIMIT, limit // (len(active) * len(platforms)) or 1))
    client = _client()

    rows: List[Dict[str, Any]] = []
    fetched = 0
    per_combo_log: List[Dict[str, Any]] = []
    for combo in active:
        page = combo.get("searches", 0)
        got = 0
        for platform in platforms:
            try:
                raw = await client.search(
                    platform, combo["filters"][platform], limit=per_combo, page=page
                )
            except ic_mod.ICError as exc:
                return _dump({"error": f"ic_error {exc.status}", "reason": exc.message})
            fetched += len(raw)
            got += len(raw)
            for item in raw:
                norm = ic_mod.normalize_creator(item, platform)
                if not norm["handle"]:
                    continue
                rows.append(
                    store_mod.new_candidate(
                        platform=platform,
                        handle=norm["handle"],
                        # v<filter>:<combo> — process_swipe_feedback reads the
                        # combo back out to score it.
                        source=f"search:v{fv['version']}:{combo['key']}",
                        status="pooled",
                        followers=norm["followers"],
                        engagement_rate=norm["engagement_rate"],
                        tags=norm["tags"],
                        payload=norm["payload"],
                    )
                )
                await store.upsert_influencer(norm)
        combo["searches"] = page + 1
        per_combo_log.append({"key": combo["key"], "label": combo["label"], "fetched": got})

    blocked = await store_mod.handles_blocked_by_other_campaigns(store, cid)
    rows = store_mod.omit_blocked(rows, blocked)
    result = await store.insert_candidates(cid, rows)
    logger.info(
        "sourcing search v%s campaign=%s combos=%s fetched=%s added=%s duplicates=%s handles=%s",
        fv["version"],
        cid,
        len(active),
        fetched,
        len(result["added"]),
        result["duplicates"],
        [f"{r['platform']}:{r['handle']}" for r in result["added"]],
    )
    fv["searches"] = fv.get("searches", 0) + 1
    session["creditsUsed"] = round(
        session.get("creditsUsed", 0.0) + fetched * ic_mod.CREDIT_PER_DISCOVERY_RESULT, 4
    )
    await store.save_session(cid, session)
    pool = await _pool(store, cid, session)
    remaining = max(0, pool["seedTarget"] - pool["liked"])
    return _dump(
        {
            "ok": True,
            "filter_version": fv["version"],
            "platforms": platforms,
            "combos": _combo_summary(active),
            "perCombo": per_combo_log,
            "added": len(result["added"]),
            "duplicates": result["duplicates"],
            "candidates": _summarize(result["added"]),
            "pool": pool,
            "next_step": (
                f"Tell the user in one line that {len(result['added'])} new candidates from "
                f"{len(active)} keyword combinations are on the card, and ask them to like "
                + (
                    f"about {remaining} more (each like is a lookalike seed; "
                    f"up to {pool['seedMax']})."
                    if remaining
                    else "any that fit — every like is a lookalike seed."
                )
                + " End the turn — swipes arrive outside the chat. Never list filter keys."
            ),
        }
    )


# ---------------------------------------------------------------------------
# process_swipe_feedback


FEEDBACK_SCHEMA = {
    "name": "process_swipe_feedback",
    "description": (
        "Read the swipes the user made since your last turn: liked creators join "
        f"the seed pool (lookalike from {funnel_mod.MIN_SEED_POOL}+ likes, comfortable at "
        f"{funnel_mod.SEED_POOL_TARGET}, hard cap {funnel_mod.SEED_POOL_MAX}). Scores every "
        "keyword combination by its like rate, so the next batch favours the ones "
        "that work and drops the ones the user keeps passing. Like/pass patterns "
        "(follower bands, tags) also feed the next generate_creator_filter. Call "
        "first thing in any turn after a swipe round. Returns the aggregated "
        "pattern and the per-combination scores; marks the swipes processed. Never "
        "sets swipe values itself — the web UI writes those."
    ),
    "parameters": {
        "type": "object",
        "properties": {"campaign_id": {"type": "string"}},
    },
}


async def handle_process_swipe_feedback(
    args: Dict[str, Any],
    campaign_id: Optional[str] = None,
    session_id: Optional[str] = None,
    ctx: Any = None,
) -> str:
    cid = _campaign(args, campaign_id, session_id)
    store = store_mod.select_store(ctx)
    session = await _session(store, cid)

    unprocessed = [
        r
        for r in await store.fetch_candidates(cid, swipe_processed=False)
        if r["swipe"] in ("liked", "passed")
    ]
    liked = [r for r in unprocessed if r["swipe"] == "liked"]
    passed = [r for r in unprocessed if r["swipe"] == "passed"]

    if not unprocessed:
        pool = await _pool(store, cid, session)
        return _dump(
            {
                "ok": True,
                "newLikes": 0,
                "newPasses": 0,
                "pool": pool,
                "next_step": "No new swipes. Ask the user to swipe the pending batch, or proceed if they gave other instructions.",
            }
        )

    def _top_tags(rows: List[Dict[str, Any]]) -> List[str]:
        counts: Dict[str, int] = {}
        for r in rows:
            for t in r["tags"]:
                counts[t] = counts.get(t, 0) + 1
        return [t for t, _ in sorted(counts.items(), key=lambda kv: -kv[1])[:5]]

    liked_tags = _top_tags(liked)
    passed_tags = [t for t in _top_tags(passed) if t not in liked_tags]
    liked_band = (
        [min(r["followers"] for r in liked), max(r["followers"] for r in liked) + 1] if liked else None
    )

    def _traits(rows: List[Dict[str, Any]], tags: List[str]) -> List[str]:
        out = [f"tag:{t}" for t in tags]
        if rows:
            bands = sorted({_band(r["followers"]) for r in rows})
            out.append("followers:" + "/".join(bands))
        return out

    # Like rate per filter version AND per combination, from every processed
    # swipe so far. The per-combo number is what steers the next batch: it is
    # the user telling us which keyword mix describes their creator.
    all_rows = await store.fetch_candidates(cid)
    rates: Dict[str, Dict[str, int]] = {}
    combo_rates: Dict[str, Dict[str, int]] = {}
    for r in all_rows:
        if r["swipe"] not in ("liked", "passed") or not r["source"].startswith("search:"):
            continue
        parts = r["source"].split(":")
        version = parts[1]
        for key, table in ((version, rates), (":".join(parts[1:3]), combo_rates)):
            if len(parts) < 3 and table is combo_rates:
                continue
            bucket = table.setdefault(key, {"liked": 0, "total": 0})
            bucket["total"] += 1
            if r["swipe"] == "liked":
                bucket["liked"] += 1
    like_rate = {v: round(b["liked"] / b["total"], 3) for v, b in rates.items() if b["total"]}

    await store.update_candidates(
        cid,
        [(r["platform"], r["canonical_handle"]) for r in unprocessed],
        {"swipe_processed": True},
    )
    session["lastFeedback"] = {
        "likedTags": liked_tags,
        "passedTags": passed_tags,
        "likedFollowerBand": liked_band,
    }
    for fv in session["filterHistory"]:
        rate = like_rate.get(f"v{fv['version']}")
        if rate is not None:
            fv["likeRate"] = rate
        for combo in fv.get("combos") or []:
            bucket = combo_rates.get(f"v{fv['version']}:{combo['key']}")
            if not bucket:
                continue
            combo["swiped"] = bucket["total"]
            combo["liked"] = bucket["liked"]
            combo["likeRate"] = round(bucket["liked"] / bucket["total"], 3)
    session["roundCount"] = session.get("roundCount", 0) + 1
    await store.save_session(cid, session)

    pool = await _pool(store, cid, session)
    latest = session["filterHistory"][-1] if session["filterHistory"] else {}
    combos = _combo_summary(latest.get("combos") or [])
    winners = [c["label"] for c in sorted(combos, key=lambda c: -(c["likeRate"] or 0)) if c["liked"]][:3]
    if pool.get("seedFull"):
        next_step = (
            f"The seed pool has hit its cap ({pool['liked']}/{pool['seedMax']}). Summarize "
            "in one line which keyword combinations the user liked (plain language, no "
            "filter keys), then call generate_lookalikes in THIS turn — it adds 20 "
            "creators to the final table. Do NOT call generate_creator_filter or "
            "search_creators; more likes are blocked."
        )
    elif pool.get("seedTargetMet"):
        next_step = (
            "Summarize in one line which keyword combinations the user liked"
            + (f" ({' · '.join(winners)})" if winners else "")
            + f". The seed pool is deep enough ({pool['liked']}/{pool['seedTarget']}): call "
            "generate_lookalikes for the first 20 final candidates. If the user would "
            "rather widen the seeds first, generate_creator_filter → search_creators "
            f"still works up to {pool['seedMax']} likes."
        )
    elif pool.get("seedReady"):
        remaining = pool["seedTarget"] - pool["liked"]
        next_step = (
            "Summarize the pattern in one line (plain language, no filter keys). "
            f"Lookalike already works ({pool['liked']} liked seed(s)), but {remaining} more "
            "like(s) would make the seeds more representative — call "
            "generate_creator_filter → search_creators for a fresh batch, or "
            "generate_lookalikes if the user wants to move on now."
        )
    else:
        next_step = (
            "Summarize the pattern in one line (plain language, no filter keys). "
            f"No seeds yet — the user needs to like at least {funnel_mod.MIN_SEED_POOL}. Call "
            "generate_creator_filter (their swipe pattern is applied automatically) → "
            "search_creators for a fresh batch."
        )
    return _dump(
        {
            "ok": True,
            "newLikes": len(liked),
            "newPasses": len(passed),
            "likedTraits": _traits(liked, liked_tags),
            "passedTraits": _traits(passed, passed_tags),
            "filterLikeRate": like_rate,
            "combos": combos,
            "pool": pool,
            "next_step": next_step,
        }
    )


# ---------------------------------------------------------------------------
# generate_lookalikes


LOOKALIKE_SCHEMA = {
    "name": "generate_lookalikes",
    "description": (
        f"Add {funnel_mod.LOOKALIKE_BATCH} creators to the final candidate table by "
        "pulling creators similar to the liked seeds — the batch is split evenly "
        "across EVERY liked seed (3 seeds → 7/7/6), so the table reflects the whole "
        "seed pool, not one creator. Already-seen creators are skipped and the "
        "batch lands ready to review; no follow-up dedupe call is needed. Call it "
        "again for the next 20 whenever the user wants more. Refuses with "
        f"seed_pool_too_small below {funnel_mod.MIN_SEED_POOL} liked seed(s)."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "count": {
                "type": "integer",
                "description": (
                    f"How many creators this batch adds (default {funnel_mod.LOOKALIKE_BATCH}). "
                    "Only pass it if the user asked for a different number."
                ),
            },
            "campaign_id": {"type": "string"},
        },
    },
}


async def handle_generate_lookalikes(
    args: Dict[str, Any],
    campaign_id: Optional[str] = None,
    session_id: Optional[str] = None,
    ctx: Any = None,
) -> str:
    cid = _campaign(args, campaign_id, session_id)
    store = store_mod.select_store(ctx)
    session = await _session(store, cid)

    liked = await store.fetch_candidates(cid, swipe="liked", lane=store_mod.LANE_SEED)
    if len(liked) < funnel_mod.MIN_SEED_POOL:
        return _dump(
            {
                "error": "seed_pool_too_small",
                "liked": len(liked),
                "minimum": funnel_mod.MIN_SEED_POOL,
                "next_step": (
                    "There are no liked seeds yet. Run generate_creator_filter → "
                    "search_creators and ask the user to like the creators that fit."
                ),
            }
        )
    by_handle = {r["handle"]: r for r in liked}
    try:
        batch = int(args.get("count") or funnel_mod.LOOKALIKE_BATCH)
    except (TypeError, ValueError):
        return _dump({"error": "count must be a number"})
    batch = max(1, min(batch, MAX_PULL_PER_CALL))
    per_seed = funnel_mod.lookalike_allocation(
        [r["handle"] for r in liked], batch=batch, offset=session.get("lookalikeRounds", 0)
    )

    client = _client()
    sem = asyncio.Semaphore(LOOKALIKE_CONCURRENCY)
    # IC Similar returns the same ranked list every time, so a second round on
    # the same seed has to ask for the next page or it only refetches dupes.
    pages = session.setdefault("lookalikePages", {})
    blocked = await store_mod.handles_blocked_by_other_campaigns(store, cid)

    async def _one(alloc: Dict[str, Any]) -> Dict[str, Any]:
        seed = by_handle.get(alloc["handle"])
        if seed is None:
            return {"seed": alloc["handle"], "error": "not a liked seed"}
        count = min(int(alloc["count"]), MAX_PULL_PER_CALL)
        if count <= 0:
            return {"seed": seed["handle"], "requested": 0, "fetched": 0, "staged": 0, "duplicates": 0}
        page = int(pages.get(seed["handle"], 0) or 0)
        async with sem:
            try:
                raw = await client.similar(
                    seed["platform"], seed["handle"], limit=count, page=page
                )
            except ic_mod.ICError as exc:
                return {"seed": seed["handle"], "error": f"ic_error {exc.status}: {exc.message}"}
        pages[seed["handle"]] = page + 1
        rows = []
        for item in raw:
            norm = ic_mod.normalize_creator(item, seed["platform"])
            if not norm["handle"]:
                continue
            rows.append(
                store_mod.new_candidate(
                    platform=seed["platform"],
                    handle=norm["handle"],
                    source=f"lookalike:{seed['handle']}",
                    lane=store_mod.LANE_OUTREACH,
                    # Straight into the final table — nothing to promote later.
                    status="pooled",
                    followers=norm["followers"],
                    engagement_rate=norm["engagement_rate"],
                    tags=norm["tags"],
                    payload=norm["payload"],
                )
            )
            await store.upsert_influencer(norm)
        rows = store_mod.omit_blocked(rows, blocked)
        result = await store.insert_candidates(cid, rows)
        return {
            "seed": seed["handle"],
            "requested": count,
            "page": page,
            "fetched": len(raw),
            "staged": len(result["added"]),
            "duplicates": result["duplicates"],
            "_fetched_raw": len(raw),
        }

    results = await asyncio.gather(*[_one(a) for a in per_seed])
    summary: List[Dict[str, Any]] = []
    total_added = 0
    total_dupes = 0
    fetched_total = 0
    for item in results:
        fetched_total += int(item.pop("_fetched_raw", 0) or 0)
        total_added += int(item.get("staged") or 0)
        total_dupes += int(item.get("duplicates") or 0)
        summary.append(item)

    totals = session.setdefault("dedupeTotals", {"new": 0, "duplicates": 0})
    totals["new"] += total_added
    totals["duplicates"] += total_dupes
    denom = totals["new"] + totals["duplicates"]
    if denom > 0:
        session.setdefault("observed", {})["uniqueRate"] = round(totals["new"] / denom, 3)
    session["creditsUsed"] = round(
        session.get("creditsUsed", 0.0) + fetched_total * ic_mod.CREDIT_PER_DISCOVERY_RESULT, 4
    )
    session["lookalikeRounds"] = session.get("lookalikeRounds", 0) + 1
    session["status"] = "expanding"
    await store.save_session(cid, session)
    pool = await _pool(store, cid, session)
    shortfall = pool["shortfall"]
    return _dump(
        {
            "ok": True,
            "perSeed": summary,
            "added": total_added,
            "duplicates": total_dupes,
            "observedUniqueRate": (session.get("observed") or {}).get("uniqueRate"),
            "pool": pool,
            "next_step": (
                f"{total_added} creators were added to the final candidate table "
                f"(now {pool['candidates']}, {pool['selected']} selected of "
                f"{pool['targetCandidates']}). Tell the user in one line and let them "
                "pick from the table. "
                + (
                    "Call generate_lookalikes again for 20 more when they ask."
                    if shortfall
                    else "Call calculate_top_up to close the round."
                )
            ),
        }
    )


# ---------------------------------------------------------------------------
# enrich_creator_emails


ENRICH_SCHEMA = {
    "name": "enrich_creator_emails",
    "description": (
        "Send final-table creators without a verified email to IC enrichment and "
        "classify them found / missing / failed (failed rows get exactly one "
        "retry on the next call). Found emails are stored on the shared "
        "influencer profile. OPTIONAL and off the critical path — sourcing "
        "completes on selected candidates, not on emails. Only call when the user "
        "explicitly asks for contact details; costs ~1 credit per creator, capped "
        "per call."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "limit": {
                "type": "integer",
                "description": f"Max creators to enrich this call (default {MAX_ENRICH_PER_CALL}).",
            },
            "campaign_id": {"type": "string"},
        },
    },
}


async def handle_enrich_creator_emails(
    args: Dict[str, Any],
    campaign_id: Optional[str] = None,
    session_id: Optional[str] = None,
    ctx: Any = None,
) -> str:
    cid = _campaign(args, campaign_id, session_id)
    client = _client()
    # Live enrichment costs ~1 credit per creator — hard-off unless explicitly
    # re-enabled (SOURCING_ENRICH=live). Mock stays free for tests/dev.
    if getattr(client, "mode", "mock") == "live" and not ic_mod.enrichment_enabled():
        return _dump(
            {
                "error": "enrichment_disabled",
                "hint": (
                    "Email enrichment is turned off in live mode (≈1 credit per "
                    "creator). Do NOT call this tool again. It is optional anyway — "
                    "carry on with the normal loop (search → swipe → "
                    "generate_lookalikes → calculate_top_up) and tell the user in "
                    "one line that email collection is currently disabled."
                ),
            }
        )
    store = store_mod.select_store(ctx)
    session = await _session(store, cid)

    pooled = [
        r
        for r in await store.fetch_candidates(cid, status="pooled", lane=store_mod.LANE_OUTREACH)
        if r["swipe"] != "passed"
    ]
    fresh = [r for r in pooled if r["email_status"] == "unknown"]
    retries = [r for r in pooled if r["email_status"] == "failed"]
    limit = min(int(args.get("limit") or MAX_ENRICH_PER_CALL), MAX_ENRICH_PER_CALL)
    targets = (fresh + retries)[:limit]
    if not targets:
        pool = await _pool(store, cid, session)
        return _dump(
            {
                "ok": True,
                "found": 0,
                "missing": 0,
                "failed": 0,
                "pool": pool,
                "next_step": "Nothing left to enrich — carry on with the normal loop.",
            }
        )

    # An account with no email cannot be contacted, so when require_email is on
    # it is passed rather than left on the list — the same rule own-search applies
    # at query time, here at enrich time for the pull-then-enrich lookalike path.
    require_email = sourcing_require_email()
    missing_update = {"email_status": "missing"}
    if require_email:
        missing_update["swipe"] = "passed"

    found = missing = failed = 0
    totals = session.setdefault("enrichTotals", {"found": 0, "missing": 0, "failed": 0})
    for row in targets:
        is_retry = row["email_status"] == "failed"
        try:
            result = await client.enrich(row["platform"], row["handle"])
            email = (result or {}).get("email")
        except ic_mod.ICError:
            email = None
            result = None
        key = [(row["platform"], row["canonical_handle"])]
        if result is None:
            if is_retry:
                # second failure — stop retrying, count as missing
                await store.update_candidates(cid, key, dict(missing_update))
                missing += 1
                totals["missing"] += 1
            else:
                await store.update_candidates(cid, key, {"email_status": "failed"})
                failed += 1
                totals["failed"] += 1
        elif email:
            await store.update_candidates(cid, key, {"email_status": "found", "email": email})
            await store.upsert_influencer(
                {
                    "platform": row["platform"],
                    "handle": row["handle"],
                    "email": email,
                    "followers": row["followers"],
                    "engagement_rate": row["engagement_rate"],
                    "tags": row["tags"],
                }
            )
            found += 1
            totals["found"] += 1
        else:
            await store.update_candidates(cid, key, dict(missing_update))
            missing += 1
            totals["missing"] += 1

    decided = totals["found"] + totals["missing"]
    if decided > 0:
        session.setdefault("observed", {})["emailRate"] = round(totals["found"] / decided, 3)
    session["creditsUsed"] = round(
        session.get("creditsUsed", 0.0) + len(targets) * ic_mod.CREDIT_PER_ENRICHMENT, 4
    )
    await store.save_session(cid, session)
    pool = await _pool(store, cid, session)
    return _dump(
        {
            "ok": True,
            "found": found,
            "missing": missing,
            "failed": failed,
            "observedEmailRate": (session.get("observed") or {}).get("emailRate"),
            "pool": pool,
            "next_step": (
                f"{found} email(s) found. Report it in one line; the target is measured on "
                "selected candidates, so call calculate_top_up only to check that."
            ),
        }
    )


# ---------------------------------------------------------------------------
# calculate_top_up


TOPUP_SCHEMA = {
    "name": "calculate_top_up",
    "description": (
        "Compare the creators the user has SELECTED in the final candidate table "
        "against the target. If short, says how many more are needed and how many "
        "lookalike rounds that is. If met, marks the sourcing session done. Call "
        "at the end of every expansion round. Email is reported but never gates "
        "completion."
    ),
    "parameters": {
        "type": "object",
        "properties": {"campaign_id": {"type": "string"}},
    },
}


async def handle_calculate_top_up(
    args: Dict[str, Any],
    campaign_id: Optional[str] = None,
    session_id: Optional[str] = None,
    ctx: Any = None,
) -> str:
    cid = _campaign(args, campaign_id, session_id)
    store = store_mod.select_store(ctx)
    session = await _session(store, cid)
    if not session.get("targetCandidates"):
        return _dump(
            {
                "error": "no_target_yet",
                "next_step": "Call generate_creator_filter with the budget first — it sets the target.",
            }
        )
    pool = await _pool(store, cid, session)
    if pool["shortfall"] <= 0:
        session["status"] = "done"
        await store.save_session(cid, session)
        return _dump(
            {
                "ok": True,
                "done": True,
                "pool": pool,
                "next_step": (
                    f"Report success in one line: {pool['selected']} creators selected vs "
                    f"target {pool['targetCandidates']}."
                ),
            }
        )
    unreviewed = pool["pendingOutreach"]
    rounds = -(-pool["shortfall"] // funnel_mod.LOOKALIKE_BATCH)
    session["status"] = "expanding"
    await store.save_session(cid, session)
    return _dump(
        {
            "ok": True,
            "done": False,
            "pool": pool,
            "roundsNeeded": rounds,
            "next_step": (
                f"{pool['selected']}/{pool['targetCandidates']} selected — {pool['shortfall']} short. "
                + (
                    f"There are still {unreviewed} unreviewed candidates in the table: ask the "
                    "user to go through those first."
                    if unreviewed
                    else f"The table is fully reviewed: call generate_lookalikes for 20 more "
                    f"(about {rounds} more round(s) at this rate)."
                )
            ),
        }
    )


# ---------------------------------------------------------------------------
# funnel model


MODEL_GET_SCHEMA = {
    "name": "funnel_model_get",
    "description": (
        "Read the funnel rate model: per-tier follower bands, contact→collaboration "
        "rates, email-found rates, unit costs, plus the lookalike unique rate. Call "
        "when explaining how a budget became a target, or before proposing a model "
        "change. Read-only."
    ),
    "parameters": {"type": "object", "properties": {}},
}


MODEL_UPDATE_SCHEMA = {
    "name": "funnel_model_update",
    "description": (
        "Update the funnel rate model — one tier's rates (collabRate, emailRate, "
        "unitCostUsd, followers) and/or the global uniqueRate — with a mandatory "
        "note explaining why. Only call after the user confirmed the change (they "
        "asked for it, or you proposed it because observed rates diverged and they "
        "agreed). Recomputes the current session's target if a budget is set."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "tier": {"type": "string", "enum": list(funnel_mod.TIERS)},
            "rates": {
                "type": "object",
                "description": "Fields to change on that tier, e.g. {'collabRate': 0.12}.",
                "additionalProperties": True,
            },
            "unique_rate": {"type": "number", "description": "New global lookalike unique rate (0-1)."},
            "note": {"type": "string", "description": "Why the model is changing. Required."},
            "campaign_id": {"type": "string"},
        },
        "required": ["note"],
    },
}


async def handle_funnel_model_get(
    args: Dict[str, Any],
    campaign_id: Optional[str] = None,
    session_id: Optional[str] = None,
    ctx: Any = None,
) -> str:
    store = store_mod.select_store(ctx)
    model = await store.get_rate_model()
    return _dump({"ok": True, "model": model})


async def handle_funnel_model_update(
    args: Dict[str, Any],
    campaign_id: Optional[str] = None,
    session_id: Optional[str] = None,
    ctx: Any = None,
) -> str:
    note = (args.get("note") or "").strip()
    if not note:
        return _dump({"error": "note is required — say why the model is changing"})
    tier = args.get("tier")
    rates = args.get("rates")
    unique_rate = args.get("unique_rate")
    if not rates and unique_rate is None:
        return _dump({"error": "nothing to update — pass rates and/or unique_rate"})
    if rates and not tier:
        return _dump({"error": "rates need a tier"})
    error = funnel_mod.validate_model_patch(tier, rates, unique_rate)
    if error:
        return _dump({"error": error})

    store = store_mod.select_store(ctx)
    model = await store.get_rate_model()
    updated = funnel_mod.apply_model_patch(
        model, tier=tier, rates=rates, unique_rate=unique_rate, note=note
    )
    await store.save_rate_model(updated)

    retargeted = None
    cid = _campaign(args, campaign_id, session_id)
    session = await store.load_session(cid)
    if session and session.get("budgetUsd") and not session.get("realisticPlan"):
        plan = funnel_mod.plan_targets(
            float(session["budgetUsd"]), updated, tier=session.get("tier")
        )
        session.update(
            {
                "tier": plan["tier"],
                "partnersNeeded": plan["partnersNeeded"],
                "targetCandidates": plan["targetCandidates"],
                "targetRationale": plan["rationale"],
            }
        )
        await store.save_session(cid, session)
        retargeted = {
            "targetCandidates": plan["targetCandidates"],
            "partnersNeeded": plan["partnersNeeded"],
            "rationale": plan["rationale"],
        }

    return _dump({"ok": True, "model": updated, "retargeted": retargeted})


# ---------------------------------------------------------------------------
# Own collected data
#
# The graph tables hold accounts we crawled ourselves: no API call, no credit,
# and every field the brief filters on is already there. What they do not hold
# is video captions, so one of the brief's three exploration axes cannot be
# searched here — said out loud in the result rather than quietly skipped.
# ---------------------------------------------------------------------------

OWN_SEARCH_SCHEMA = {
    "name": "search_own_creators",
    "description": (
        "Find campaign candidates in our own collected TikTok data. Reads the "
        "final brief for the tier, the market and the keywords, runs one query "
        "per keyword combination plus one for the bare pool so you can see "
        "which words found people, and files what it finds as this campaign's "
        "candidates. It lists as many people as the plan sends emails, best "
        "first, and skips anyone already on the board — so call it again after "
        "the user has passed on some and it brings the next ones down. Costs "
        "nothing and hits no external API. Refuses with `brief_not_final` "
        "until the brief is confirmed. A beauty product is searched among "
        "beauty-tagged accounts, whatever the follower count. Seeding and "
        "no-budget campaigns are ordered smallest-first, so the sub-10,000 "
        "accounts come first. When a paid tier band finds nobody it "
        "auto-relaxes (widen follower band → soften UGC) and reports what it "
        "relaxed in `relaxed`. Never invent candidates."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "campaign_id": {"type": "string", "description": "Defaults to the bound campaign."},
            "keywords": {
                "type": "array",
                "items": {"type": "string"},
                "description": (
                    "Override the brief's keywords for this run — use when the user "
                    "agreed to try different words. Omit to use the brief."
                ),
            },
            "metros": {
                "type": "array",
                "items": {"type": "string"},
                "description": (
                    "Override the region for this run (la, california, new_york, "
                    "miami, other). Omit to use the brief's market."
                ),
            },
        },
        "required": [],
    },
}

#: Brief market values that mean "anywhere in the US", where narrowing to a
#: metro would be the tool inventing a constraint the user did not state.
_US_WIDE = {"united states", "us", "usa"}

#: No cash budget: stay under this follower count and take the smallest first.
#: The paid-tier table starts at 1,000, which is the wrong direction when the
#: brand is not paying a fee.
UNFUNDED_MAX_FOLLOWERS = 1_000
#: How many people to put on the board when the brief names no headcount either.
UNFUNDED_CANDIDATES = 20

# Same English words the crawl uses to set ``is_beauty``, plus the cosmetic
# categories market research already treats as beauty (sunscreen, serum, …)
# and the Korean words a brief's product line is written in. Matched on the
# product, not on the search keywords — a nutrition keyword must not pull a
# beauty campaign off the beauty tag. ``sun`` alone is only read on the
# product name: "Avocool Sun" is suncare, "fun in the sun" in a creator
# sentence is not.
_BEAUTY_PRODUCT = re.compile(
    r"\b(?:beauty|skincare|skin\s*care|makeup|mua|cosmetics|cosmetic|haircare|"
    r"hair\s*care|esthetician|glam|grwm|lashes|brows|nails|fragrance|perfume|"
    r"sunscreen|sunblock|suncare|sun\s*care|sun\s*cream|suncream|spf|"
    r"serum|toner|cleanser|moisturizer|moisturiser)\b"
    r"|뷰티|스킨\s*케어|화장품|메이크업|향수|선크림|선케어|썬크림|자외선|세럼|토너|클렌저",
    re.IGNORECASE,
)
_BEAUTY_PRODUCT_NAME = re.compile(r"\bsun\b", re.IGNORECASE)

#: Brief keywords that name a different niche. A beauty product searched with
#: these returns wellness and nutrition accounts, which is the wrong category.
_NOT_BEAUTY_NICHE = frozenset(
    {
        "wellness",
        "health",
        "nutrition",
        "coach",
        "fitness",
        "supplement",
        "supplements",
        "sleep",
        "recovery",
        "food",
        "gym",
        "workout",
        "diet",
        "웰니스",
        "건강",
        "영양",
        "영양제",
        "피트니스",
    }
)


def _sourcing_flag(name: str, default: bool) -> bool:
    """Same switches as ``Config.sourcing_include_beauty`` / ``sourcing_require_email``.

    Read at search time so a running process picks up the env without importing
    the whole config (that import requires ``DATABASE_URL``).
    """
    raw = os.environ.get(name)
    if raw is None or not raw.strip():
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def sourcing_include_beauty() -> bool:
    """Default on. The collected accounts are beauty-tagged, so every brief
    sources from that pool unless the flag is turned off for a non-beauty product."""
    return _sourcing_flag("SOURCING_INCLUDE_BEAUTY", True)


def _gmv_bound(raw: Any) -> Optional[float]:
    text = str(raw or "").strip().replace(",", "").replace("$", "")
    if not text:
        return None
    try:
        amount = float(text)
    except ValueError:
        return None
    return amount if amount >= 0 else None


def _gmv_levels(raw: Any) -> List[int]:
    levels: List[int] = []
    for part in str(raw or "").replace(" ", "").split(","):
        if not part.isdigit():
            continue
        level = int(part)
        if 0 <= level <= 7 and level not in levels:
            levels.append(level)
    return sorted(levels)


def _payload_flag(row: Dict[str, Any], key: str) -> bool:
    payload = row.get("payload") or {}
    if isinstance(payload, str):
        try:
            payload = json.loads(payload)
        except json.JSONDecodeError:
            return False
    return bool(isinstance(payload, dict) and payload.get(key))


def search_is_beauty(fields: Dict[str, Any], criteria: Dict[str, Any]) -> bool:
    """Forced on for now: every search runs against the beauty pool, whatever the
    product or the flag. Our collected accounts are beauty-tagged and that is the
    only pool we want to source from right now, so this ignores
    ``product_is_beauty`` / ``sourcing_include_beauty`` and always returns True.
    """
    return True


def sourcing_require_email() -> bool:
    """Default on. An account with no email does not fill a slot."""
    return _sourcing_flag("SOURCING_REQUIRE_EMAIL", True)


def product_is_beauty(fields: Dict[str, Any], criteria: Dict[str, Any]) -> bool:
    """True when the thing being promoted is a beauty product.

    The product line is the signal. Creator-profile text is included because
    that sentence is the niche the brief committed to ("beauty creators
    posting skincare routines") when the product name itself is a brand SKU.
    """
    profile = ((criteria.get("creator_profile") or {}).get("params") or {}).get("text") or ""
    product = str(fields.get("product") or "")
    text = f"{product} {profile}"
    if _BEAUTY_PRODUCT.search(text):
        return True
    return _BEAUTY_PRODUCT_NAME.search(product) is not None


def _unfunded_plan(fields: Dict[str, Any]) -> Dict[str, Any]:
    """Headcount for a campaign with no cash budget. Smallest accounts, not the tier table."""
    named = _planner().parse_creator_count(fields.get("creator_count"))
    count = named if named and named > 0 else UNFUNDED_CANDIDATES
    return {
        "tier": "nano",
        "partnersNeeded": count,
        "targetCandidates": count,
        "rationale": (
            f"예산이 없어 팔로워 {UNFUNDED_MAX_FOLLOWERS:,}명 미만에서 "
            "가장 적은 사람부터 뽑습니다."
        ),
    }


def _graph_store(ctx: Any) -> Any:
    """The graph read through the agent's own pool, or None without one."""
    session_store = getattr(ctx, "store", None) if ctx is not None else None
    if session_store is None:
        return None
    try:
        pool = session_store.pool
    except Exception:  # noqa: BLE001 - store exists but is not connected
        return None
    if pool is None:
        return None
    from ascent.graph.store import PgGraphStore

    return PgGraphStore.from_pool(pool)


def _metros_from_brief(criteria: Dict[str, Any]) -> List[str]:
    """Metro filter, or empty for "anywhere". Never guesses a city."""
    params = (criteria.get("market") or {}).get("params") or {}
    countries = [c.lower() for c in criteria_mod.crit.market_locations(params)]
    if not countries or any(c in _US_WIDE for c in countries):
        return []
    return []


def _keyword_combos(criteria: Dict[str, Any], override: Optional[List[str]]) -> List[List[str]]:
    """One combination per keyword: each is its own query, its own result.

    Combining them into a single OR would answer "how many in total" and lose
    "which word worked", which is the only thing that tells the user what to
    change next.
    """
    if override:
        return [[w.strip()] for w in override if w and w.strip()]
    words: List[str] = []
    for axis in ("bio_keywords", "topics"):
        params = (criteria.get(axis) or {}).get("params") or {}
        for raw in params.get("keywords") or params.get("hashtags") or []:
            word = str(raw).strip().lstrip("#")
            if word and word not in words:
                words.append(word)
    # The unkeyworded query always runs alongside them, and is the only combo
    # when there are no keywords. It is the pool itself: without it a narrow
    # keyword set decides how many people reach the board when everyone in the
    # tag was available the whole time.
    return [[w] for w in words] + [[]]


def _beauty_keyword_combos(combos: List[List[str]]) -> List[List[str]]:
    """Drop niche words that are not beauty, keeping the bare-tag combo last."""
    kept: List[List[str]] = []
    for words in combos:
        if not words:
            continue
        if any(w.strip().lower().lstrip("#") in _NOT_BEAUTY_NICHE for w in words):
            continue
        kept.append(words)
    return kept + [[]]


#: Follower bands in size order. Widening walks outward from the brief tier.
_TIER_ORDER: Tuple[str, ...] = ("nano", "micro", "mid", "macro", "mega")


def _widened_band(tier: str, radius: int) -> Tuple[int, int]:
    """Follower floor/ceiling covering ``tier`` ± ``radius`` neighbours."""
    bands = criteria_mod.crit.TIER_BANDS
    if tier not in bands:
        tier = "nano"
    i = _TIER_ORDER.index(tier) if tier in _TIER_ORDER else 0
    lo_name = _TIER_ORDER[max(0, i - radius)]
    hi_name = _TIER_ORDER[min(len(_TIER_ORDER) - 1, i + radius)]
    return bands[lo_name][0], bands[hi_name][1]


def _topic_list(raw: Any) -> List[str]:
    """The graph's ``topics`` as a list of words.

    The column arrives as a JSON-encoded string as often as a list, and
    iterating a string stores it one character per tag.
    """
    if isinstance(raw, str):
        text = raw.strip()
        try:
            raw = json.loads(text) if text.startswith("[") else text.split(",")
        except ValueError:
            raw = text.split(",")
    if not isinstance(raw, list):
        return []
    return [t.strip() for t in raw if isinstance(t, str) and t.strip()]


def _append_unique(
    picked: List[Dict[str, Any]],
    seen: set[str],
    rows: List[Dict[str, Any]],
    *,
    label: str,
    need: int,
) -> int:
    """Append up to ``need`` unseen rows; return how many were added."""
    added = 0
    for row in rows:
        if added >= need:
            break
        username = store_mod.canonical_handle(str(row.get("username") or ""))
        if not username or username in seen:
            continue
        seen.add(username)
        picked.append({**row, "_combo": label})
        added += 1
    return added


async def handle_search_own_creators(
    args: Dict[str, Any],
    campaign_id: Optional[str] = None,
    session_id: Optional[str] = None,
    ctx: Any = None,
) -> str:
    cid = _campaign(args, campaign_id, session_id)
    store = store_mod.select_store(ctx)
    session = await _session(store, cid)
    model = await store.get_rate_model()

    brief = brief_override if brief_override is not None else await store_mod.load_brief(store, cid)
    if not isinstance(brief, dict) or brief.get("status") != "final":
        return _dump(
            {
                "error": "brief_not_final",
                "brief_status": (brief or {}).get("status") if isinstance(brief, dict) else None,
                "next_step": (
                    "There is no confirmed brief yet, so there is nothing to search "
                    "for. Finish the proposal and create the brief first."
                ),
            }
        )
    if await store_mod.campaign_stage(store, cid) == "draft":
        return _dump(
            {
                "error": "brief_not_confirmed",
                "next_step": (
                    "The user has not confirmed the brief yet — they review and "
                    "edit it on the card first. Nothing was searched. Do not call "
                    "campaign_brief_ready on your own; wait for their Okay on the "
                    "brief, then signup_form_write, campaign_brief_ready and "
                    "search_own_creators."
                ),
            }
        )

    fields = brief.get("fields") or {}
    criteria = brief.get("criteria") or {}

    budget = session.get("budgetUsd") or budget_usd_from_brief(fields.get("budget"))
    # Beauty is forced on for now: every search runs against the beauty-tagged
    # pool (email required), whatever the product or the flag.
    beauty = search_is_beauty(fields, criteria)
    require_email = sourcing_require_email()
    # Set on the brief. Absent searches the collected pool. Kalodata keeps
    # accounts that have a GMV figure; the email rule below still applies.
    kalodata = str(fields.get("creator_source") or "").strip().lower() == "kalodata"
    unfunded = not budget

    want_tier = ((criteria.get("creator_tier") or {}).get("params") or {}).get("tier")
    mailboxes = await _mailbox_count(ctx, cid)
    if unfunded:
        plan = _unfunded_plan(fields)
        session.update(
            {
                "budgetUsd": None,
                "tier": plan["tier"],
                "partnersNeeded": plan["partnersNeeded"],
                "targetCandidates": plan["targetCandidates"],
                "targetRationale": plan["rationale"],
                "realisticPlan": None,
                "preferSmallest": True,
            }
        )
    else:
        plan = _assign_plan(session, fields, float(budget), model, want_tier, mailboxes)
        session["preferSmallest"] = False

    graph = _graph_store(ctx)
    if graph is None:
        return _dump(
            {
                "error": "graph_unavailable",
                "next_step": (
                    "The collected-creator tables are not reachable from this chat. "
                    "Tell the user the search cannot run and do not invent candidates."
                ),
            }
        )

    smallest_first = unfunded or bool(session.get("seeding"))
    if unfunded:
        lo, hi = 0, UNFUNDED_MAX_FOLLOWERS
    elif session.get("seeding"):
        # A gift has no follower ceiling, so seeding searches the whole pool
        # and expresses the preference in the ordering instead: smallest
        # first, which puts the sub-10,000 accounts that actually accept a
        # gift at the top and still leaves the bigger ones on the board. As a
        # hard band it capped the list at whoever happened to be under 10,000.
        lo, hi = 0, 0
        session["preferSmallest"] = True
    else:
        lo, hi = criteria_mod.crit.TIER_BANDS[plan["tier"]]
    metros = args.get("metros") or _metros_from_brief(criteria)
    combos = _keyword_combos(criteria, args.get("keywords"))
    if beauty:
        combos = _beauty_keyword_combos(combos)
    target = int(plan["targetCandidates"])

    # The plan sizes the board. `target` is how many emails this campaign
    # sends; the board holds twice that so there is room to cut, and the
    # surplus past it is never contacted. Handles already filed are excluded
    # rather than re-fetched, so a run after the user has passed on some of
    # them tops the list back up with the next ones down.
    board_target = target * LONG_LIST_MULTIPLE
    prior = await store.fetch_candidates(cid)
    seen: set[str] = {
        store_mod.canonical_handle(r["handle"])
        for r in prior
        if r.get("platform") == "tiktok" and r.get("handle")
    }
    seen.discard("")
    seen.update(await store_mod.handles_blocked_by_other_campaigns(store, cid))
    prior_pool = store_mod.pool_status(prior, target)
    on_board = int(prior_pool["candidates"])
    if kalodata:
        # A board filled from the crawl is not this list. Count only people
        # this filter already added, so switching to Kalodata still searches.
        on_board = sum(
            1
            for r in prior
            if r.get("lane") == store_mod.LANE_OUTREACH
            and r.get("status") != "duplicate"
            and r.get("swipe") != "passed"
            and _payload_flag(r, "kalodata")
        )
    need = max(0, min(board_target - on_board, OWN_SEARCH_MAX))
    if need <= 0:
        session["status"] = "done" if prior_pool["shortfall"] <= 0 else "expanding"
        await store.save_session(cid, session)
        return _dump(
            {
                "ok": True,
                "added": 0,
                "duplicates": 0,
                "pool": prior_pool,
                "target": {
                    "tier": plan["tier"],
                    "partnersNeeded": plan["partnersNeeded"],
                    "targetCandidates": target,
                    "longList": board_target,
                    "rationale": plan["rationale"],
                },
                "next_step": (
                    f"The board already holds {on_board} candidates, which is the "
                    f"long list of {board_target} for a plan that emails {target}. "
                    "Nothing was searched. Tell the user to review the list; "
                    "searching again only helps once some of them have been "
                    "passed on."
                ),
            }
        )

    # Kalodata rows carry GMV, not the crawl's beauty tag or a video count.
    # The tag filters would hide that list. Email does not: the level-0 file
    # has almost no addresses, and requiring one hid the level.
    # A typed range and a chosen level both have to match. Low above high swaps.
    gmv_min = _gmv_bound(fields.get("kalodata_gmv_min")) if kalodata else None
    gmv_max = _gmv_bound(fields.get("kalodata_gmv_max")) if kalodata else None
    if gmv_min is not None and gmv_max is not None and gmv_min > gmv_max:
        gmv_min, gmv_max = gmv_max, gmv_min
    query = {
        # The beauty tag is the pool. `is_ugc` is a second guess layered on
        # top of it, read off the bio text, and most beauty creators never
        # write "UGC" there — requiring both is what turned a pool of
        # hundreds into a list of fifty.
        "require_ugc": False if kalodata else not beauty,
        "require_beauty": False if kalodata else beauty,
        "require_email": False if kalodata else require_email,
        "require_kalodata": kalodata,
        "kalodata_gmv_min": gmv_min,
        "kalodata_gmv_max": gmv_max,
        "kalodata_levels": _gmv_levels(fields.get("kalodata_levels")) if kalodata else [],
        "prefer_smallest": smallest_first,
    }

    # One query per combination, then take from them in turn, so the
    # per-combination counts stay meaningful and no single word can fill the
    # board on its own.
    per_combo: List[Dict[str, Any]] = []
    buckets: List[List[Dict[str, Any]]] = []
    for words in combos:
        rows = await graph.campaign_candidates(
            min_followers=lo,
            max_followers=hi,
            keywords=words,
            metros=metros,
            limit=need,
            exclude=seen,
            **query,
        )
        if beauty and not words:
            label = "beauty"
        else:
            label = " × ".join(words) if words else "키워드 없음"
        per_combo.append({"keywords": words, "label": label, "found": len(rows)})
        buckets.append(rows)

    picked: List[Dict[str, Any]] = []
    for depth in range(max((len(b) for b in buckets), default=0)):
        if len(picked) >= need:
            break
        for bucket, combo in zip(buckets, per_combo):
            if depth >= len(bucket) or len(picked) >= need:
                continue
            row = bucket[depth]
            username = store_mod.canonical_handle(str(row.get("username") or ""))
            if not username or username in seen:
                continue
            seen.add(username)
            picked.append({**row, "_combo": combo["label"]})
    if smallest_first:
        # Interleaving by combination leaves the order roughly ascending;
        # this makes it exactly so, so the board opens on the accounts most
        # likely to accept a gift.
        picked.sort(key=lambda r: int(r.get("followers") or 0))

    # Auto-relax so too narrow a tier never leaves the board empty. Ladder:
    # widen the follower band → soften is_ugc. Each step is recorded so Kaya
    # can say what changed. Dropping the keywords is not a rung any more —
    # the unkeyworded pool is in every batch already.
    relaxed: List[str] = []
    band_lo, band_hi = lo, hi

    if len(picked) < need and hi:
        for radius in range(1, len(_TIER_ORDER)):
            wlo, whi = _widened_band(plan["tier"], radius)
            if (wlo, whi) == (band_lo, band_hi):
                continue
            short = need - len(picked)
            fill = await graph.campaign_candidates(
                min_followers=wlo,
                max_followers=whi,
                keywords=[],
                metros=metros,
                limit=short,
                exclude=seen,
                **query,
            )
            label = f"티어 확대({wlo}–{whi})"
            added = _append_unique(picked, seen, fill, label=label, need=short)
            band_lo, band_hi = wlo, whi
            if added:
                relaxed.append(f"팔로워 범위 확대 ({wlo}–{whi})")
                per_combo.append(
                    {"keywords": [], "label": label, "found": added, "relaxed": True}
                )
            if len(picked) >= need:
                break

    if len(picked) < need and query["require_ugc"]:
        short = need - len(picked)
        fill = await graph.campaign_candidates(
            min_followers=band_lo,
            max_followers=band_hi,
            keywords=[],
            metros=metros,
            limit=short,
            exclude=seen,
            **{**query, "require_ugc": False},
        )
        added = _append_unique(picked, seen, fill, label="UGC 해제(완화)", need=short)
        if added:
            relaxed.append("UGC 분류 조건 해제")
            per_combo.append(
                {"keywords": [], "label": "UGC 해제(완화)", "found": added, "relaxed": True}
            )

    rows = [
        store_mod.new_candidate(
            platform="tiktok",
            handle=row["username"],
            source=f"own:{row['_combo']}",
            status="pooled",
            lane=store_mod.LANE_OUTREACH,
            followers=int(row.get("followers") or 0),
            # The graph stores engagement as a percent; every candidate reader
            # downstream treats this field as a fraction and multiplies by 100.
            engagement_rate=float(row.get("engagement_rate") or 0.0) / 100.0,
            tags=_topic_list(row.get("topics")),
            payload={
                "name": row.get("name"),
                "city": row.get("city"),
                "metro": row.get("metro"),
                "email": row.get("email"),
                "avatarUrl": row.get("avatar_url"),
                "bioLink": row.get("bio_link"),
                "kalodata": kalodata,
            },
        )
        for row in picked
    ]
    # Pending on arrival. The person reviews the list (one by one, or asks the
    # screen to select all). Auto-liking would skip that gate and make the plan
    # card read as already filled.
    for row, src in zip(rows, picked):
        if src.get("email"):
            row["email"] = src["email"]
            row["email_status"] = "found"
    result = await store.insert_candidates(cid, rows)

    all_rows = await store.fetch_candidates(cid)
    pool = store_mod.pool_status(all_rows, target)
    session["status"] = "done" if pool["shortfall"] <= 0 else "expanding"

    # Persist the per-combination counts the same way the filter flow does, so
    # the plan card reads them from one place. A combination that found nobody
    # is written too — it is the row that says which keyword to drop.
    history = session.get("filterHistory")
    if not isinstance(history, list):
        history = []
    history.append(
        {
            "version": len(history) + 1,
            "source": "own",
            "relaxed": list(relaxed),
            "combos": [
                {
                    "key": f"own:{c['label']}",
                    "label": c["label"],
                    "total": c["found"],
                    "searches": 1,
                }
                for c in per_combo
            ],
        }
    )
    session["filterHistory"] = history
    await store.save_session(cid, session)

    with_email = sum(1 for r in picked if r.get("email"))
    found = int(pool.get("candidates") or 0)
    found_shortfall = max(0, target - found)
    out: Dict[str, Any] = {
        "ok": True,
        "target": {
            "tier": plan["tier"],
            "partnersNeeded": plan["partnersNeeded"],
            "targetCandidates": target,
            "longList": board_target,
            "rationale": plan["rationale"],
            **(
                {"realisticPlan": session["realisticPlan"]}
                if session.get("realisticPlan")
                else {}
            ),
        },
        "perCombo": per_combo,
        "relaxed": relaxed,
        "beautyOnly": beauty,
        "preferSmallest": smallest_first,
        "added": len(result["added"]),
        "duplicates": result["duplicates"],
        "withEmail": with_email,
        "pool": pool,
        "notSearched": {
            "content_keywords": (
                "Our collected data is account-level — there are no video captions, "
                "so this axis was not searched. Say so if you report the numbers."
            )
        },
    }
    if found_shortfall > 0:
        out["shortfall"] = found_shortfall
        out["next_step"] = (
            "Still short after auto-relax. Report how many came from each "
            f"combination, what was relaxed ({', '.join(relaxed) or 'nothing'}), "
            f"and that {found_shortfall} are still missing. The collected graph "
            "may simply not have more people in this band — say so, and never "
            "change the budget or invent candidates."
        )
    elif relaxed:
        out["next_step"] = (
            "Candidates are on the card as 선정 대기. The strict brief filters "
            f"were short, so the search auto-relaxed: {', '.join(relaxed)}. "
            "Report the count, how many have an email, which keywords found "
            "people, and what was relaxed. The user reviews them one by one or "
            "asks the screen to select all. Do not swipe."
        )
    else:
        out["next_step"] = (
            "Candidates are on the card as 선정 대기 — a long list of about "
            f"{board_target}, twice the {target} emails the plan sends, so there "
            "is room to cut. Report the count, how many have an email, and which "
            f"combinations found them. Say that at most {target} can be selected. "
            "The user reviews them one by one or asks the screen to select all. "
            "Do not swipe. If they pass on some, call this again — it skips "
            "whoever is already listed and brings the next ones down."
        )
    selection = []
    if beauty:
        selection.append(
            "Only beauty-tagged accounts were included, including on the relaxed fills."
        )
    if require_email:
        selection.append("Only accounts that already have an email were included.")
    if unfunded:
        selection.append(
            f"There is no budget, so accounts under {UNFUNDED_MAX_FOLLOWERS:,} followers were taken smallest-first."
        )
    if selection:
        out["next_step"] = out["next_step"] + " " + " ".join(selection)
    return _dump(out)


# ---------------------------------------------------------------------------
# register


#: Reached the InsightIQ discovery API. Candidates now come from the TikTok
#: data we collected ourselves (`search_own_creators`), which costs nothing and
#: carries the email, so these are no longer registered — an unregistered tool
#: is one the model cannot spend money with. The handlers and their tests stay
#: put: the code is the record of how that integration worked, and deleting it
#: is a separate decision from stopping the calls.
_RETIRED_INSIGHTIQ_TOOLS = (
    "generate_creator_filter",
    "search_creators",
    "generate_lookalikes",
    "enrich_creator_emails",
)


def register(ctx: Any) -> None:
    tools = [
        (EXTRACT_SCHEMA, handle_extract_brand_signals, "🔎"),
        (OWN_SEARCH_SCHEMA, handle_search_own_creators, "🗂️"),
        (FEEDBACK_SCHEMA, handle_process_swipe_feedback, "💛"),
        (TOPUP_SCHEMA, handle_calculate_top_up, "🎯"),
        (MODEL_GET_SCHEMA, handle_funnel_model_get, "📊"),
        (MODEL_UPDATE_SCHEMA, handle_funnel_model_update, "🛠️"),
    ]
    for schema, handler, emoji in tools:
        ctx.register_tool(schema["name"], TOOLSET, schema, handler, emoji=emoji)
