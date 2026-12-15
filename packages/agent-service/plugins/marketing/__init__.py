"""marketing plugin — the kit library, exposed as small tools.

Nothing is implemented here. Every handler is a thin wrapper over this
plugin's ``kit/`` package: load the kit, apply one judgment, check it, save. The
grammar the tools enforce is the product's grammar —

    propose (free, autonomous) → person ok → execute → review

— and the gates live in the handlers as **write-time state checks**, not in
the prompt: ``marketing_produce_*`` refuses a brief that is not ``approved``,
``marketing_add_creator`` fills a proposed or approved mission's pool (the
person picks candidates one by one from a proposed mission's list),
``marketing_set_creator_message`` refuses a candidate the person has not kept,
and every English text is screened against the research brief's banned
wording. A model that skips a step is refused with the reason and the current
state, so it can fix itself.

Missions are keyed by name; a second write with the same name replaces the
mission — but only while it is still ``proposed``. After a person approved it,
the brief they approved is what runs: change of mind means drop + re-propose,
or a ``redo`` at review time.

Every write emits a ``marketing.kit`` event carrying what changed and the
kit's status line, so a screen can fill in as the kit is written.
"""

from __future__ import annotations

import json
import logging
from typing import Any, Callable, Dict, Optional

from pydantic import ValidationError

from .kit import (
    CHANNELS,
    MISSION_STATUSES,
    PUBLISH_CHANNELS,
    RETAILER_KINDS,
    AssetMission,
    CreatorCandidate,
    CreatorMission,
    FileKitStore,
    Goal,
    KitPointerStore,
    MarketingKit,
    ProduceError,
    PublishRecord,
    RetailerCandidate,
    RetailerMission,
    SellingPoint,
    default_kit_store,
    default_pointer_store,
    produce_still,
    produce_video,
    screen_from_brief,
)
from .kit.schema import ALLOWED_TRANSITIONS, _norm

# The brief store lives in the market-research plugin. Marketing loads after
# it (directory order), so the package is already on sys.modules in production;
# tests that import this file directly fall back to a path load.
try:
    from hermes_plugins.market_research.research.store import FileBriefStore, brief_id_for
    from hermes_plugins.market_research.research.store import default_store as default_brief_store
except ImportError:  # pragma: no cover - plugin imported outside the loader
    import sys
    from pathlib import Path

    _mr = Path(__file__).resolve().parent.parent / "market-research"
    if str(_mr) not in sys.path:
        sys.path.insert(0, str(_mr))
    from research.store import FileBriefStore, brief_id_for  # type: ignore  # noqa: E402
    from research.store import default_store as default_brief_store  # type: ignore  # noqa: E402

logger = logging.getLogger("ascent.plugins.marketing")

TOOLSET = "marketing"

_KIT_SECTIONS = ("summary", "goal", "selling_points", "missions", "gaps")

_dumps = json.dumps


def _dump(payload: Dict[str, Any]) -> str:
    return _dumps(payload, ensure_ascii=False, default=str)


def _emit(ctx: Any, event: Dict[str, Any]) -> None:
    if ctx is None:
        return
    try:
        from ascent.agent.tool_executor import emit_event

        emit_event(ctx, event)
    except Exception:  # noqa: BLE001 - progress is cosmetic, never a failed tool
        logger.debug("[marketing] could not emit %s", event.get("type"), exc_info=True)


def _emit_kit(ctx: Any, kit: MarketingKit, changed: str, mission: str = "") -> None:
    _emit(
        ctx,
        {
            "type": "marketing.kit",
            "kitId": kit.brief_id,
            "changed": changed,
            "mission": mission,
            "line": kit.status_line(),
            "summary": kit.summary(),
        },
    )


_kits: Optional[FileKitStore] = None
_pointers: Optional[KitPointerStore] = None
_briefs: Optional[FileBriefStore] = None


def _kit_store() -> FileKitStore:
    global _kits
    if _kits is None:
        _kits = default_kit_store()
    return _kits


def _pointer_store() -> KitPointerStore:
    global _pointers
    if _pointers is None:
        _pointers = default_pointer_store()
    return _pointers


def _brief_store() -> FileBriefStore:
    global _briefs
    if _briefs is None:
        _briefs = default_brief_store()
    return _briefs


def _session(kw: Dict[str, Any]) -> str:
    ctx = kw.get("ctx")
    return str(getattr(ctx, "session_key", "") or "")


_NO_KIT = {
    "error": "no_kit",
    "next_step": "No kit is open for this session — call marketing_kit_open(brief_id) first.",
}


async def _open_kit(kw: Dict[str, Any]) -> tuple[Optional[MarketingKit], Optional[Dict[str, Any]]]:
    """The session's kit, or the refusal payload that says why not."""
    session = _session(kw)
    if not session:
        return None, {"error": "no_session"}
    kit_id = _pointer_store().get(session)
    if not kit_id:
        return None, dict(_NO_KIT)
    kit = await _kit_store().load(kit_id)
    if kit is None:
        return None, {
            "error": "kit_unreadable",
            "kit_id": kit_id,
            "next_step": "The kit file is gone or invalid — marketing_kit_open again.",
        }
    return kit, None


async def _save(kit: MarketingKit) -> None:
    await _kit_store().save(kit)


def _validation_problems(exc: ValidationError) -> list[str]:
    out: list[str] = []
    for err in exc.errors():
        location = ".".join(str(part) for part in err.get("loc", ()))
        out.append(f"{location}: {err.get('msg', 'invalid')}")
    return out


def _points_state(kit: MarketingKit) -> Dict[str, Any]:
    """What the agent needs to fix a refused call — current names, not an essay."""
    return {
        "selling_points": [{"name": p.name, "segment": p.segment} for p in kit.selling_points],
        "missions": [{"name": m.name, "kind": m.kind, "status": m.status} for m in kit.missions],
    }


def _transition(kit: MarketingKit, mission_name: str, to: str) -> tuple[Any, Optional[Dict[str, Any]]]:
    """Move one mission along the state machine, or say why not."""
    mission = kit.mission(mission_name)
    if mission is None:
        return None, {
            "error": "mission_not_found",
            "mission": mission_name,
            **_points_state(kit),
        }
    allowed = ALLOWED_TRANSITIONS.get(mission.status, ())
    if to not in allowed:
        return None, {
            "error": "bad_transition",
            "mission": mission.name,
            "status": mission.status,
            "wanted": to,
            "allowed": list(allowed),
            "next_step": (
                "The state machine refused this move. proposed→approved needs the "
                "person's ok; approved→in_review happens by executing (produce / "
                "mark_collected); in_review→final|approved(redo) is mark_reviewed."
            ),
        }
    mission.status = to  # type: ignore[assignment]
    return mission, None


