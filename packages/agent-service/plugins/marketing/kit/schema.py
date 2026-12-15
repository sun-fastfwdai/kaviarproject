"""The shape of a marketing kit — one brief's US go-to-market, as missions.

One committed :class:`~ascent.research.schema.MarketResearchBrief` in, one
``MarketingKit`` out — and unlike the brief, the kit never "finishes". It is a
living document: selling points anchor it, and every piece of work is a
**mission** that moves through the same state machine regardless of what the
work is:

    proposed ──(person ok)──▶ approved ──(execute)──▶ in_review ──▶ final
        └──────── drop ─────────┴──── redo (back to approved) ──────┘

Three mission kinds share that spine:

* **asset** — a creative brief (scene, hook, channel) that, once approved, is
  produced into a still/video plus final copy. ``published`` records where it
  went out (organic / creator / paid — the paid slot is how "promote the
  winner to an ad" lands later without a schema change).
* **creators** — a sourcing proposal (who to find, what to ask of them). Once
  approved, candidates are collected with evidence URLs; a person keeps or
  drops each; only kept candidates get an outreach message.
* **retailers** — the same, for stores and a wholesale pitch.

The gates are relational rules enforced at write time by the plugin handlers
(a selling point names a segment that exists in the brief; a mission names a
selling point that exists in the kit; production requires ``approved``), so a
model that skips a step is refused with the reason, never obeyed.

Korean is the language of internal reasoning (``visual``, ``why``,
``review_note``); English is the language of anything a US customer or
counterparty reads (``hook_en``, ``caption_en``, ``pitch_en``).
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Annotated, Any, Literal, Optional, Union

from pydantic import BaseModel, ConfigDict, Field, field_validator

__all__ = [
    "ALLOWED_TRANSITIONS",
    "AssetMission",
    "CHANNELS",
    "CreatorCandidate",
    "CreatorMission",
    "Goal",
    "KIT_SCHEMA_VERSION",
    "MISSION_KINDS",
    "MISSION_STATUSES",
    "MarketingKit",
    "Mission",
    "MissionKind",
    "MissionStatus",
    "PUBLISH_CHANNELS",
    "PublishRecord",
    "RETAILER_KINDS",
    "RetailerCandidate",
    "RetailerMission",
    "SellingPoint",
    "VERDICTS",
]

KIT_SCHEMA_VERSION = "1.0"

MissionKind = Literal["asset", "creators", "retailers"]
MISSION_KINDS: tuple[str, ...] = ("asset", "creators", "retailers")

MissionStatus = Literal["proposed", "approved", "in_review", "final", "dropped"]
MISSION_STATUSES: tuple[str, ...] = ("proposed", "approved", "in_review", "final", "dropped")

#: Which statuses a mission may move to, from where. ``redo`` in a review is
#: the ``in_review -> approved`` edge: the proposal survives, the result is
#: re-executed. There is no edge back into ``proposed`` — a proposal a person
#: already approved does not silently become unapproved.
ALLOWED_TRANSITIONS: dict[str, tuple[str, ...]] = {
    "proposed": ("approved", "dropped"),
    "approved": ("in_review", "dropped"),
    "in_review": ("final", "approved", "dropped"),
    "final": (),
    "dropped": (),
}

Channel = Literal["tiktok", "instagram", "youtube_shorts", "x"]
CHANNELS: tuple[str, ...] = ("tiktok", "instagram", "youtube_shorts", "x")

PublishChannel = Literal["tiktok_organic", "instagram_organic", "creator", "paid"]
PUBLISH_CHANNELS: tuple[str, ...] = ("tiktok_organic", "instagram_organic", "creator", "paid")

RetailerKind = Literal["boutique", "chain", "online"]
RETAILER_KINDS: tuple[str, ...] = ("boutique", "chain", "online")

Verdict = Literal["pending", "keep", "drop"]
VERDICTS: tuple[str, ...] = ("pending", "keep", "drop")

AssetForm = Literal["", "still", "video"]


class _Base(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True, str_strip_whitespace=True)


def _http_url(value: Optional[str]) -> Optional[str]:
    if not isinstance(value, str):
        return None
    text = value.strip()
    return text if text.startswith(("http://", "https://")) else None


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class Goal(_Base):
    """What this kit optimizes for — one objective, one measurable metric."""

    objective: str = ""
    metric: str = ""


class SellingPoint(_Base):
    """One thing to say, anchored to a brief segment and a source.

    The kit's spine: every mission points at one of these by ``name``. The
    handler refuses a point whose ``segment`` is not in the brief, and screens
    ``point_en`` against the brief's banned/rephrase claims.
    """

    name: str
    #: The message, in English — what a US customer reads.
    point_en: str
    #: Name of a segment that exists in the brief.
    segment: str
    #: 왜 이 말인가 — the evidence line, Korean.
    proof: str = ""
    url: str
    #: Wording to keep out of everything derived from this point.
    avoid: list[str] = Field(default_factory=list)

    @field_validator("url")
    @classmethod
    def _absolute(cls, value: str) -> str:
        clean = _http_url(value)
        if clean is None:
            raise ValueError("url must start with http:// or https://")
        return clean


class PublishRecord(_Base):
    """One place an asset went out. Append-only history, never replaced."""

    channel: PublishChannel
    url: str = ""
    at: str = Field(default_factory=_now_iso)

    @field_validator("url", mode="after")
    @classmethod
    def _url_or_blank(cls, value: str) -> str:
        return _http_url(value) or ""


class _MissionBase(_Base):
    #: The mission's key. A second write with the same name replaces it.
    name: str
    #: Name of a selling point that exists in the kit.
    point: str
    status: MissionStatus = "proposed"
    #: 검수 코멘트 — what the person said at review time ("배경 밝게").
    review_note: str = ""


class AssetMission(_MissionBase):
    """A creative brief that becomes a produced asset once approved."""

    kind: Literal["asset"] = "asset"
    channel: Channel
    #: 그림 — the scene and mood, Korean, concrete enough to draw.
    visual: str
    #: The hook, in English. Screened against banned wording.
    hook_en: str = ""
    #: 캡션 방향 — what the caption should do, not the final words.
    caption_direction: str = ""
    avoid: list[str] = Field(default_factory=list)
    #: 성공 기준 — which number would prove this asset works.
    success_metric: str = ""

    # -- production results (empty until produced) --
    asset_form: AssetForm = ""
    asset_url: str = ""
    prompt: str = ""
    caption_en: str = ""
    hashtags: list[str] = Field(default_factory=list)
    cta: str = ""
    #: Where it went out. ``paid`` is the future ads slot.
    published: list[PublishRecord] = Field(default_factory=list)


class CreatorCandidate(_Base):
    """One found creator, with the page that proves the ``why``."""

    handle: str
    platform: str = ""
    #: 왜 이 사람인가 — what their recent content shows, Korean.
    why: str = ""
    url: str
    followers: str = ""
    verdict: Verdict = "pending"
    verdict_why: str = ""
    subject_en: str = ""
    body_en: str = ""

    @field_validator("url")
    @classmethod
    def _absolute(cls, value: str) -> str:
        clean = _http_url(value)
        if clean is None:
            raise ValueError("url must start with http:// or https://")
        return clean


class CreatorMission(_MissionBase):
    """A sourcing proposal: who to find and what to ask of them."""

    kind: Literal["creators"] = "creators"
    platform: str = ""
    follower_range: str = ""
    #: 어떤 콘텐츠를 올리는 사람인지.
    niche: str = ""
    #: 뭘 만들어 달라고 할지 — the content angle for the ask.
    angle: str = ""
    #: 뭘 제안할지 — product, commission, flat fee direction.
    ask: str = ""
    count_target: int = 0
    #: 판단 기준 — e.g. "향수 협찬 이력 없음".
    criteria: list[str] = Field(default_factory=list)
    candidates: list[CreatorCandidate] = Field(default_factory=list)


class RetailerCandidate(_Base):
    """One found store, with the page that proves it exists and fits."""

    name: str
    kind: RetailerKind = "boutique"
    why: str = ""
    url: str
    verdict: Verdict = "pending"
    verdict_why: str = ""
    pitch_en: str = ""
    terms: str = ""

    @field_validator("url")
    @classmethod
    def _absolute(cls, value: str) -> str:
        clean = _http_url(value)
        if clean is None:
            raise ValueError("url must start with http:// or https://")
        return clean


class RetailerMission(_MissionBase):
    """A sourcing proposal for stores and a wholesale pitch."""

    kind: Literal["retailers"] = "retailers"
    store_kind: RetailerKind = "boutique"
    region: str = ""
    category: str = ""
    #: 도매 조건 방향 — margin, MOQ, consignment, Korean.
    terms_direction: str = ""
    count_target: int = 0
    candidates: list[RetailerCandidate] = Field(default_factory=list)


Mission = Annotated[
    Union[AssetMission, CreatorMission, RetailerMission], Field(discriminator="kind")
]


class MarketingKit(_Base):
    """One brief's marketing kit. ``kit_id`` == the brief's id."""

    schema_version: str = KIT_SCHEMA_VERSION
    brief_id: str
    generated_at: str = Field(default_factory=_now_iso)
    updated_at: str = Field(default_factory=_now_iso)
    goal: Goal = Field(default_factory=Goal)
    selling_points: list[SellingPoint] = Field(default_factory=list)
    missions: list[Mission] = Field(default_factory=list)
    #: 못 찾은 것 — hypotheses, never findings.
    gaps: list[str] = Field(default_factory=list)

    # -- lookups --------------------------------------------------------------

    def point(self, name: str) -> Optional[SellingPoint]:
        key = _norm(name)
        return next((p for p in self.selling_points if _norm(p.name) == key), None)

    def mission(self, name: str) -> Optional[Mission]:
        key = _norm(name)
        return next((m for m in self.missions if _norm(m.name) == key), None)

    def missions_of(self, kind: str) -> list[Mission]:
        return [m for m in self.missions if m.kind == kind]

    def summary(self) -> dict[str, Any]:
        """What a chat needs to talk about the kit without pasting all of it.

        The marketing agent gets this in its prompt (env builder) and
        ``marketing_kit_get('summary')`` returns the same shape, so the
        conversation and the tools agree on what is waiting on whom.
        """
        by_status: dict[str, list[str]] = {}
        for mission in self.missions:
            by_status.setdefault(mission.status, []).append(f"{mission.name} ({mission.kind})")
        return {
            "brief_id": self.brief_id,
            "goal": self.goal.objective,
            "selling_points": [p.name for p in self.selling_points],
            "missions": {status: names for status, names in by_status.items()},
            "waiting_on_person": {
                "to_approve": [m.name for m in self.missions if m.status == "proposed"],
                "to_review": [m.name for m in self.missions if m.status == "in_review"],
                "to_vet": [
                    m.name
                    for m in self.missions
                    if m.kind in ("creators", "retailers")
                    and any(c.verdict == "pending" for c in getattr(m, "candidates", []))
                    and m.status in ("approved", "in_review")
                ],
            },
            "gaps": self.gaps,
        }

    def status_line(self) -> str:
        """One Korean line for the prompt env and the write confirmations."""
        counts = {s: 0 for s in MISSION_STATUSES}
        for mission in self.missions:
            counts[mission.status] += 1
        return (
            f"셀링포인트 {len(self.selling_points)} · "
            f"승인 대기 {counts['proposed']} · 진행 중 {counts['approved']} · "
            f"검수 대기 {counts['in_review']} · 확정 {counts['final']}"
        )


def _norm(text: str) -> str:
    import re

    return re.sub(r"[\s·,./-]+", "", text or "").lower()
