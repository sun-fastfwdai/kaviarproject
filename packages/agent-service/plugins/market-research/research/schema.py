"""The shape of a market brief — the contract every caller shares.

One brand URL in, one ``MarketResearchBrief`` out. The model is the whole
agreement: the LLM fills it (as a forced tool call), :mod:`sanitize` refuses
what is structurally useless, HTTP serialises it verbatim, and the ``/research``
screen renders it. Nothing downstream parses prose.

Three decisions are encoded here rather than left to a prompt:

* **Competitors have a kind.** ``competitors`` cannot be a flat list of similar
  Korean brands — every row declares whether it is a K-brand already in the US,
  a US brand doing the same job, or a substitute. A brief that names only one
  kind loses the argument it is supposed to win, so the kind is required by the
  type and the coverage is required by sanitize.
* **Compliance answers "can this ship today", not "is this wording nice".**
  ``product_class`` decides which rules apply at all, ``blockers`` carries the
  distance to selling, and claims are graded rather than listed.
* **Claims that cannot be traced are not claims.** Position statements and
  blockers carry URLs; anything the run could not source belongs in ``gaps`` as
  an explicit hypothesis, never in the body as a fact.

Korean is the language of the analysis (``why``/``detail``/``situation``);
English is the language of anything a US customer would read
(``first_message_en``, ``hook_en``, ``safe_en``).

Wire format is the model's own snake_case JSON — the brief is too nested for a
hand-built camelCase payload to stay honest.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

__all__ = [
    "BlockerSeverity",
    "Brand",
    "ChannelPresence",
    "ClaimCheck",
    "ClaimVerdict",
    "Competitor",
    "CompetitorKind",
    "Compliance",
    "COMPETITOR_KINDS",
    "ComplianceBlocker",
    "DISCLAIMER_KO",
    "LabelingFlag",
    "LEGAL_FLAG_STATES",
    "LegalFlag",
    "MarketResearchBrief",
    "MessageAngle",
    "PRESENCE_PLATFORMS",
    "PRODUCT_CLASSES",
    "PresencePlatform",
    "PresenceStatus",
    "PriceBand",
    "ProductClass",
    "SCHEMA_VERSION",
    "Segment",
    "Source",
    "UsPosition",
    "VocQuote",
]

SCHEMA_VERSION = "1.0"

#: Printed in the brief and on the screen. The agent reads public pages and
#: search results; it does not give legal advice, and saying so is part of the
#: artifact rather than a UI decoration.
DISCLAIMER_KO = (
    "이 compliance 정리는 공개 페이지·검색 결과에서 읽은 것이다. 법률 자문이 아니다. "
    "실제 수입·표시는 변호사와 시험기관이 확인한다."
)

ProductClass = Literal[
    "cosmetic",
    "drug",
    "food",
    "dietary_supplement",
    "general_consumer",
    "unknown",
]
PRODUCT_CLASSES: tuple[str, ...] = (
    "cosmetic",
    "drug",
    "food",
    "dietary_supplement",
    "general_consumer",
    "unknown",
)

PriceBand = Literal["drugstore", "masstige", "prestige", "unknown"]

CompetitorKind = Literal["k_brand_in_us", "us_jtbd", "substitute"]
#: Every kind must appear at least once — see ``sanitize.check_brief``.
COMPETITOR_KINDS: tuple[CompetitorKind, ...] = ("k_brand_in_us", "us_jtbd", "substitute")

ClaimVerdict = Literal["ok", "rephrase", "banned"]

BlockerSeverity = Literal["blocker", "warning", "unknown"]

LegalFlag = Literal["flag", "clear", "unknown"]
LEGAL_FLAG_STATES: tuple[str, ...] = ("flag", "clear", "unknown")

VocMarket = Literal["kr", "us", "unknown"]
VocSubject = Literal["brand", "competitor", "category"]

PresencePlatform = Literal["instagram", "tiktok", "amazon"]
PRESENCE_PLATFORMS: tuple[PresencePlatform, ...] = ("instagram", "tiktok", "amazon")

#: active 최근 활동 있음 · dormant 계정은 있으나 멈춤 · none 그 채널에 없음
#: · unknown 막혀서 확인 못 함. none과 unknown을 절대 섞지 않는다 —
#: 읽지 못한 것을 "안 한다"로 쓰면 브리프가 틀린 결론을 남긴다.
PresenceStatus = Literal["active", "dormant", "none", "unknown"]


class _Base(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True, str_strip_whitespace=True)


def _http_url(value: Optional[str]) -> Optional[str]:
    """Keep only absolute http(s) URLs. A bare domain or ``"n/a"`` is not a source."""
    if not isinstance(value, str):
        return None
    text = value.strip()
    return text if text.startswith(("http://", "https://")) else None


class Source(_Base):
    """One page the brief leans on."""

    url: str
    note: str = ""

    @field_validator("url")
    @classmethod
    def _absolute(cls, value: str) -> str:
        clean = _http_url(value)
        if clean is None:
            raise ValueError("url must start with http:// or https://")
        return clean


# ---------------------------------------------------------------------------
# What the brand is
# ---------------------------------------------------------------------------


class Brand(_Base):
    """Read off the brand's own pages, not inferred from the domain name."""

    name: str
    category: str = ""
    hero_products: list[str] = Field(default_factory=list)
    #: Prices as printed on the site, currency included ("₩29,000", "$33").
    site_prices: list[str] = Field(default_factory=list)
    #: Marketing sentences the site already makes. Compliance grades these.
    site_claims: list[str] = Field(default_factory=list)
    tone: str = ""
    #: Channels the brand visibly runs today (Instagram, Naver, Amazon, ...).
    existing_channels: list[str] = Field(default_factory=list)
    #: Pages actually fetched for this brief.
    pages: list[str] = Field(default_factory=list)

    @field_validator("pages", mode="after")
    @classmethod
    def _only_urls(cls, value: list[str]) -> list[str]:
        return [u for u in (_http_url(v) for v in value) if u]