async def _screen_for(kit: MarketingKit):
    """The compliance screen, built from this kit's brief."""
    brief = await _brief_store().load(kit.brief_id)
    return screen_from_brief(brief), brief


def _replace_or_append_mission(kit: MarketingKit, mission: Any) -> tuple[bool, Optional[Dict[str, Any]]]:
    """Same name replaces — but only while the existing mission is ``proposed``."""
    existing = kit.mission(mission.name)
    if existing is None:
        kit.missions.append(mission)
        return False, None
    if existing.status != "proposed":
        return False, {
            "error": "mission_locked",
            "mission": existing.name,
            "status": existing.status,
            "next_step": (
                "A mission a person already approved cannot be silently rewritten. "
                "marketing_drop_mission and propose a new one, or use "
                "marketing_mark_reviewed(verdict='redo') at review time."
            ),
        }
    kit.missions[kit.missions.index(existing)] = mission
    return True, None


# ---------------------------------------------------------------------------
# Schema helpers — same shape as the market-research plugin
# ---------------------------------------------------------------------------


def _schema(
    name: str,
    description: str,
    properties: Dict[str, Any] | None = None,
    required: tuple[str, ...] = (),
) -> Dict[str, Any]:
    return {
        "name": name,
        "description": description,
        "parameters": {
            "type": "object",
            "properties": properties or {},
            "required": list(required),
        },
    }


def _s(description: str, **extra: Any) -> Dict[str, Any]:
    return {"type": "string", "description": description, **extra}


def _arr(description: str) -> Dict[str, Any]:
    return {"type": "array", "items": {"type": "string"}, "description": description}


# ---------------------------------------------------------------------------
# Kit base (4)
# ---------------------------------------------------------------------------

KIT_OPEN_SCHEMA = _schema(
    "marketing_kit_open",
    (
        "Open this session's marketing kit for one committed research brief. A "
        "kit cannot exist without a brief — the brief carries the segments, the "
        "banned wording and the evidence everything here builds on. If a kit is "
        "already saved for the brief it is loaded (editing and creating are the "
        "same path); otherwise an empty kit is created. Every marketing_* call "
        "after this writes into the open kit."
    ),
    {
        "brief_id": _s("The saved brief's id (see research_list)."),
        "url": _s("The brand url, if you do not have the id."),
    },
)


async def handle_kit_open(args: Dict[str, Any], **kw: Any) -> str:
    ctx = kw.get("ctx")
    session = _session(kw)
    if not session:
        return _dump({"error": "no_session"})

    brief_id = str(args.get("brief_id") or "").strip()
    url = str(args.get("url") or "").strip()
    if not brief_id and url:
        brief_id = brief_id_for(url)
    if not brief_id:
        return _dump({"error": "pass `brief_id` or `url`."})

    store = _brief_store()
    brief = await store.load(brief_id)
    if brief is None and url and url != brief_id:
        alt = await store.load(url)
        if alt is not None:
            brief, brief_id = alt, url
    if brief is None:
        return _dump(
            {
                "error": "brief_not_found",
                "brief_id": brief_id,
                "saved": await store.list_ids(),
                "next_step": (
                    "A kit needs a committed brief. If one of `saved` is the right "
                    "brand, open with that id. Otherwise the research has to happen "
                    "first — say so in one line."
                ),
            }
        )

    kit = await _kit_store().load(brief_id)
    created = kit is None
    if kit is None:
        kit = MarketingKit(brief_id=brief_id)
        await _save(kit)
    _pointer_store().set(session, brief_id)
    _emit_kit(ctx, kit, "open")
    return _dump(
        {
            "ok": True,
            "kit_id": brief_id,
            "created": created,
            "brand": brief.brand.name,
            "segments": [s.name for s in brief.segments],
            "banned_wording": [
                c.site_phrase for c in brief.compliance.claims if c.verdict in ("banned", "rephrase")
            ],
            "summary": kit.summary(),
            "next_step": (
                "Read the brief's angles/segments/compliance with research_get_section, "
                "then marketing_set_goal and three marketing_add_selling_point calls — "
                "one per segment. Missions come after the points exist."
                if created
                else "The kit is open. `summary.waiting_on_person` says what is stuck on whom."
            ),
        }
    )


SET_GOAL_SCHEMA = _schema(
    "marketing_set_goal",
    (
        "Write what this kit optimizes for — one objective and the one metric "
        "that would prove it. Calling it again replaces the goal."
    ),
    {
        "objective": _s("목표 한 줄, Korean. Required."),
        "metric": _s("그걸 증명할 숫자 하나 (예: 저장률, 첫 구매 전환). Required."),
    },
    required=("objective", "metric"),
)


async def handle_set_goal(args: Dict[str, Any], **kw: Any) -> str:
    kit, refusal = await _open_kit(kw)
    if refusal:
        return _dump(refusal)
    objective = str(args.get("objective") or "").strip()
    metric = str(args.get("metric") or "").strip()
    if not objective or not metric:
        return _dump({"error": "`objective` and `metric` are required."})
    kit.goal = Goal(objective=objective, metric=metric)
    await _save(kit)
    _emit_kit(kw.get("ctx"), kit, "goal")
    return _dump({"ok": True, "goal": kit.goal.model_dump()})


ADD_SELLING_POINT_SCHEMA = _schema(
    "marketing_add_selling_point",
    (
        "Add one selling point — the kit's spine, one per brief segment. "
        "`segment` must name a segment that exists in the brief, `point_en` is "
        "screened against the wording compliance banned, and `url` is the "
        "evidence page. Same name replaces the row. Three points, then missions."
    ),
    {
        "name": _s("Short key for this point, e.g. 'bag'. Required."),
        "point_en": _s("The message, in English — what a US customer reads. Required."),
        "segment": _s("Name of a brief segment this point speaks to. Required."),
        "proof": _s("왜 이 말인가 — the evidence line, Korean."),
        "url": _s("The page the proof comes from. Required."),
        "avoid": _arr("Wording to keep out of everything derived from this point."),
    },
    required=("name", "point_en", "segment", "url"),
)


