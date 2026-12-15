"""The compliance screen — one rule, applied to every English text the kit writes.

The research brief already did the legal reading: ``compliance.claims`` grades
the brand's own sentences ``ok`` / ``rephrase`` / ``banned``. This module is
the single place that rule is enforced downstream, so a banned phrase cannot
reappear in a selling point, a hook, a caption, an outreach message or a
wholesale pitch. It is the same check :func:`ascent.research.sanitize._check_angles`
runs on the brief's own angles — substring match on the lowered text — kept
identical on purpose: if the brief would refuse it, the kit refuses it.

The screen also carries the kit's own ``avoid`` lists (selling point and asset
brief), because "we decided not to say this" is the same class of mistake as
"the FDA said not to say this" — both are wording the person reading the draft
already rejected once.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Iterable

__all__ = ["Screen", "screen_from_brief"]


@dataclass(frozen=True)
class Screen:
    """The phrases no kit text may contain, with why each is out."""

    #: phrase -> 왜 막혔는지 (Korean, for the refusal message).
    phrases: dict[str, str] = field(default_factory=dict)

    def hits(self, text: str, extra_avoid: Iterable[str] = ()) -> list[str]:
        """Which forbidden phrases appear in ``text`` — [] means clean.

        ``extra_avoid`` adds the kit's own avoid list for this write. Matching
        mirrors the brief's angle check: lowered substring, no stemming — the
        screen refuses exact resurrections, and the SOUL owns paraphrases.
        """
        lowered = (text or "").lower()
        if not lowered.strip():
            return []
        found: list[str] = []
        for phrase in list(self.phrases) + [p for p in extra_avoid if str(p).strip()]:
            if str(phrase).lower() in lowered:
                found.append(str(phrase))
        return found

    def problems(self, texts: dict[str, str], extra_avoid: Iterable[str] = ()) -> list[str]:
        """Screen several fields at once; each problem names its field."""
        out: list[str] = []
        extra = list(extra_avoid)
        for field_name, text in texts.items():
            for phrase in self.hits(text, extra):
                why = self.phrases.get(phrase, "이 킷에서 피하기로 한 표현")
                out.append(f"`{field_name}`에 막힌 문구가 들어감 — \"{phrase[:40]}\" ({why})")
        return out


def screen_from_brief(brief: Any) -> Screen:
    """Build the screen from a brief's graded claims.

    ``brief`` is a ``MarketResearchBrief`` or its dict form — the kit handlers
    hold whichever the store gave them. Claims graded ``banned`` or
    ``rephrase`` contribute their ``site_phrase``; ``ok`` claims do not, and an
    empty brief screens nothing (the kit tools separately refuse to open a kit
    without a brief, so this is not a silent pass in practice).
    """
    if brief is None:
        return Screen()
    compliance = brief.get("compliance") if isinstance(brief, dict) else getattr(brief, "compliance", None)
    if compliance is None:
        return Screen()
    claims = compliance.get("claims") if isinstance(compliance, dict) else getattr(compliance, "claims", [])

    phrases: dict[str, str] = {}
    for claim in claims or []:
        if isinstance(claim, dict):
            verdict = str(claim.get("verdict") or "")
            phrase = str(claim.get("site_phrase") or "").strip()
            why = str(claim.get("why") or "").strip()
        else:
            verdict = str(getattr(claim, "verdict", "") or "")
            phrase = str(getattr(claim, "site_phrase", "") or "").strip()
            why = str(getattr(claim, "why", "") or "").strip()
        if verdict in ("banned", "rephrase") and phrase:
            phrases[phrase] = why or f"compliance가 {verdict}로 판정"
    return Screen(phrases=phrases)