class UsPosition(_Base):
    """The seat this brand would take on a US shelf, and at what price."""

    #: 카테고리 자리 — one Korean line.
    category_slot: str
    #: 무엇을 대체하는지 — what a buyer stops buying to buy this.
    replaces: str = ""
    price_band: PriceBand = "unknown"
    #: USD estimate for the hero product. Text, because "$28–34" is an answer.
    usd_estimate: str = ""
    #: 옆자리 한 줄 — who sits next to it at that price.
    neighbor_line: str = ""
    #: 미국 존재 여부: [] means not in the US yet, which is itself the finding.
    us_presence: list[str] = Field(default_factory=list)
    #: Pages that support the slot and the price. Sanitize requires one.
    evidence: list[str] = Field(default_factory=list)

    @field_validator("evidence", mode="after")
    @classmethod
    def _only_urls(cls, value: list[str]) -> list[str]:
        return [u for u in (_http_url(v) for v in value) if u]


class Competitor(_Base):
    """One competitor row. ``kind`` is what stops the list collapsing into
    "other Korean brands"."""

    kind: CompetitorKind
    name: str
    #: Price as found, currency included. "" when no page showed one.
    price: str = ""
    #: 그들이 파는 메시지 — the promise they make, in their words.
    message: str = ""
    channels: list[str] = Field(default_factory=list)
    #: 약점 — the opening this brand could take.
    weakness: str = ""
    url: str = ""

    @field_validator("url", mode="after")
    @classmethod
    def _url_or_blank(cls, value: str) -> str:
        return _http_url(value) or ""


class Segment(_Base):
    """A customer group defined by a situation, never by demographics alone."""

    name: str
    #: 불편·사용 상황 — when and why this person reaches for the product.
    situation: str
    reasons_to_buy: list[str] = Field(default_factory=list)
    reasons_not_to_buy: list[str] = Field(default_factory=list)
    #: The first thing this person should read, in English.
    first_message_en: str = ""
    primary_channel: str = ""
    #: 성공 지표 — what would prove this segment works.
    success_metric: str = ""