async def handle_add_selling_point(args: Dict[str, Any], **kw: Any) -> str:
    kit, refusal = await _open_kit(kw)
    if refusal:
        return _dump(refusal)

    screen, brief = await _screen_for(kit)
    if brief is None:
        return _dump(
            {
                "error": "brief_missing",
                "next_step": "The kit's brief is gone — marketing_kit_open again with a saved brief.",
            }
        )

    segment = str(args.get("segment") or "").strip()
    segment_names = {_norm(s.name): s.name for s in brief.segments}
    if _norm(segment) not in segment_names:
        return _dump(
            {
                "error": "rejected",
                "problems": [f"고객군 '{segment}'이 브리프에 없음"],
                "brief_segments": list(segment_names.values()),
                "next_step": "Use one of `brief_segments` verbatim and call again.",
            }
        )

    problems = screen.problems(
        {"point_en": str(args.get("point_en") or "")},
    )
    if problems:
        return _dump(
            {
                "error": "rejected",
                "problems": problems,
                "next_step": (
                    "Rewrite point_en without the blocked wording (the brief's "
                    "claims have safe_en replacements) and call again."
                ),
            }
        )

    try:
        point = SellingPoint(
            name=str(args.get("name") or ""),
            point_en=str(args.get("point_en") or ""),
            segment=segment_names[_norm(segment)],
            proof=str(args.get("proof") or ""),
            url=str(args.get("url") or ""),
            avoid=[str(a) for a in args.get("avoid") or [] if str(a).strip()],
        )
    except ValidationError as exc:
        return _dump({"error": "rejected", "problems": _validation_problems(exc)})

    replaced = False
    existing = kit.point(point.name)
    if existing is not None:
        kit.selling_points[kit.selling_points.index(existing)] = point
        replaced = True
    else:
        kit.selling_points.append(point)
    await _save(kit)
    _emit_kit(kw.get("ctx"), kit, "selling_points")

    payload: Dict[str, Any] = {
        "ok": True,
        "point": point.name,
        "points_now": [p.name for p in kit.selling_points],
    }
    if replaced:
        payload["replaced"] = True
    if len(kit.selling_points) >= 3:
        payload["next_step"] = (
            "Three points exist — propose the work: marketing_add_asset_brief per "
            "point, then sourcing proposals. Stop after proposing; approval is the "
            "person's move."
        )
    return _dump(payload)


KIT_GET_SCHEMA = _schema(
    "marketing_kit_get",
    (
        "Read the open kit — the summary (default), one section, or one mission "
        "in full (pass `mission`). `summary.waiting_on_person` is what is stuck "
        "on the person: proposals to approve, results to review, candidates to "
        "vet. Ask for the piece a question needs, never the whole kit."
    ),
    {
        "section": _s("Which part.", enum=list(_KIT_SECTIONS)),
        "mission": _s("A mission name — returns that mission in full instead."),
    },
)


async def handle_kit_get(args: Dict[str, Any], **kw: Any) -> str:
    kit, refusal = await _open_kit(kw)
    if refusal:
        return _dump(refusal)

    mission_name = str(args.get("mission") or "").strip()
    if mission_name:
        mission = kit.mission(mission_name)
        if mission is None:
            return _dump({"error": "mission_not_found", "mission": mission_name, **_points_state(kit)})
        return _dump({"mission": mission.model_dump(mode="json"), "line": kit.status_line()})

    section = str(args.get("section") or "summary").strip()
    if section not in _KIT_SECTIONS:
        return _dump({"error": f"`section` must be one of {', '.join(_KIT_SECTIONS)}."})
    if section == "summary":
        value: Any = kit.summary()
    elif section == "goal":
        value = kit.goal.model_dump()
    elif section == "selling_points":
        value = [p.model_dump(mode="json") for p in kit.selling_points]
    elif section == "missions":
        value = [
            {"name": m.name, "kind": m.kind, "point": m.point, "status": m.status}
            for m in kit.missions
        ]
    else:
        value = list(kit.gaps)
    return _dump({"kit_id": kit.brief_id, "section": section, "value": value})


# ---------------------------------------------------------------------------
# Proposals — free, autonomous; everything starts as `proposed` (3)
# ---------------------------------------------------------------------------

ADD_ASSET_BRIEF_SCHEMA = _schema(
    "marketing_add_asset_brief",
    (
        "Propose one creative asset as a brief a person can approve before any "
        "money is spent: which selling point, which channel, the scene to shoot "
        "(concrete enough to draw), the hook. `point` must name an existing "
        "selling point; the hook is screened against banned wording. Same name "
        "replaces the mission while it is still proposed — after approval it is "
        "locked. Proposing is free; production needs the approval."
    ),
    {
        "name": _s("Short key, e.g. 'bag-walk'. Required."),
        "point": _s("Name of an existing selling point. Required."),
        "channel": _s("Where it runs. Required.", enum=list(CHANNELS)),
        "visual": _s("그림 — 장면·무드, 한국어, 읽으면 그려지게. Required."),
        "hook_en": _s("The hook, in English."),
        "caption_direction": _s("캡션 방향 — 최종 문구가 아니라 캡션이 할 일."),
        "avoid": _arr("Wording to keep out of this asset."),
        "success_metric": _s("성공 기준 — 어떤 숫자가 나오면 성공인지."),
    },
    required=("name", "point", "channel", "visual"),
)

ADD_CREATOR_PROPOSAL_SCHEMA = _schema(
    "marketing_add_creator_proposal",
    (
        "Propose a creator sourcing mission: who to find (platform, size, "
        "niche), what to ask them to make (the angle), what to offer, how many. "
        "The search does not start until a person approves — the cost of a bad "
        "proposal is fifty wrong candidates. `point` must name an existing "
        "selling point. Same name replaces while proposed."
    ),
    {
        "name": _s("Short key, e.g. 'charm-haulers'. Required."),
        "point": _s("Name of an existing selling point. Required."),
        "platform": _s("Where they post, e.g. 'tiktok'."),
        "follower_range": _s("Size band, e.g. '20k-150k'."),
        "niche": _s("어떤 콘텐츠를 올리는 사람인지. Required."),
        "angle": _s("뭘 만들어 달라고 할지 — the content ask."),
        "ask": _s("뭘 제안할지 — 제품, 커미션, 고정비 방향."),
        "count_target": {"type": "integer", "description": "후보 몇 명을 모을지."},
        "criteria": _arr("판단 기준 — e.g. '향수 협찬 이력 없음', '미국 기반'."),
    },
    required=("name", "point", "niche"),
)

