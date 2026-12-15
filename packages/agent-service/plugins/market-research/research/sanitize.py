"""The gate a brief has to pass before anyone may save or render it.

Pure functions, no I/O. Three layers:

* :func:`sanitize_brief` parses raw model output through the Pydantic schema —
  shape, enums, unknown keys, URL-ness.
* :func:`check_brief` asks the questions the type system cannot: does this
  brief actually do its job?
* :func:`check_row` asks the same questions of **one row at write time**, so a
  brief built section by section is refused at the tool call that got it wrong
  rather than at commit, forty calls later.

The checks exist because each of them has a way of quietly failing that still
validates:

- **three competitor kinds** — a list of similar Korean brands is the failure
  mode this whole module exists to prevent,
- **three distinct segments** — the same customer written three ways is one
  customer, so names *and* situations must differ,
- **a sourced position** — "masstige, next to Glow Recipe" with no page behind
  it is a guess wearing a fact's clothes,
- **a sourced blocker** — an unsourced "cannot be imported" is the most
  expensive sentence in the brief; without a URL it belongs in ``gaps``,
- **graded site claims** — a site full of marketing language and an empty
  ``claims`` array means compliance did not run, not that the copy is clean,
- **rewritable claims come with the rewrite** — a ``banned`` verdict with no
  ``safe_en`` tells the brand to stop talking, which is not usable advice.

Failures are returned as Korean problem strings, not raised: callers (HTTP,
tools, tests) decide whether a problem is a 502 or a retry.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from pydantic import ValidationError

from .schema import (
    COMPETITOR_KINDS,
    PRESENCE_PLATFORMS,
    PRODUCT_CLASSES,
    Brand,
    ChannelPresence,
    ClaimCheck,
    Competitor,
    ComplianceBlocker,
    FtcCheck,
    LabelingFlag,
    MarketResearchBrief,
    MessageAngle,
    Prop65,
    Segment,
    Source,
    UsPosition,
    VocQuote,
)

__all__ = ["RowCheck", "SanitizeResult", "check_brief", "check_row", "sanitize_brief"]

#: Below this a "brief" is a stub — three groups is the agreed shape.
_REQUIRED_SEGMENTS = 3

_KIND_LABEL = {
    "k_brand_in_us": "미국에 이미 있는 K-브랜드",
    "us_jtbd": "같은 일을 하는 미국 브랜드",
    "substitute": "대체재(듀프·PL·기본템)",
}

#: A site sentence with any of these is a marketing claim, not a spec line —
#: if the site says one of them, compliance owes us a verdict on it.
_CLAIMY = re.compile(
    r"(whiten|brighten|anti[- ]?aging|wrinkle|acne|heal|cure|treat|repair|detox|"
    r"boost|immun|clinical|dermatologist|hypoallergenic|미백|주름|치료|개선|재생|"
    r"임상|피부과|저자극|면역)",
    re.IGNORECASE,
)


@dataclass
class SanitizeResult:
    """Either a brief that may be saved, or the reasons it may not."""

    brief: MarketResearchBrief | None = None
    problems: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return self.brief is not None and not self.problems


def sanitize_brief(raw: Any, *, require_presence: bool = True) -> SanitizeResult:
    """Validate raw brief data and run every structural check.

    ``raw`` is whatever the model returned (or a stored dict). A parse failure
    ends the run — there is no partially-usable brief, because every consumer
    reads the same required fields.

    ``require_presence`` is false only when a draft was opened from a brief
    saved before the channel section existed. A new brief always owes the three
    platforms; editing an old one must not be blocked on a section it never had.
    """
    if isinstance(raw, MarketResearchBrief):
        return SanitizeResult(brief=raw, problems=check_brief(raw, require_presence=require_presence))
    if not isinstance(raw, dict):
        return SanitizeResult(problems=[f"브리프가 객체가 아님: {type(raw).__name__}"])

    try:
        brief = MarketResearchBrief.model_validate(raw)
    except ValidationError as exc:
        return SanitizeResult(problems=[f"스키마 불일치 — {p}" for p in _problems(exc)])
    return SanitizeResult(brief=brief, problems=check_brief(brief, require_presence=require_presence))


def check_brief(brief: MarketResearchBrief, *, require_presence: bool = True) -> list[str]:
    """Structural problems with a brief that already parsed. Empty = savable."""
    problems: list[str] = []
    problems += _check_headline(brief)
    problems += _check_competitors(brief)
    problems += _check_segments(brief)
    problems += _check_position(brief)
    problems += _check_presence(brief, require=require_presence)
    problems += _check_compliance(brief)
    problems += _check_angles(brief)
    problems += _check_voc(brief)
    return problems


# ---------------------------------------------------------------------------
# Individual checks
# ---------------------------------------------------------------------------


def _check_headline(brief: MarketResearchBrief) -> list[str]:
    if not brief.headline.strip():
        return ["한 줄 결론(headline)이 비었음"]
    if not brief.brand.name.strip():
        return ["브랜드 이름이 비었음"]
    return []


def _check_competitors(brief: MarketResearchBrief) -> list[str]:
    missing = [_KIND_LABEL[k] for k in COMPETITOR_KINDS if not brief.competitors_of(k)]
    if missing:
        return [f"경쟁 유형 누락 — {', '.join(missing)} 각 1개 이상 필요"]
    return [
        f"경쟁사 이름 없음 ({c.kind})"
        for c in brief.competitors
        if not c.name.strip()
    ]


def _norm(text: str) -> str:
    return re.sub(r"[\s·,./-]+", "", text).lower()


def _check_segments(brief: MarketResearchBrief) -> list[str]:
    problems: list[str] = []
    if len(brief.segments) < _REQUIRED_SEGMENTS:
        problems.append(f"고객군 {_REQUIRED_SEGMENTS}장 필요 — 지금 {len(brief.segments)}장")

    names = [_norm(s.name) for s in brief.segments if s.name.strip()]
    if len(set(names)) < len(names):
        problems.append("고객군 이름이 중복됨 — 서로 다른 3장이어야 함")
    situations = [_norm(s.situation) for s in brief.segments if s.situation.strip()]
    if len(set(situations)) < len(situations):
        problems.append("고객군 상황이 중복됨 — 인구통계가 아니라 불편·사용 상황으로 나눠야 함")

    for index, segment in enumerate(brief.segments, start=1):
        problems += _segment_problems(segment, segment.name.strip() or f"{index}번")
    return problems


def _segment_problems(segment: Segment, label: str) -> list[str]:
    problems: list[str] = []
    if not segment.situation.strip():
        problems.append(f"고객군 '{label}' 상황(situation) 없음")
    if not segment.reasons_to_buy:
        problems.append(f"고객군 '{label}' 살 이유 없음")
    if not segment.reasons_not_to_buy:
        problems.append(f"고객군 '{label}' 안 살 이유 없음")
    return problems


def _check_position(brief: MarketResearchBrief) -> list[str]:
    return _position_problems(brief.us_position)


def _position_problems(position: UsPosition) -> list[str]:
    problems: list[str] = []
    if not position.category_slot.strip():
        problems.append("미국 자리(category_slot)가 비었음")
    # The price band is the claim buyers act on, so it is the one that has to
    # point at a page.
    if not position.evidence:
        problems.append("미국 포지션에 근거 URL이 없음 — 가격 밴드/자리는 인용이 있어야 함")
    return problems


def _check_presence(brief: MarketResearchBrief, *, require: bool) -> list[str]:
    """Three platforms on a new brief. A measured row always needs its page."""
    problems: list[str] = []
    platforms = [row.platform for row in brief.presence]
    if require:
        missing = [name for name in PRESENCE_PLATFORMS if name not in platforms]
        if missing:
            problems.append(f"채널 활성도 누락 — {', '.join(missing)} 각 1개 필요")
    if len(set(platforms)) < len(platforms):
        problems.append("채널 활성도 플랫폼이 중복됨 — instagram · tiktok · amazon 각 하나")
    for row in brief.presence:
        problems += _presence_row_problems(row)
    return problems


def _presence_row_problems(row: ChannelPresence) -> list[str]:
    measured = row.status in ("active", "dormant") or bool(
        row.followers.strip() or row.items.strip()
    )
    if measured and not row.url:
        return [f"채널 '{row.platform}' — 활성을 말하면서 url이 없음"]
    return []


def _check_compliance(brief: MarketResearchBrief) -> list[str]:
    compliance = brief.compliance
    problems: list[str] = []

    if not compliance.product_class_why.strip():
        problems.append("product_class 근거 한 줄이 없음")

    claimy = [c for c in brief.brand.site_claims if _CLAIMY.search(c)]
    if claimy and not compliance.claims:
        problems.append(
            "사이트에 규제 대상 문구가 있는데 claims가 비었음 — 예: "
            f"\"{claimy[0][:60]}\""
        )

    for claim in compliance.claims:
        problems += _claim_problems(claim)

    for blocker in compliance.blockers:
        problems += _blocker_problems(blocker)

    problems += _prop65_problems(compliance.prop65)
    problems += _ftc_problems(compliance.ftc)
    return problems


def _claim_problems(claim: ClaimCheck) -> list[str]:
    if not claim.site_phrase.strip():
        return ["claims 항목에 사이트 문구가 없음"]
    if claim.verdict in ("banned", "rephrase") and not claim.safe_en.strip():
        return [f"'{claim.site_phrase[:40]}' — {claim.verdict}인데 대체 영문(safe_en)이 없음"]
    return []


def _blocker_problems(blocker: ComplianceBlocker) -> list[str]:
    if not blocker.topic.strip():
        return ["blocker 항목에 주제가 없음"]
    if blocker.severity in ("blocker", "warning") and not blocker.url:
        return [f"blocker '{blocker.topic}' — 출처 URL 없음. 근거가 없으면 gaps로 남겨야 함"]
    return []


def _prop65_problems(prop65: Prop65) -> list[str]:
    if prop65.status == "flag" and not prop65.url:
        return ["Prop 65 flag인데 출처 URL이 없음"]
    return []


def _ftc_problems(ftc: FtcCheck) -> list[str]:
    if ftc.status == "flag" and not ftc.note.strip():
        return ["FTC flag인데 무엇이 문제인지 설명이 없음"]
    return []


def _check_angles(brief: MarketResearchBrief) -> list[str]:
    """Hooks must not resurrect wording compliance just rejected."""
    problems: list[str] = []
    segment_names = {_norm(s.name) for s in brief.segments}
    rejected = [
        c.site_phrase
        for c in brief.compliance.claims
        if c.verdict in ("banned", "rephrase") and c.site_phrase.strip()
    ]
    for angle in brief.angles:
        problems += _angle_problems(angle, segment_names, rejected)
    return problems


def _angle_problems(
    angle: MessageAngle, segment_names: set[str], rejected: list[str]
) -> list[str]:
    problems: list[str] = []
    if segment_names and _norm(angle.segment) not in segment_names:
        problems.append(f"각도 '{angle.hook_en[:40]}'가 없는 고객군 '{angle.segment}'을 가리킴")
    hook = angle.hook_en.lower()
    for phrase in rejected:
        if phrase.lower() in hook:
            problems.append(f"각도에 compliance가 막은 문구가 들어감 — \"{phrase[:40]}\"")
    return problems


def _check_voc(brief: MarketResearchBrief) -> list[str]:
    return [
        "VoC 인용에 내용이 없음"
        for quote in brief.voc
        if not quote.quote.strip()
    ]


# ---------------------------------------------------------------------------
# Row-level checks — the same rules, applied at write time
# ---------------------------------------------------------------------------


@dataclass
class RowCheck:
    """One row, either normalised and storable, or refused with reasons."""

    value: Any = None
    problems: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not self.problems


#: Sections written one row at a time, and the model each row must parse as.
_ROW_MODELS: dict[str, type] = {
    "competitors": Competitor,
    "presence": ChannelPresence,
    "segments": Segment,
    "claims": ClaimCheck,
    "blockers": ComplianceBlocker,
    "labeling": LabelingFlag,
    "angles": MessageAngle,
    "voc": VocQuote,
    "sources": Source,
}

#: Sections set as one object.
_SET_MODELS: dict[str, type] = {
    "brand": Brand,
    "us_position": UsPosition,
    "prop65": Prop65,
    "ftc": FtcCheck,
}


def check_row(section: str, row: Any, draft: dict[str, Any] | None = None) -> RowCheck:
    """Validate one section write against the draft so far.

    ``draft`` is the partial brief dict the row is about to join — some rules
    are relational (an angle must point at a segment that exists, a hook must
    not reuse a phrase compliance already banned), so the row alone is not
    enough. On success ``value`` is the normalised payload to store; on refusal
    ``problems`` says why, in the same wording the commit gate would use.
    """
    draft = draft or {}

    if section == "headline":
        text = str(row or "").strip()
        return RowCheck(value=text) if text else RowCheck(problems=["한 줄 결론(headline)이 비었음"])

    if section == "gaps":
        text = str(row or "").strip()
        return RowCheck(value=text) if text else RowCheck(problems=["gap 내용이 비었음"])

    if section == "product_class":
        data = row if isinstance(row, dict) else {}
        klass = str(data.get("product_class") or "").strip()
        why = str(data.get("why") or "").strip()
        problems = []
        if klass not in PRODUCT_CLASSES:
            problems.append(f"product_class는 {', '.join(PRODUCT_CLASSES)} 중 하나여야 함")
        if not why:
            problems.append("product_class 근거 한 줄이 없음")
        if problems:
            return RowCheck(problems=problems)
        return RowCheck(value={"product_class": klass, "why": why})

    model = _SET_MODELS.get(section) or _ROW_MODELS.get(section)
    if model is None:
        return RowCheck(problems=[f"모르는 섹션: {section}"])

    try:
        parsed = model.model_validate(row if isinstance(row, dict) else {})
    except ValidationError as exc:
        return RowCheck(problems=[f"스키마 불일치 — {p}" for p in _problems(exc)])

    problems = _row_problems(section, parsed, draft)
    if problems:
        return RowCheck(problems=problems)
    return RowCheck(value=parsed.model_dump(mode="json"))


def _row_problems(section: str, parsed: Any, draft: dict[str, Any]) -> list[str]:
    if section == "brand":
        return [] if parsed.name.strip() else ["브랜드 이름이 비었음"]
    if section == "us_position":
        return _position_problems(parsed)
    if section == "prop65":
        return _prop65_problems(parsed)
    if section == "ftc":
        return _ftc_problems(parsed)
    if section == "competitors":
        return [] if parsed.name.strip() else [f"경쟁사 이름 없음 ({parsed.kind})"]
    if section == "presence":
        return _presence_row_problems(parsed)
    if section == "segments":
        return _segment_row_problems(parsed, draft)
    if section == "claims":
        return _claim_problems(parsed)
    if section == "blockers":
        return _blocker_problems(parsed)
    if section == "labeling":
        return [] if parsed.issue.strip() else ["labeling 항목에 문제 설명(issue)이 없음"]
    if section == "angles":
        return _angle_row_problems(parsed, draft)
    if section == "voc":
        return ["VoC 인용에 내용이 없음"] if not parsed.quote.strip() else []
    return []  # sources: the model's URL validator is the whole rule


def _segment_row_problems(segment: Segment, draft: dict[str, Any]) -> list[str]:
    label = segment.name.strip() or "이름 없음"
    problems = _segment_problems(segment, label)
    if not segment.name.strip():
        problems.append("고객군 이름이 비었음")
        return problems
    # A same-name write is a replacement; a *different* group with the same
    # situation is the same customer written twice.
    for existing in draft.get("segments", []):
        if _norm(existing.get("name", "")) == _norm(segment.name):
            continue
        if segment.situation.strip() and _norm(existing.get("situation", "")) == _norm(segment.situation):
            problems.append(
                f"고객군 상황이 '{existing.get('name', '')}'과 중복됨 — "
                "인구통계가 아니라 불편·사용 상황으로 나눠야 함"
            )
    return problems


def _angle_row_problems(angle: MessageAngle, draft: dict[str, Any]) -> list[str]:
    segment_names = {
        _norm(s.get("name", "")) for s in draft.get("segments", []) if s.get("name", "").strip()
    }
    if not segment_names:
        return ["고객군이 아직 없음 — add_segment 먼저"]
    rejected = [
        c.get("site_phrase", "")
        for c in draft.get("compliance", {}).get("claims", [])
        if c.get("verdict") in ("banned", "rephrase") and c.get("site_phrase", "").strip()
    ]
    return _angle_problems(angle, segment_names, rejected)


def _problems(exc: ValidationError) -> list[str]:
    """Short, safe field-level messages — never a traceback, never the input."""
    out: list[str] = []
    for error in exc.errors()[:8]:
        location = ".".join(str(p) for p in error.get("loc", ())) or "brief"
        out.append(f"{location}: {error.get('msg', 'invalid')}")
    return out or ["brief: invalid"]