# ---------------------------------------------------------------------------
# Compliance — can this be sold in the US, today
# ---------------------------------------------------------------------------


class ClaimCheck(_Base):
    """One sentence the site already says, graded for the US."""

    site_phrase: str
    verdict: ClaimVerdict
    #: What to say instead, in English. Required for rephrase/banned (sanitize).
    safe_en: str = ""
    #: Why, in Korean, with the rule it touches.
    why: str = ""


class LabelingFlag(_Base):
    """A visible label problem — no INCI list, undeclared allergen, SPF talked
    about as a drug. Not a full formulation review."""

    issue: str
    severity: BlockerSeverity = "warning"
    why: str = ""
    url: str = ""

    @field_validator("url", mode="after")
    @classmethod
    def _url_or_blank(cls, value: str) -> str:
        return _http_url(value) or ""


class ComplianceBlocker(_Base):
    """Distance between this brand and a legal US sale.

    Only what a URL or a search result actually shows: facility registration,
    Prior Notice, MoCRA listing, an alcohol licence, a drug reclassification.
    A blocker with no source belongs in ``gaps``, so sanitize requires the URL
    for ``blocker`` and ``warning``.
    """

    topic: str
    severity: BlockerSeverity
    #: 무엇이 막히는지 + 다음 행동, Korean.
    detail: str = ""
    url: str = ""

    @field_validator("url", mode="after")
    @classmethod
    def _url_or_blank(cls, value: str) -> str:
        return _http_url(value) or ""


class Prop65(_Base):
    """California Prop 65: quoted when an ingredient or warning shows up in
    search, ``unknown`` otherwise. Never inferred from the category."""

    status: LegalFlag = "unknown"
    note: str = ""
    ingredients: list[str] = Field(default_factory=list)
    url: str = ""

    @field_validator("url", mode="after")
    @classmethod
    def _url_or_blank(cls, value: str) -> str:
        return _http_url(value) or ""


class FtcCheck(_Base):
    """Whether testimonials, expert endorsements and clinical wording could be
    substantiated as written."""

    status: LegalFlag = "unknown"
    note: str = ""
    url: str = ""

    @field_validator("url", mode="after")
    @classmethod
    def _url_or_blank(cls, value: str) -> str:
        return _http_url(value) or ""


class Compliance(_Base):
    """US sales readiness as one object, class first."""

    product_class: ProductClass
    #: 이 분류를 고른 이유 한 줄 — which site claim or ingredient decided it.
    product_class_why: str = ""
    claims: list[ClaimCheck] = Field(default_factory=list)
    labeling: list[LabelingFlag] = Field(default_factory=list)
    blockers: list[ComplianceBlocker] = Field(default_factory=list)
    prop65: Prop65 = Field(default_factory=Prop65)
    ftc: FtcCheck = Field(default_factory=FtcCheck)
    disclaimer: str = DISCLAIMER_KO


# ---------------------------------------------------------------------------
# What to say, and what customers already say
# ---------------------------------------------------------------------------


class ChannelPresence(_Base):
    """One channel the brand does or does not run, measured rather than claimed.

    ``existing_channels`` is what the brand says it uses. This is what a page
    actually showed: a handle, a count printed as printed, and whether the
    account is still posting. ``none`` and ``unknown`` are different answers —
    a page that would not load is not evidence the brand has no account.
    """

    platform: PresencePlatform
    status: PresenceStatus = "unknown"
    #: "@melixir_official". Amazon is a store or seller name, not a handle.
    handle: str = ""
    url: str = ""
    #: The count as printed ("12.4K"). Never normalised — a rounded number is a
    #: claim the page did not make. Amazon leaves this blank.
    followers: str = ""
    #: Posts or videos. Amazon is the listing count.
    items: str = ""
    #: As observed ("2주 전", "2026-08"). Not a parsed date.
    last_activity: str = ""
    #: Korean analysis of what this activity means for a US launch. Not a restatement of the counts.
    note: str = ""
    evidence: list[str] = Field(default_factory=list)

    @field_validator("url", mode="after")
    @classmethod
    def _url_or_blank(cls, value: str) -> str:
        return _http_url(value) or ""

    @field_validator("evidence", mode="after")
    @classmethod
    def _only_urls(cls, value: list[str]) -> list[str]:
        return [u for u in (_http_url(v) for v in value) if u]