ADD_RETAILER_PROPOSAL_SCHEMA = _schema(
    "marketing_add_retailer_proposal",
    (
        "Propose a retailer sourcing mission: what kind of store, where, which "
        "shelf category, and the wholesale terms direction. Search starts after "
        "a person approves. `point` must name an existing selling point. Same "
        "name replaces while proposed."
    ),
    {
        "name": _s("Short key, e.g. 'la-boutiques'. Required."),
        "point": _s("Name of an existing selling point. Required."),
        "store_kind": _s("Store type. Required.", enum=list(RETAILER_KINDS)),
        "region": _s("Where, e.g. 'LA'."),
        "category": _s("Which shelf, e.g. 'K-beauty / gift'."),
        "terms_direction": _s("도매 조건 방향 — 마진, MOQ, 위탁 여부, Korean."),
        "count_target": {"type": "integer", "description": "리드 몇 곳을 모을지."},
    },
    required=("name", "point", "store_kind"),
)


def _proposal_handler(kind: str):
    """One proposal tool: check the point, screen the English, write `proposed`."""

    async def handler(args: Dict[str, Any], **kw: Any) -> str:
        kit, refusal = await _open_kit(kw)
        if refusal:
            return _dump(refusal)

        point_name = str(args.get("point") or "").strip()
        point = kit.point(point_name)
        if point is None:
            return _dump(
                {
                    "error": "rejected",
                    "problems": [f"셀링포인트 '{point_name}'이 킷에 없음 — 포인트 먼저"],
                    **_points_state(kit),
                    "next_step": "marketing_add_selling_point first, or use an existing point name.",
                }
            )

        if kind == "asset":
            screen, _brief = await _screen_for(kit)
            problems = screen.problems(
                {"hook_en": str(args.get("hook_en") or "")}, extra_avoid=point.avoid
            )
            if problems:
                return _dump(
                    {
                        "error": "rejected",
                        "problems": problems,
                        "next_step": "Rewrite the hook without the blocked wording and call again.",
                    }
                )

        try:
            if kind == "asset":
                mission: Any = AssetMission(
                    name=str(args.get("name") or ""),
                    point=point.name,
                    channel=str(args.get("channel") or ""),
                    visual=str(args.get("visual") or ""),
                    hook_en=str(args.get("hook_en") or ""),
                    caption_direction=str(args.get("caption_direction") or ""),
                    avoid=[str(a) for a in args.get("avoid") or [] if str(a).strip()],
                    success_metric=str(args.get("success_metric") or ""),
                )
            elif kind == "creators":
                mission = CreatorMission(
                    name=str(args.get("name") or ""),
                    point=point.name,
                    platform=str(args.get("platform") or ""),
                    follower_range=str(args.get("follower_range") or ""),
                    niche=str(args.get("niche") or ""),
                    angle=str(args.get("angle") or ""),
                    ask=str(args.get("ask") or ""),
                    count_target=int(args.get("count_target") or 0),
                    criteria=[str(c) for c in args.get("criteria") or [] if str(c).strip()],
                )
            else:
                mission = RetailerMission(
                    name=str(args.get("name") or ""),
                    point=point.name,
                    store_kind=str(args.get("store_kind") or "boutique"),
                    region=str(args.get("region") or ""),
                    category=str(args.get("category") or ""),
                    terms_direction=str(args.get("terms_direction") or ""),
                    count_target=int(args.get("count_target") or 0),
                )
        except ValidationError as exc:
            return _dump({"error": "rejected", "problems": _validation_problems(exc)})

        replaced, locked = _replace_or_append_mission(kit, mission)
        if locked:
            return _dump(locked)
        await _save(kit)
        _emit_kit(kw.get("ctx"), kit, "missions", mission.name)

        payload: Dict[str, Any] = {
            "ok": True,
            "mission": mission.name,
            "status": "proposed",
            "line": kit.status_line(),
            "next_step": (
                "Proposed — do not execute. Approval (marketing_mark_approved) "
                "happens only after the person says yes to this mission."
            ),
        }
        if replaced:
            payload["replaced"] = True
        return _dump(payload)

    return handler


# ---------------------------------------------------------------------------
# State transitions — recording the person's decisions (3)
# ---------------------------------------------------------------------------

MARK_APPROVED_SCHEMA = _schema(
    "marketing_mark_approved",
    (
        "Record that the person approved one proposed mission — THEIR decision, "
        "never yours. Call it only when the person explicitly said yes to this "
        "mission in this conversation; if they have not, present the proposal "
        "and stop. Approval is what unlocks spending (produce) and searching "
        "(candidate collection)."
    ),
    {"mission": _s("The mission the person approved. Required.")},
    required=("mission",),
)


async def handle_mark_approved(args: Dict[str, Any], **kw: Any) -> str:
    kit, refusal = await _open_kit(kw)
    if refusal:
        return _dump(refusal)
    mission, problem = _transition(kit, str(args.get("mission") or ""), "approved")
    if problem:
        return _dump(problem)
    await _save(kit)
    _emit_kit(kw.get("ctx"), kit, "missions", mission.name)
    next_step = (
        "Execute now: marketing_produce_still / marketing_produce_video."
        if mission.kind == "asset"
        else "Execute now: search with research_search / research_fetch_page, then "
        "record candidates with marketing_add_creator / marketing_add_retailer, "
        "and marketing_mark_collected when the list is ready."
    )
    return _dump({"ok": True, "mission": mission.name, "status": "approved", "next_step": next_step})


MARK_REVIEWED_SCHEMA = _schema(
    "marketing_mark_reviewed",
    (
        "Record the person's review of an in_review mission: 'final' locks it, "
        "'redo' keeps the approved brief and sends the result back for another "
        "execution — put what they asked to change in `note`, it reaches the "
        "next render. Their words, not your judgment."
    ),
    {
        "mission": _s("The mission reviewed. Required."),
        "verdict": _s("Required.", enum=["final", "redo"]),
        "note": _s("검수 코멘트 — what to change on redo ('배경 밝게')."),
    },
    required=("mission", "verdict"),
)


async def handle_mark_reviewed(args: Dict[str, Any], **kw: Any) -> str:
    kit, refusal = await _open_kit(kw)
    if refusal:
        return _dump(refusal)
    verdict = str(args.get("verdict") or "").strip().lower()
    if verdict not in ("final", "redo"):
        return _dump({"error": "`verdict` must be 'final' or 'redo'."})
    to = "final" if verdict == "final" else "approved"
    mission, problem = _transition(kit, str(args.get("mission") or ""), to)
    if problem:
        return _dump(problem)
    note = str(args.get("note") or "").strip()
    if note:
        mission.review_note = note
    await _save(kit)
    _emit_kit(kw.get("ctx"), kit, "missions", mission.name)
    return _dump(
        {
            "ok": True,
            "mission": mission.name,
            "status": mission.status,
            "next_step": (
                "Final — for assets, publishing gets recorded with marketing_mark_published."
                if verdict == "final"
                else "Redo — execute again; the note is part of the next render's prompt."
            ),
        }
    )


