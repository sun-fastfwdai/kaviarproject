"""Cheap LLM enrichment for bios the regex cannot finish.

Heuristic ``classify`` runs for free on every following page. When it leaves
``metro`` empty, the same bios are queued and sent to a small model in large
batches (one forced tool call per ~40 accounts). Topics ride along on that
call so keywords improve without a second LLM spend.

Not run when heuristics already found a metro — that is the main cost control.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Any

from ..agent.llm import CompletionOptions, LLMClient
from .classify import TOPIC_KEYS

__all__ = [
    "ENRICH_BATCH_SIZE",
    "ENRICH_TOOL_NAME",
    "BioEnrichment",
    "METRO_KEYS",
    "build_enrich_tool",
    "extract_bio_enrichment",
]

logger = logging.getLogger("ascent.graph.location_llm")

ENRICH_TOOL_NAME = "record_bio_enrichment"
#: Kept as an alias so older imports/tests keep working.
LOCATION_TOOL_NAME = ENRICH_TOOL_NAME
EXTRACTION_TEMPERATURE = 0.0
#: Larger batches amortize the fixed prompt+schema cost across more accounts.
ENRICH_BATCH_SIZE = 40

METRO_KEYS = frozenset({"la", "california", "new_york", "miami", "other", "intl"})
_TOPIC_SET = frozenset(TOPIC_KEYS)

_SYSTEM = """\
You extract location and content keywords from TikTok creator name + bio.

Return one entry per input id. Rules:

Location:
- metro must be one of: la, california, new_york, miami, other, intl, or null.
  la = Los Angeles metro (LA, SoCal, Beverly Hills, Long Beach, …).
  california = elsewhere in California (SF, San Diego, OC, or just "CA"/"Cali").
  new_york = NYC / Brooklyn / NY state when it clearly means the city area.
  miami = Miami / South Florida.
  other = elsewhere in the United States (another city or a US state like PA, TX, NJ).
  intl = outside the United States.
  null = no reliable location signal.
- city is a short lowercase place label when you know one (los angeles, pennsylvania,
  finland). Use the state name when only a US state is given.
- country is a short English name (United States, Finland) or null.
- "SAHM", "mama", "UGC", "collab" are roles, not places. "CA" after a pipe or pin
  means California; "PA" means Pennsylvania; "NY"/"NYC" means New York.
- "Based in USA" / "US based" with no state or city → metro other, city united states.
- If unsure, leave metro null. Never invent a city from vibes or follower niche.

Keywords (topics):
- Only use these labels: """ + ", ".join(TOPIC_KEYS) + """.
- Pick every label the bio clearly supports. Empty list if none.
- Do not invent labels outside that list.
"""


@dataclass
class BioEnrichment:
    username: str
    city: str | None = None
    metro: str | None = None
    country: str | None = None
    topics: list[str] = field(default_factory=list)


#: Back-compat alias.
LocationGuess = BioEnrichment


def build_enrich_tool() -> dict[str, Any]:
    return {
        "type": "function",
        "function": {
            "name": ENRICH_TOOL_NAME,
            "description": "Record location and topic keywords parsed from each bio.",
            "parameters": {
                "type": "object",
                "properties": {
                    "items": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "id": {
                                    "type": "string",
                                    "description": "The input id (username).",
                                },
                                "city": {
                                    "type": ["string", "null"],
                                    "description": "Short place label, lowercase.",
                                },
                                "metro": {
                                    "type": ["string", "null"],
                                    "description": (
                                        "One of: la, california, new_york, miami, other, "
                                        "intl. Null if unknown."
                                    ),
                                },
                                "country": {
                                    "type": ["string", "null"],
                                    "description": "English country name, or null.",
                                },
                                "topics": {
                                    "type": "array",
                                    "items": {"type": "string"},
                                    "description": "Subset of the allowed topic labels.",
                                },
                            },
                            "required": ["id", "metro", "topics"],
                            "additionalProperties": False,
                        },
                    }
                },
                "required": ["items"],
                "additionalProperties": False,
            },
        },
    }


#: Back-compat.
build_location_tool = build_enrich_tool


def _user_payload(rows: list[dict[str, str]]) -> str:
    lines = [
        "Extract location + topics for these creators. Reply only via the tool.",
        "",
    ]
    for row in rows:
        uid = row["username"]
        name = (row.get("name") or "").strip() or uid
        bio = (row.get("bio") or "").strip() or "(empty)"
        lines.append(f"### id={uid}")
        lines.append(f"name: {name}")
        lines.append(f"bio:\n{bio}")
        lines.append("")
    return "\n".join(lines)


def _normalize(item: dict[str, Any]) -> BioEnrichment | None:
    uid = str(item.get("id") or "").strip().lstrip("@").lower()
    if not uid:
        return None
    metro = item.get("metro")
    if metro is not None:
        metro = str(metro).strip().lower() or None
    if metro is not None and metro not in METRO_KEYS:
        logger.info("drop bad metro %r for @%s", metro, uid)
        metro = None
    city = item.get("city")
    city = str(city).strip().lower() or None if city is not None else None
    country = item.get("country")
    country = str(country).strip() or None if country is not None else None
    raw_topics = item.get("topics") or []
    topics: list[str] = []
    if isinstance(raw_topics, list):
        for t in raw_topics:
            label = str(t).strip().lower()
            if label in _TOPIC_SET and label not in topics:
                topics.append(label)
    return BioEnrichment(
        username=uid,
        city=city if metro else None,
        metro=metro,
        country=country,
        topics=topics,
    )


async def extract_bio_enrichment(
    *,
    rows: list[dict[str, str]],
    llm: LLMClient,
) -> list[BioEnrichment]:
    """Parse location + topics for one batch. Empty input → empty output."""
    if not rows:
        return []

    tool = build_enrich_tool()
    messages = [
        {"role": "system", "content": _SYSTEM},
        {"role": "user", "content": _user_payload(rows)},
    ]
    try:
        assistant = await llm.complete(
            messages,
            [tool],
            options=CompletionOptions(
                temperature=EXTRACTION_TEMPERATURE,
                force_tool=ENRICH_TOOL_NAME,
            ),
        )
    except Exception:
        logger.exception("bio enrichment failed for batch of %d", len(rows))
        return []

    calls = [tc for tc in assistant.tool_calls if tc.name == ENRICH_TOOL_NAME]
    if len(calls) != 1:
        logger.warning("expected one %s call, got %d", ENRICH_TOOL_NAME, len(calls))
        return []

    args = calls[0].arguments
    raw_list = args.get("items") or args.get("locations") or []
    if not isinstance(raw_list, list):
        return []

    wanted = {r["username"] for r in rows}
    out: list[BioEnrichment] = []
    seen: set[str] = set()
    for item in raw_list:
        if not isinstance(item, dict):
            continue
        guess = _normalize(item)
        if guess is None or guess.username not in wanted or guess.username in seen:
            continue
        seen.add(guess.username)
        out.append(guess)
    return out


#: Back-compat name used by the CLI and older tests.
extract_locations = extract_bio_enrichment