class MessageAngle(_Base):
    """A segment × channel hook, in English, with the wording to avoid.

    ``avoid`` has to agree with compliance: anything graded ``banned`` or
    ``rephrase`` cannot reappear as a hook.
    """

    segment: str
    channel: str = ""
    hook_en: str
    avoid: list[str] = Field(default_factory=list)


class VocQuote(_Base):
    """A real comment or review, quoted with its page."""

    quote: str
    url: str
    market: VocMarket = "unknown"
    #: Whose customer said it — this brand's, a competitor's, or the category's.
    about: VocSubject = "category"

    @field_validator("url")
    @classmethod
    def _absolute(cls, value: str) -> str:
        clean = _http_url(value)
        if clean is None:
            raise ValueError("url must start with http:// or https://")
        return clean


# ---------------------------------------------------------------------------
# The brief
# ---------------------------------------------------------------------------


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class MarketResearchBrief(_Base):
    """One brand's US market brief."""

    schema_version: str = SCHEMA_VERSION
    #: The URL the run started from.
    url: str = ""
    generated_at: str = Field(default_factory=_now_iso)
    #: 한 줄 결론 — the sentence the screen puts at the top, in Korean.
    headline: str
    brand: Brand
    us_position: UsPosition
    #: Instagram, TikTok, Amazon — one row each. Defaulted so a brief saved
    #: before this section existed still loads.
    presence: list[ChannelPresence] = Field(default_factory=list)
    competitors: list[Competitor] = Field(default_factory=list)
    segments: list[Segment] = Field(default_factory=list)
    compliance: Compliance
    angles: list[MessageAngle] = Field(default_factory=list)
    voc: list[VocQuote] = Field(default_factory=list)
    sources: list[Source] = Field(default_factory=list)
    #: 못 찾은 것 — written as "가설(미검증)" so a gap never reads as a finding.
    gaps: list[str] = Field(default_factory=list)

    def competitors_of(self, kind: str) -> list[Competitor]:
        return [c for c in self.competitors if c.kind == kind]

    def summary(self) -> dict[str, object]:
        """What a chat needs to talk about the brief without pasting all of it.

        The research agent gets this in its prompt and its tools return the same
        shape, so the conversation and the tool results agree on what the brief
        says. Blockers and banned claims are named in full: they are the part
        that decides whether the rest matters.
        """
        blockers = [b for b in self.compliance.blockers if b.severity == "blocker"]
        return {
            "headline": self.headline,
            "brand": self.brand.name,
            "product_class": self.compliance.product_class,
            "price_band": self.us_position.price_band,
            "usd_estimate": self.us_position.usd_estimate,
            "competitor_counts": {k: len(self.competitors_of(k)) for k in COMPETITOR_KINDS},
            "segments": [s.name for s in self.segments],
            "blockers": [f"{b.topic} — {b.detail}" for b in blockers],
            "banned_claims": [c.site_phrase for c in self.compliance.claims if c.verdict == "banned"],
            "gaps": self.gaps,
            "sources": len(self.source_urls()),
        }

    def source_urls(self) -> list[str]:
        """Every URL the brief cites, deduplicated, in first-seen order."""
        seen: dict[str, None] = {}
        for url in (
            [s.url for s in self.sources]
            + self.brand.pages
            + self.us_position.evidence
            + [c.url for c in self.competitors]
            + [p.url for p in self.presence]
            + [u for p in self.presence for u in p.evidence]
            + [b.url for b in self.compliance.blockers]
            + [f.url for f in self.compliance.labeling]
            + [self.compliance.prop65.url, self.compliance.ftc.url]
            + [q.url for q in self.voc]
        ):
            if url:
                seen.setdefault(url, None)
        return list(seen)