DROP_MISSION_SCHEMA = _schema(
    "marketing_drop_mission",
    (
        "Drop a mission — a record, not a deletion. The mission stays in the "
        "kit as `dropped` with the reason, so 'why didn't we do X' has an "
        "answer later. Final missions cannot be dropped."
    ),
    {
        "mission": _s("The mission to drop. Required."),
        "why": _s("왜 접었는지 한 줄. Required."),
    },
    required=("mission", "why"),
)


async def handle_drop_mission(args: Dict[str, Any], **kw: Any) -> str:
    kit, refusal = await _open_kit(kw)
    if refusal:
        return _dump(refusal)
    why = str(args.get("why") or "").strip()
    if not why:
        return _dump({"error": "`why` is required — a drop with no reason is a deletion."})
    mission, problem = _transition(kit, str(args.get("mission") or ""), "dropped")
    if problem:
        return _dump(problem)
    mission.review_note = why
    await _save(kit)
    _emit_kit(kw.get("ctx"), kit, "missions", mission.name)
    return _dump({"ok": True, "mission": mission.name, "status": "dropped"})


# ---------------------------------------------------------------------------
# Execution — Creative (spend) (3)
# ---------------------------------------------------------------------------

PRODUCE_STILL_SCHEMA = _schema(
    "marketing_produce_still",
    (
        "Render the still for ONE approved asset mission — this is the call "
        "that costs money in live mode, which is why it refuses any mission "
        "that is not `approved`. One call, one image. The prompt is assembled "
        "from the approved brief (plus the redo note, if any); on success the "
        "mission moves to in_review for the person to look at."
    ),
    {"mission": _s("The approved asset mission. Required.")},
    required=("mission",),
)

PRODUCE_VIDEO_SCHEMA = _schema(
    "marketing_produce_video",
    (
        "Render the video for ONE approved asset mission. Same gate as stills: "
        "`approved` only, one call one asset, then in_review. Live Veo is not "
        "wired yet (a render outlives a chat turn); MARKETING_VIDEO_MODE=mock "
        "exercises the whole flow."
    ),
    {"mission": _s("The approved asset mission. Required.")},
    required=("mission",),
)


def _produce_handler(form: str):
    async def handler(args: Dict[str, Any], **kw: Any) -> str:
        kit, refusal = await _open_kit(kw)
        if refusal:
            return _dump(refusal)

        name = str(args.get("mission") or "").strip()
        mission = kit.mission(name)
        if mission is None:
            return _dump({"error": "mission_not_found", "mission": name, **_points_state(kit)})
        if mission.kind != "asset":
            return _dump(
                {
                    "error": "wrong_kind",
                    "mission": mission.name,
                    "kind": mission.kind,
                    "next_step": "Only asset missions are produced. Sourcing missions collect candidates.",
                }
            )
        if mission.status != "approved":
            return _dump(
                {
                    "error": "not_approved",
                    "mission": mission.name,
                    "status": mission.status,
                    "next_step": (
                        "Production spends money, so it runs only on an approved brief. "
                        "Present the proposal and wait for the person's ok "
                        "(marketing_mark_approved records it)."
                    ),
                }
            )

        brief = await _brief_store().load(kit.brief_id)
        product_name = ""
        if brief is not None:
            hero = next((p.strip() for p in brief.brand.hero_products if p.strip()), "")
            product_name = f"{hero} by {brief.brand.name}" if hero else brief.brand.name
        try:
            if form == "still":
                asset = await produce_still(kit.brief_id, mission, product_name=product_name)
            else:
                asset = await produce_video(kit.brief_id, mission, product_name=product_name)
        except ProduceError as exc:
            return _dump(
                {
                    "error": "produce_failed",
                    "mission": mission.name,
                    "reason": str(exc),
                    "next_step": (
                        "The mission stays approved — nothing was spent or only partially "
                        "spent. Say what failed in one line; do not retry blindly."
                    ),
                }
            )

        mission.asset_form = form  # type: ignore[assignment]
        mission.asset_url = asset.url
        mission.prompt = asset.prompt
        mission.status = "in_review"
        await _save(kit)
        _emit_kit(kw.get("ctx"), kit, "missions", mission.name)
        return _dump(
            {
                "ok": True,
                "mission": mission.name,
                "status": "in_review",
                "asset_url": asset.url,
                "path": asset.path,
                "mode": asset.mode,
                "prompt": asset.prompt,
                "next_step": (
                    "Set the final copy with marketing_set_final_caption, then show the "
                    "person and wait — marketing_mark_reviewed records their verdict."
                ),
            }
        )

    return handler


SET_FINAL_CAPTION_SCHEMA = _schema(
    "marketing_set_final_caption",
    (
        "Fix the final copy of a produced asset: hook, caption, hashtags, CTA — "
        "the exact text the person will paste into the channel. Screened "
        "against banned wording again (the caption is the text that actually "
        "ships). Works while the asset is approved or in_review."
    ),
    {
        "mission": _s("The asset mission. Required."),
        "hook_en": _s("Final hook, English. Required."),
        "caption_en": _s("Final caption, English, paste-ready. Required."),
        "hashtags": _arr("Hashtags, without #."),
        "cta": _s("Call to action, English."),
    },
    required=("mission", "hook_en", "caption_en"),
)


async def handle_set_final_caption(args: Dict[str, Any], **kw: Any) -> str:
    kit, refusal = await _open_kit(kw)
    if refusal:
        return _dump(refusal)

    name = str(args.get("mission") or "").strip()
    mission = kit.mission(name)
    if mission is None:
        return _dump({"error": "mission_not_found", "mission": name, **_points_state(kit)})
    if mission.kind != "asset":
        return _dump({"error": "wrong_kind", "mission": mission.name, "kind": mission.kind})
    if mission.status not in ("approved", "in_review"):
        return _dump(
            {
                "error": "bad_status",
                "mission": mission.name,
                "status": mission.status,
                "next_step": "Final copy is set during execution/review, not before approval.",
            }
        )

    screen, _brief = await _screen_for(kit)
    point = kit.point(mission.point)
    extra = list(mission.avoid) + (list(point.avoid) if point else [])
    problems = screen.problems(
        {
            "hook_en": str(args.get("hook_en") or ""),
            "caption_en": str(args.get("caption_en") or ""),
        },
        extra_avoid=extra,
    )
    if problems:
        return _dump(
            {
                "error": "rejected",
                "problems": problems,
                "next_step": "Rewrite without the blocked wording and call again.",
            }
        )

    mission.hook_en = str(args.get("hook_en") or "")
    mission.caption_en = str(args.get("caption_en") or "")
    mission.hashtags = [str(h).lstrip("#") for h in args.get("hashtags") or [] if str(h).strip()]
    mission.cta = str(args.get("cta") or "")
    await _save(kit)
    _emit_kit(kw.get("ctx"), kit, "missions", mission.name)
    return _dump({"ok": True, "mission": mission.name})


# ---------------------------------------------------------------------------
# Execution — Sourcing (candidates fill a proposed/approved mission's pool) (6)
# ---------------------------------------------------------------------------

ADD_CREATOR_SCHEMA = _schema(
    "marketing_add_creator",
    (
        "Record one found creator candidate under a creator mission — allowed "
        "while the mission is proposed (the pool the person browses and picks "
        "from) or approved. `url` is the profile or video page that proves the "
        "`why`; a candidate nobody can verify in five seconds is not a "
        "candidate. Same handle replaces the row. On an approved mission, "
        "reaching the proposal's target moves it to in_review by itself; a "
        "proposed mission stays proposed — the person picks candidates one by "
        "one."
    ),
    {
        "mission": _s("The creator mission (proposed or approved). Required."),
        "handle": _s("@handle. Required."),
        "url": _s("Profile/video URL that shows the why. Required."),
        "platform": _s("Where they post."),
        "why": _s("왜 이 사람인가 — 최근 콘텐츠가 보여주는 것, Korean. Required."),
        "followers": _s("Follower count as shown, e.g. '84K'."),
    },
    required=("mission", "handle", "url", "why"),
)

ADD_RETAILER_SCHEMA = _schema(
    "marketing_add_retailer",
    (
        "Record one found store lead under a retailer mission — same rule as "
        "creators: allowed while proposed (the browsing pool) or approved, and "
        "the same evidence rule. Same store name replaces the row."
    ),
    {
        "mission": _s("The retailer mission (proposed or approved). Required."),
        "name": _s("Store name. Required."),
        "url": _s("The store's page. Required."),
        "kind": _s("Store type.", enum=list(RETAILER_KINDS)),
        "why": _s("왜 이 매장인가, Korean. Required."),
    },
    required=("mission", "name", "url", "why"),
)


def _add_candidate_handler(kind: str):
    async def handler(args: Dict[str, Any], **kw: Any) -> str:
        kit, refusal = await _open_kit(kw)
        if refusal:
            return _dump(refusal)

        name = str(args.get("mission") or "").strip()
        mission = kit.mission(name)
        if mission is None:
            return _dump({"error": "mission_not_found", "mission": name, **_points_state(kit)})
        if mission.kind != kind:
            return _dump({"error": "wrong_kind", "mission": mission.name, "kind": mission.kind})
        if mission.status not in ("proposed", "approved", "in_review"):
            return _dump(
                {
                    "error": "bad_status",
                    "mission": mission.name,
                    "status": mission.status,
                    "next_step": (
                        "This mission is closed — candidates go under a proposed or "
                        "approved sourcing mission."
                    ),
                }
            )

        try:
            if kind == "creators":
                candidate: Any = CreatorCandidate(
                    handle=str(args.get("handle") or ""),
                    platform=str(args.get("platform") or ""),
                    why=str(args.get("why") or ""),
                    url=str(args.get("url") or ""),
                    followers=str(args.get("followers") or ""),
                )
                key = _norm(candidate.handle)
                key_of = lambda c: _norm(c.handle)  # noqa: E731
            else:
                candidate = RetailerCandidate(
                    name=str(args.get("name") or ""),
                    kind=str(args.get("kind") or "boutique"),
                    why=str(args.get("why") or ""),
                    url=str(args.get("url") or ""),
                )
                key = _norm(candidate.name)
                key_of = lambda c: _norm(c.name)  # noqa: E731
        except ValidationError as exc:
            return _dump({"error": "rejected", "problems": _validation_problems(exc)})

        replaced = False
        for index, existing in enumerate(mission.candidates):
            if key_of(existing) == key:
                mission.candidates[index] = candidate
                replaced = True
                break
        if not replaced:
            mission.candidates.append(candidate)

        target_reached = (
            mission.status == "approved"
            and mission.count_target > 0
            and len(mission.candidates) >= mission.count_target
        )
        if target_reached:
            mission.status = "in_review"
        await _save(kit)
        _emit_kit(kw.get("ctx"), kit, "missions", mission.name)

        payload: Dict[str, Any] = {
            "ok": True,
            "mission": mission.name,
            "candidates": len(mission.candidates),
            "target": mission.count_target,
            "status": mission.status,
        }
        if replaced:
            payload["replaced"] = True
        if target_reached:
            payload["next_step"] = (
                "Target reached — the list is waiting on the person. Show it and "
                "stop; their keep/drop verdicts arrive via marketing_mark_candidate."
            )
        return _dump(payload)

    return handler


MARK_COLLECTED_SCHEMA = _schema(
    "marketing_mark_collected",
    (
        "Declare a sourcing mission's list ready before the count target is "
        "reached (or when no target was set) — moves it to in_review so the "
        "person can vet the candidates. The sourcing twin of produce: the "
        "executor's own 'done collecting' statement."
    ),
    {"mission": _s("The approved sourcing mission. Required.")},
    required=("mission",),
)


async def handle_mark_collected(args: Dict[str, Any], **kw: Any) -> str:
    kit, refusal = await _open_kit(kw)
    if refusal:
        return _dump(refusal)
    name = str(args.get("mission") or "").strip()
    mission = kit.mission(name)
    if mission is None:
        return _dump({"error": "mission_not_found", "mission": name, **_points_state(kit)})
    if mission.kind not in ("creators", "retailers"):
        return _dump(
            {
                "error": "wrong_kind",
                "mission": mission.name,
                "kind": mission.kind,
                "next_step": "Asset missions reach review by being produced, not collected.",
            }
        )
    if not mission.candidates:
        return _dump(
            {
                "error": "empty_list",
                "mission": mission.name,
                "next_step": "An empty list is not ready — collect candidates or drop the mission.",
            }
        )
    mission2, problem = _transition(kit, name, "in_review")
    if problem:
        return _dump(problem)
    await _save(kit)
    _emit_kit(kw.get("ctx"), kit, "missions", mission2.name)
    return _dump(
        {
            "ok": True,
            "mission": mission2.name,
            "status": "in_review",
            "candidates": len(mission.candidates),
            "next_step": "Show the list and stop — keep/drop is the person's call.",
        }
    )


MARK_CANDIDATE_SCHEMA = _schema(
    "marketing_mark_candidate",
    (
        "Record the person's keep/drop verdict on one candidate — their call "
        "from looking at the list, never yours. Only kept candidates can get "
        "an outreach message or pitch."
    ),
    {
        "mission": _s("The sourcing mission. Required."),
        "id": _s("The candidate — creator handle or store name. Required."),
        "verdict": _s("Required.", enum=["keep", "drop"]),
        "why": _s("Their reason, if they gave one."),
    },
    required=("mission", "id", "verdict"),
)


async def handle_mark_candidate(args: Dict[str, Any], **kw: Any) -> str:
    kit, refusal = await _open_kit(kw)
    if refusal:
        return _dump(refusal)

    name = str(args.get("mission") or "").strip()
    mission = kit.mission(name)
    if mission is None:
        return _dump({"error": "mission_not_found", "mission": name, **_points_state(kit)})
    if mission.kind not in ("creators", "retailers"):
        return _dump({"error": "wrong_kind", "mission": mission.name, "kind": mission.kind})

    verdict = str(args.get("verdict") or "").strip().lower()
    if verdict not in ("keep", "drop"):
        return _dump({"error": "`verdict` must be 'keep' or 'drop'."})

    key = _norm(str(args.get("id") or ""))
    candidate = next(
        (
            c
            for c in mission.candidates
            if _norm(getattr(c, "handle", "") or getattr(c, "name", "")) == key
        ),
        None,
    )
    if candidate is None:
        return _dump(
            {
                "error": "candidate_not_found",
                "mission": mission.name,
                "candidates": [
                    getattr(c, "handle", "") or getattr(c, "name", "") for c in mission.candidates
                ],
            }
        )

    candidate.verdict = verdict  # type: ignore[assignment]
    candidate.verdict_why = str(args.get("why") or "")
    await _save(kit)
    _emit_kit(kw.get("ctx"), kit, "missions", mission.name)
    kept = [c for c in mission.candidates if c.verdict == "keep"]
    pending = [c for c in mission.candidates if c.verdict == "pending"]
    return _dump(
        {
            "ok": True,
            "mission": mission.name,
            "kept": len(kept),
            "pending": len(pending),
            "next_step": (
                "Kept candidates get their message/pitch now "
                "(marketing_set_creator_message / marketing_set_retailer_pitch)."
                if verdict == "keep"
                else "Recorded."
            ),
        }
    )


SET_CREATOR_MESSAGE_SCHEMA = _schema(
    "marketing_set_creator_message",
    (
        "Write the outreach message for one KEPT creator — refused while the "
        "candidate is pending or dropped, because the person picks who gets "
        "contacted. English, personal, grounded in the `why` (what their "
        "content shows), screened against banned wording. This is the text the "
        "person copies and sends; sending is not a tool."
    ),
    {
        "mission": _s("The creator mission. Required."),
        "handle": _s("The kept candidate's handle. Required."),
        "subject_en": _s("Subject line, English. Required."),
        "body_en": _s("Body, English, paste-ready. Required."),
    },
    required=("mission", "handle", "subject_en", "body_en"),
)

SET_RETAILER_PITCH_SCHEMA = _schema(
    "marketing_set_retailer_pitch",
    (
        "Write the wholesale pitch for one KEPT store lead — same gate as "
        "creator messages. English, names why this store's shelf fits, "
        "screened against banned wording."
    ),
    {
        "mission": _s("The retailer mission. Required."),
        "name": _s("The kept store's name. Required."),
        "pitch_en": _s("The pitch, English, paste-ready. Required."),
        "terms": _s("도매 조건 제안 — 마진, MOQ 등."),
    },
    required=("mission", "name", "pitch_en"),
)


def _message_handler(kind: str):
    async def handler(args: Dict[str, Any], **kw: Any) -> str:
        kit, refusal = await _open_kit(kw)
        if refusal:
            return _dump(refusal)

        mission_name = str(args.get("mission") or "").strip()
        mission = kit.mission(mission_name)
        if mission is None:
            return _dump({"error": "mission_not_found", "mission": mission_name, **_points_state(kit)})
        if mission.kind != kind:
            return _dump({"error": "wrong_kind", "mission": mission.name, "kind": mission.kind})

        raw_id = str((args.get("handle") if kind == "creators" else args.get("name")) or "")
        key = _norm(raw_id)
        candidate = next(
            (
                c
                for c in mission.candidates
                if _norm(getattr(c, "handle", "") or getattr(c, "name", "")) == key
            ),
            None,
        )
        if candidate is None:
            return _dump(
                {
                    "error": "candidate_not_found",
                    "mission": mission.name,
                    "candidates": [
                        getattr(c, "handle", "") or getattr(c, "name", "")
                        for c in mission.candidates
                    ],
                }
            )
        if candidate.verdict != "keep":
            return _dump(
                {
                    "error": "not_kept",
                    "candidate": raw_id,
                    "verdict": candidate.verdict,
                    "next_step": (
                        "Only kept candidates get contacted — the person picks who. "
                        "Show the list and wait for their keep/drop "
                        "(marketing_mark_candidate records it)."
                    ),
                }
            )

        screen, _brief = await _screen_for(kit)
        point = kit.point(mission.point)
        extra = list(point.avoid) if point else []
        if kind == "creators":
            texts = {
                "subject_en": str(args.get("subject_en") or ""),
                "body_en": str(args.get("body_en") or ""),
            }
        else:
            texts = {"pitch_en": str(args.get("pitch_en") or "")}
        problems = screen.problems(texts, extra_avoid=extra)
        if problems:
            return _dump(
                {
                    "error": "rejected",
                    "problems": problems,
                    "next_step": "Rewrite without the blocked wording and call again.",
                }
            )

        if kind == "creators":
            candidate.subject_en = texts["subject_en"]
            candidate.body_en = texts["body_en"]
        else:
            candidate.pitch_en = texts["pitch_en"]
            candidate.terms = str(args.get("terms") or "")
        await _save(kit)
        _emit_kit(kw.get("ctx"), kit, "missions", mission.name)
        return _dump(
            {
                "ok": True,
                "mission": mission.name,
                "candidate": raw_id,
                "next_step": "The text is ready to copy. Sending is the person's move, not a tool.",
            }
        )

    return handler


# ---------------------------------------------------------------------------
# History & loose ends (2)
# ---------------------------------------------------------------------------

MARK_PUBLISHED_SCHEMA = _schema(
    "marketing_mark_published",
    (
        "Record that a FINAL asset went out somewhere — organic, to a creator, "
        "or (later) as a paid ad. Append-only history: the same asset going to "
        "a second channel is a second record, never a replacement. Only the "
        "person knows this happened, so call it when they say so."
    ),
    {
        "mission": _s("The final asset mission. Required."),
        "channel": _s("Where it went out. Required.", enum=list(PUBLISH_CHANNELS)),
        "url": _s("The live post's URL, if they gave one."),
    },
    required=("mission", "channel"),
)


async def handle_mark_published(args: Dict[str, Any], **kw: Any) -> str:
    kit, refusal = await _open_kit(kw)
    if refusal:
        return _dump(refusal)

    name = str(args.get("mission") or "").strip()
    mission = kit.mission(name)
    if mission is None:
        return _dump({"error": "mission_not_found", "mission": name, **_points_state(kit)})
    if mission.kind != "asset":
        return _dump({"error": "wrong_kind", "mission": mission.name, "kind": mission.kind})
    if mission.status != "final":
        return _dump(
            {
                "error": "not_final",
                "mission": mission.name,
                "status": mission.status,
                "next_step": "Only reviewed-final assets go out. Finish the review first.",
            }
        )

    channel = str(args.get("channel") or "").strip()
    if channel not in PUBLISH_CHANNELS:
        return _dump({"error": f"`channel` must be one of {', '.join(PUBLISH_CHANNELS)}."})

    try:
        record = PublishRecord(channel=channel, url=str(args.get("url") or ""))
    except ValidationError as exc:
        return _dump({"error": "rejected", "problems": _validation_problems(exc)})
    mission.published.append(record)
    await _save(kit)
    _emit_kit(kw.get("ctx"), kit, "missions", mission.name)
    return _dump(
        {
            "ok": True,
            "mission": mission.name,
            "published": [p.model_dump(mode="json") for p in mission.published],
        }
    )


ADD_GAP_SCHEMA = _schema(
    "marketing_add_gap",
    (
        "Record something the kit could not source or decide — written as "
        "가설(미검증) so a gap never reads as a finding."
    ),
    {"text": _s("The hypothesis or missing fact, Korean. Required.")},
    required=("text",),
)


async def handle_add_gap(args: Dict[str, Any], **kw: Any) -> str:
    kit, refusal = await _open_kit(kw)
    if refusal:
        return _dump(refusal)
    text = str(args.get("text") or "").strip()
    if not text:
        return _dump({"error": "`text` is required."})
    if _norm(text) not in {_norm(g) for g in kit.gaps}:
        kit.gaps.append(text)
        await _save(kit)
        _emit_kit(kw.get("ctx"), kit, "gaps")
    return _dump({"ok": True, "gaps": kit.gaps})


# ---------------------------------------------------------------------------
# Registration
# ---------------------------------------------------------------------------

_TOOLS: tuple[tuple[str, Dict[str, Any], Callable[..., Any], str], ...] = (
    ("marketing_kit_open", KIT_OPEN_SCHEMA, handle_kit_open, "🧰"),
    ("marketing_set_goal", SET_GOAL_SCHEMA, handle_set_goal, "🎯"),
    ("marketing_add_selling_point", ADD_SELLING_POINT_SCHEMA, handle_add_selling_point, "✏️"),
    ("marketing_kit_get", KIT_GET_SCHEMA, handle_kit_get, "📖"),
    ("marketing_add_asset_brief", ADD_ASSET_BRIEF_SCHEMA, _proposal_handler("asset"), "🎬"),
    (
        "marketing_add_creator_proposal",
        ADD_CREATOR_PROPOSAL_SCHEMA,
        _proposal_handler("creators"),
        "🧑‍🎤",
    ),
    (
        "marketing_add_retailer_proposal",
        ADD_RETAILER_PROPOSAL_SCHEMA,
        _proposal_handler("retailers"),
        "🏬",
    ),
    ("marketing_mark_approved", MARK_APPROVED_SCHEMA, handle_mark_approved, "👍"),
    ("marketing_mark_reviewed", MARK_REVIEWED_SCHEMA, handle_mark_reviewed, "🔎"),
    ("marketing_drop_mission", DROP_MISSION_SCHEMA, handle_drop_mission, "🗑"),
    ("marketing_produce_still", PRODUCE_STILL_SCHEMA, _produce_handler("still"), "🖼"),
    ("marketing_produce_video", PRODUCE_VIDEO_SCHEMA, _produce_handler("video"), "🎞"),
    ("marketing_set_final_caption", SET_FINAL_CAPTION_SCHEMA, handle_set_final_caption, "📝"),
    ("marketing_add_creator", ADD_CREATOR_SCHEMA, _add_candidate_handler("creators"), "🔍"),
    ("marketing_add_retailer", ADD_RETAILER_SCHEMA, _add_candidate_handler("retailers"), "🔍"),
    ("marketing_mark_collected", MARK_COLLECTED_SCHEMA, handle_mark_collected, "📋"),
    ("marketing_mark_candidate", MARK_CANDIDATE_SCHEMA, handle_mark_candidate, "✅"),
    (
        "marketing_set_creator_message",
        SET_CREATOR_MESSAGE_SCHEMA,
        _message_handler("creators"),
        "✉️",
    ),
    (
        "marketing_set_retailer_pitch",
        SET_RETAILER_PITCH_SCHEMA,
        _message_handler("retailers"),
        "✉️",
    ),
    ("marketing_mark_published", MARK_PUBLISHED_SCHEMA, handle_mark_published, "📣"),
    ("marketing_add_gap", ADD_GAP_SCHEMA, handle_add_gap, "🕳"),
)


def register(ctx) -> None:
    for name, schema, handler, emoji in _TOOLS:
        ctx.register_tool(name=name, toolset=TOOLSET, schema=schema, handler=handler, emoji=emoji)
    # No skill registration on purpose — the marketing profile carries its own
    # SOUL, and Kay reads skills from ASCENT_SKILLS_DIR like everything else.
