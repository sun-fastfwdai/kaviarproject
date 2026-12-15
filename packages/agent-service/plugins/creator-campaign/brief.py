"""Campaign brief store + deterministic completeness validation.

The brief is the single source of truth for a campaign. Under Hermes it lives
on disk (``<HERMES_HOME>/campaigns/<campaign_id>.json``); under Ascent, when a
Postgres pool and a bound campaign are available, it lives in the
``campaign_briefs`` row for that campaign (see ``store.py``). Either way it
survives context compression, session switches, and "actually, change the
budget" mid-flow.

A brief has two halves:

- **campaign facts** (``fields``) — brand, product, budget, platforms,
  deliverables, timeline (+ optional notes, goals, ...). Free text.
- **creator criteria** (``criteria``) — one entry per criterion in
  ``criteria.CRITERIA_SPEC`` (시장·언어·규모·주제 …). Each
  holds typed ``params`` (validated against the spec), the rendered Korean
  ``display`` the card shows and a ``source``. ``{"none": true}`` is a
  legitimate value: "no constraint here, on purpose".

The *proposal* is not a brief. The CM talks it through in chat text; only
when the user approves the whole thing does ``create_brief`` write a brief —
complete (every fact + every criterion) and ``final`` from its first version.
There is no draft brief. Later edits go through ``apply_update`` and bump the
version while the brief stays final. Every value records a *source*
(``user`` / ``site`` / ``brief_text``) so the card can mark what was read off
the website. Everything here is pure Python.
"""

from __future__ import annotations

import copy
import json
import os
import re
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Mapping, Optional, Protocol, Tuple
import importlib.util
import sys


def _load_criteria():
    name = "creator_campaign_criteria"
    if name in sys.modules:
        return sys.modules[name]
    path = Path(__file__).resolve().parent / "criteria.py"
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    assert spec.loader is not None
    spec.loader.exec_module(mod)
    return mod


criteria_mod = _load_criteria()


def _load_plays():
    name = "creator_campaign_plays"
    if name in sys.modules:
        return sys.modules[name]
    path = Path(__file__).resolve().parent / "plays.py"
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    assert spec.loader is not None
    spec.loader.exec_module(mod)
    return mod


plays_mod = _load_plays()

# Ordered: the order here is the order missing fields are reported in, so
# put the things a user is most likely to know first.
REQUIRED_FIELDS: Dict[str, Dict[str, str]] = {
    "brand": {
        "type": "string",
        "description": "Brand or company running the campaign.",
        "question": "Which brand/company is this campaign for?",
    },
    "product": {
        "type": "string",
        "description": (
            "The products this campaign promotes. When the Environment lists "
            "store products, name those — all of them, unless the brand picked "
            "a subset — using the store's own titles. Do not substitute a "
            "product page found on the brand's own website."
        ),
        "question": "What product or service is being promoted?",
    },
    "budget": {
        "type": "string",
        "description": "Total budget or range, with currency (e.g. '5,000,000 KRW', '$3k-5k').",
        "question": "What is the total budget or budget range (with currency)?",
    },
    "platforms": {
        "type": "array",
        "description": "Always [\"tiktok\"] — TikTok is the only platform the product runs.",
        # Never actually asked: FIXED_FIELDS fills it. Kept for shape parity.
        "question": "Which platforms should the creators be on?",
    },
    "deliverables": {
        "type": "string",
        "description": "What each creator must produce (e.g. '1 reel + 3 stories').",
        "question": "What deliverables do you expect from each creator (e.g. 1 reel + 3 stories)?",
    },
    "timeline": {
        "type": "string",
        "description": "When content should go live (date, month, or window).",
        "question": "When should the content go live (date, month, or window)?",
    },
    "compensation": {
        "type": "string",
        "description": (
            "What each creator receives. A brief without this lets a creator "
            "agree to empty terms, so it is required. The play's default fills "
            "it when the type is gifted product or commission; paid types need "
            "the rate written out."
        ),
        "question": "What does each creator receive (product, fee, commission)?",
    },
}

OPTIONAL_FIELDS: Dict[str, Dict[str, str]] = {
    "target_audience": {"type": "string", "description": "Who the campaign should reach (age, gender, interests, region)."},
    "goals": {"type": "string", "description": "Campaign objective / KPI (awareness, sales, signups)."},
    "campaign_type": {
        "type": "string",
        "description": (
            "Derived from `offers` when that field is set (seeding, "
            "influencer_partnership, ad_creative, or affiliate). Do not pick it "
            "yourself on a new brief — pass `offers`. An unknown value is refused. "
            "Older briefs may still store organic_ugc."
        ),
    },
    "roster_campaigns": {
        "type": "string",
        "description": (
            "JSON list of {id, mode}. mode is exclude or include. Include lifts "
            "that other campaign's creators back into this search. Absent means "
            "every other campaign of this brand is excluded. Never copy the "
            "campaign budget into compensation."
        ),
    },
    "creator_source": {
        "type": "string",
        "description": (
            "Which collected accounts the search may use. 'kalodata' keeps only "
            "accounts that have Kalodata GMV. Anything else, including absent, "
            "searches the whole collected pool. Accounts with no email are left "
            "out either way."
        ),
    },
    "kalodata_gmv_min": {
        "type": "string",
        "description": (
            "Lowest trailing-30-day Kalodata GMV, in USD. Applied only when "
            "creator_source is kalodata. Empty means no lower bound."
        ),
    },
    "kalodata_gmv_max": {
        "type": "string",
        "description": (
            "Highest trailing-30-day Kalodata GMV, in USD. Applied only when "
            "creator_source is kalodata. Empty means no upper bound."
        ),
    },
    "kalodata_levels": {
        "type": "string",
        "description": (
            "Comma-separated GMV levels 0-7. Applied only when creator_source "
            "is kalodata, using each person's highest 30-day revenue. Empty "
            "means every level. A set range and a set level both have to match."
        ),
    },
    "offers": {
        "type": "array",
        "description": (
            "What each creator is offered. Ids: gifted, paid, affiliate, "
            "ad_creative. Gifted cannot combine with Paid or Affiliate. Paid and "
            "affiliate can combine. Ad creative is paid file delivery and is not "
            "offered in this picker. This is the user's "
            "selection (`offers:paid+affiliate`), not a guess. Create derives "
            "campaign_type and playbook from it."
        ),
    },
    "creator_count": {"type": "string", "description": "How many creators to recruit."},
    "tone": {"type": "string", "description": "Brand voice / content style constraints."},
    "notes": {"type": "string", "description": "Anything else relevant."},
    "product_url": {
        "type": "string",
        "description": (
            "The store product page for each product being promoted, taken from "
            "the Environment, one URL per line. Not the brand homepage and not "
            "a page picked off the brand's own website."
        ),
    },
    "brand_website": {
        "type": "string",
        "description": (
            "The brand's own website, linked next to the brand's name in the "
            "first outreach email. Leave unset: the card shows the brand "
            "profile's website by default. Set it only when the brand gives a "
            "different site to use."
        ),
    },
    "creative_brief": {"type": "string", "description": "Pasted creative-brief text the user provided."},
    # The intake answers Kaya collects on top of the campaign facts. Optional so
    # a brief can still be created from a thin conversation, but the intake
    # screen asks for all of them. The sending address is not one of them:
    # capacity comes from the brand's assigned mailbox pool, and the address
    # is never written onto the brief.
    "posting_mode": {
        "type": "string",
        "description": "Where content goes live: the creator's own account, or files handed to the brand.",
    },
    "content_due": {
        "type": "string",
        "description": "How long a creator has to deliver after receiving the product (7 / 14 / 30 days, flexible).",
    },
    "product_shipping": {
        "type": "string",
        "description": "Whether a product is shipped to creators and what exactly is sent.",
    },
    "shipping_regions": {
        "type": "string",
        "description": (
            "Where a parcel can actually be sent, as comma-separated country "
            "codes from a closed list: US, CA, GB, KR, JP, AU, SG. Every "
            "campaign ships a product, so the signup form always collects an "
            "address. Anything outside the list is refused — the signup "
            "form rejects an address by this field and Kaya is told she cannot "
            "offer to work around it, so a region written here that we cannot "
            "ship to becomes a promise to a creator the form then turns down. "
            "This is not the same as the market criterion: that is where "
            "creators should be based, and it can be narrower than shipping."
        ),
    },
    "product_delivery": {
        "type": "string",
        "description": (
            "Exactly which products a creator receives, written for the creator "
            "to read on the signup form. Use this when the answer is not one "
            "item: 'both the serum and the toner', or 'the cleanser plus one "
            "of the two masks, creator's pick'. Name the products as the store "
            "names them and give the store product link for each — the links "
            "are in the Environment, never invent one. Leave unset when the "
            "campaign ships a single product that product_shipping already names."
        ),
    },
    "playbook": {
        "type": "string",
        "description": (
            "Outreach playbook derived from offers (product_seeding, "
            "paid_collab_call, paid_direct, affiliate). Do not set this "
            "yourself — create overwrites it. paid_direct is cash with no "
            "intro call (ad creative without a paid post). Whether a parcel "
            "ships follows the product in compensation, not this id alone."
        ),
    },
    "content_formats": {
        "type": "string",
        "description": "Formats to make (talking head, b-roll, unboxing, hook variations, …).",
    },
    "asset_count": {
        "type": "string",
        "description": "How many assets each creator delivers. Required for ad_creative.",
    },
    "revision_rounds": {
        "type": "string",
        "description": "How many revision rounds are included.",
    },
    "approval_required": {
        "type": "string",
        "description": "Whether the brand approves content before it goes live (yes/no).",
    },
    "usage_rights": {
        "type": "string",
        "description": (
            "Which rights are granted, each named separately: creator_posting, "
            "brand_organic, paid_usage (with a term), spark_ads. Posting does "
            "not imply paid usage."
        ),
    },
    "spark_ads": {
        "type": "string",
        "description": "Whether Spark Ads / whitelisting is granted (yes/no). Optional; never implied.",
    },
    "collab_boost": {
        "type": "string",
        "description": "Whether the brand may put spend behind the creator's post (yes/no). Optional.",
    },
    "disclosure": {
        "type": "string",
        "description": (
            "How the creator discloses the collaboration, written by you from "
            "the proposal in the language the creators post in. Required on "
            "every brief and never cleared. It is checked against the play's "
            "`disclosure_rule` (see campaign_brief_get) and refused when it "
            "does not satisfy it."
        ),
    },
    "content_retention_days": {
        "type": "string",
        "description": "How long the creator must leave the post up, in days.",
    },
    "exclusivity": {
        "type": "string",
        "description": "Competitor exclusivity window, or none. Optional on partnerships.",
    },
    "commission_rate": {
        "type": "string",
        "description": (
            "Commission rate for affiliate. 15% may be proposed as a hypothesis "
            "only — it is not an industry rate and any other rate is accepted."
        ),
    },
}

#: Values the product fixes, so the CM never asks and never proposes otherwise.
#: TikTok is the only platform sourcing runs against today.
FIXED_FIELDS: Dict[str, Any] = {"platforms": ["tiktok"]}

#: Where a value came from. ``user`` = stated or approved in chat; ``site`` =
#: read off the product/brand website; ``brief_text`` = extracted from a
#: pasted creative brief. All three are user-approved by the time a brief
#: exists — the source only tells the card what to badge.
VALID_SOURCES = ("user", "site", "brief_text")

KNOWN_FIELDS: Dict[str, Dict[str, str]] = {**REQUIRED_FIELDS, **OPTIONAL_FIELDS}
CRITERIA_FIELDS: Tuple[str, ...] = criteria_mod.CRITERIA_FIELDS

_ARRAY_FIELDS = {name for name, spec in KNOWN_FIELDS.items() if spec["type"] == "array"}
_ID_SAFE = re.compile(r"[^A-Za-z0-9._-]+")


# ---------------------------------------------------------------------------
# Storage
# ---------------------------------------------------------------------------


def campaigns_dir() -> Path:
    from hermes_constants import get_hermes_home

    path = get_hermes_home() / "campaigns"
    path.mkdir(parents=True, exist_ok=True)
    return path


def normalize_campaign_id(raw: Optional[str], session_id: Optional[str] = None) -> str:
    """Explicit id wins; otherwise derive a stable id from the session."""
    text = (raw or "").strip()
    if not text and session_id:
        text = f"session-{str(session_id)[:16]}"
    if not text:
        text = "default"
    text = _ID_SAFE.sub("-", text).strip("-.") or "default"
    return text[:80]


def _brief_path(campaign_id: str) -> Path:
    return campaigns_dir() / f"{campaign_id}.json"


def load_raw(campaign_id: str) -> Optional[Dict[str, Any]]:
    """The stored dict as-is, proposal rows included — same semantics as the
    Postgres store, which returns the raw ``intake`` JSON. ``coerce_brief``
    decides what counts as a real brief."""
    path = _brief_path(campaign_id)
    if not path.exists():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    return data if isinstance(data, dict) else None


def load_brief(campaign_id: str) -> Optional[Dict[str, Any]]:
    data = load_raw(campaign_id)
    return coerce_brief(data, campaign_id) if data is not None else None


def coerce_brief(data: Dict[str, Any], campaign_id: str) -> Optional[Dict[str, Any]]:
    """Fill structural defaults on a raw brief dict (file or DB row).

    Returns None for rows that are not a real brief: drafts written by the
    older proposal-in-DB flow. Those are simply superseded by the next
    ``create_brief``.
    """
    if data.get("status", "final") != "final":
        return None
    data.setdefault("campaign_id", campaign_id)
    data.setdefault("version", 1)
    data["status"] = "final"
    data.setdefault("finalized_version", data["version"])
    data.setdefault("finalized_at", None)
    data.setdefault("fields", {})
    data.setdefault("sources", {})
    data.setdefault("criteria", {})
    data.pop("reasons", None)
    for name in REQUIRED_FIELDS:
        data["fields"].setdefault(name, None)
    _apply_fixed(data["fields"], data["sources"])
    data["criteria"] = {
        k: {key: v[key] for key in ("params", "display", "source") if key in v}
        for k, v in data["criteria"].items()
        if k in criteria_mod.CRITERIA_BY_FIELD and isinstance(v, dict)
    }
    criteria_mod.apply_performance_floors(data["criteria"])
    return data


def save_brief(brief: Dict[str, Any]) -> Path:
    path = _brief_path(brief["campaign_id"])
    payload = json.dumps(brief, ensure_ascii=False, indent=2)
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), prefix=".brief-", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(payload)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)
    return path


def list_campaign_ids() -> List[str]:
    return sorted(p.stem for p in campaigns_dir().glob("*.json"))


class BriefStore(Protocol):
    """Where briefs persist. File store under Hermes / standalone runs;
    Postgres ``campaign_briefs`` under Ascent when a campaign is bound
    (see ``store.PostgresBriefStore``)."""

    async def load(self, campaign_id: str) -> Optional[Dict[str, Any]]: ...

    async def save(self, brief: Dict[str, Any]) -> None: ...

    async def list_ids(self) -> List[str]: ...


class FileBriefStore:
    """The original disk store (``<HERMES_HOME>/campaigns/*.json``) behind the
    async ``BriefStore`` surface. File I/O here is small and local, so the
    methods just call the sync helpers."""

    async def load(self, campaign_id: str) -> Optional[Dict[str, Any]]:
        return load_raw(campaign_id)

    async def save(self, brief: Dict[str, Any]) -> None:
        save_brief(brief)

    async def list_ids(self) -> List[str]:
        return list_campaign_ids()


# ---------------------------------------------------------------------------
# Validation / normalisation
# ---------------------------------------------------------------------------


def _is_blank(value: Any) -> bool:
    if value is None:
        return True
    if isinstance(value, str):
        return not value.strip()
    if isinstance(value, (list, tuple, set, dict)):
        return len(value) == 0
    return False


def _normalize_value(name: str, value: Any) -> Any:
    if _is_blank(value):
        return None
    if name == "creator_source":
        return "kalodata" if str(value).strip().lower() == "kalodata" else None
    if name in ("kalodata_gmv_min", "kalodata_gmv_max"):
        text = str(value).strip().replace(",", "").replace("$", "")
        try:
            amount = float(text)
        except ValueError:
            return None
        if amount < 0:
            return None
        return str(int(amount)) if amount.is_integer() else str(amount)
    if name == "kalodata_levels":
        levels = []
        for part in str(value).replace(" ", "").split(","):
            if not part.isdigit():
                continue
            level = int(part)
            if 0 <= level <= 7 and level not in levels:
                levels.append(level)
        return ",".join(str(level) for level in sorted(levels)) or None
    if name == "offers":
        resolved, status = plays_mod.resolve_offers(value)
        if status != "ok" or resolved is None:
            return None
        return list(resolved.offers)
    if name in _ARRAY_FIELDS:
        if isinstance(value, str):
            parts = re.split(r"[,/;\n]+|\s+and\s+|\s*&\s*", value)
            return [p.strip().lower() for p in parts if p.strip()]
        if isinstance(value, (list, tuple, set)):
            return [str(v).strip().lower() for v in value if not _is_blank(v)]
        return [str(value).strip().lower()]
    if name == "shipping_regions":
        # Stored as codes so "미국", "United States" and "us" are one value.
        # `_bad_regions` has already refused anything unreadable, so dropping
        # what is left here cannot lose a region.
        codes, _ = plays_mod.normalize_regions(value)
        return ", ".join(codes) or None
    if isinstance(value, (list, tuple)):
        return ", ".join(str(v).strip() for v in value if not _is_blank(v))
    if isinstance(value, (int, float)):
        return str(value)
    return str(value).strip()


def missing_required(fields: Dict[str, Any]) -> List[str]:
    return [name for name in REQUIRED_FIELDS if _is_blank(fields.get(name))]


def _active(fields: Mapping[str, Any]) -> Tuple[Any, str]:
    return plays_mod.active_play(fields)


def _play_requires(fields: Mapping[str, Any], name: str) -> bool:
    """Whether this brief may not be left without this field.

    Either the play asks for it, or what the brief says asks for it — a
    campaign that mails a product owes an answer about where it mails to, and
    that holds even for a play whose other briefs ship nothing.
    """
    if name in plays_mod.conditional_required(fields):
        return True
    play, status = _active(fields)
    if status != "ok" or play is None:
        return False
    return name in play.required and name not in play.n_a


def _play_excludes(fields: Mapping[str, Any], name: str) -> bool:
    """True when the chosen play does not have this field at all."""
    play, status = _active(fields)
    if status != "ok" or play is None:
        return False
    return name in play.n_a


def play_gaps(fields: Mapping[str, Any]) -> List[str]:
    """Fields still needed, prefixed with what is asking for them.

    Blank ``campaign_type`` adds no play requirements — a play is decided, not
    asked. An unknown type is cleared before this runs; ``create_brief``
    reports that separately. The conditional ones are asked either way: a
    brief that mails a product owes an answer about where, whether or not its
    type has been settled yet.
    """
    play, status = _active(fields)
    gaps: List[str] = []
    if status == "ok" and play is not None:
        gaps += [f"{play.id}:{name}" for name in play.required if _is_blank(fields.get(name))]
    asked_by = play.id if play is not None else "brief"
    gaps += [
        f"{asked_by}:{name}"
        for name in plays_mod.conditional_required(fields)
        if _is_blank(fields.get(name)) and name not in gaps
    ]
    return gaps


def _fill_shipping_regions(
    values: Dict[str, Any],
    sources: Dict[str, str],
    play: Any = None,
) -> List[str]:
    """Write down where a shipping campaign ships, when nobody said.

    ``US`` because that is what the submit handler enforced before this field
    existed, so filling it states a fact that was already true rather than
    inventing one — and marks it ``site``, since the platform answered and not
    the user. Without this the field would block creating a brief from a
    conversation that never came up, and every brief written before today
    would read as if shipping were unknown while the form still refused every
    address outside the US.

    One function for create and update: a default that disagreed between the
    two would mean a brief changed meaning by being saved.
    """
    if "shipping_regions" not in plays_mod.conditional_required(values):
        return []
    if not _is_blank(values.get("shipping_regions")):
        return []
    defaults = getattr(play, "defaults", {}) or {}
    values["shipping_regions"] = defaults.get("shipping_regions", "US")
    sources["shipping_regions"] = "site"
    return ["shipping_regions"]


def _bad_regions(name: str, value: Any) -> bool:
    """True when a written shipping region is not one we can ship to.

    Refused rather than narrowed to the part we understood. "US, EU" kept as
    "US" would leave the brief reading as if Europe were covered while the form
    refused every address in it, which is the drift this field exists to end.
    """
    if name != "shipping_regions" or _is_blank(value):
        return False
    codes, unreadable = plays_mod.normalize_regions(value)
    return bool(unreadable) or not codes


# "and 15% affiliate commission" belongs in commission_rate, not in the cash line.
_COMMISSION_CLAUSE = re.compile(
    r"(?:\s*(?:,|&|and|plus|with|및)\s+)"
    r"(?P<rate>\d+(?:\.\d+)?)\s*%\s*(?:affiliate\s+)?(?:commission|커미션)\b",
    re.IGNORECASE,
)
_DANGLING_JOIN = re.compile(r"\s+(?:and|plus|with|및)\s*$", re.IGNORECASE)


def _split_commission(values: Dict[str, Any], sources: Dict[str, str]) -> None:
    """Pull an affiliate percent out of the cash-and-product line.

    ``$50 flat fee per creator plus product and 15% affiliate commission``
    is two facts. The percent is ``commission_rate``. What remains is the fee
    and the product. A rate already stored is kept.
    """
    text = str(values.get("compensation") or "")
    found = _COMMISSION_CLAUSE.search(text)
    if found is None:
        return
    if _is_blank(values.get("commission_rate")):
        values["commission_rate"] = f"{found.group('rate')}%"
        sources["commission_rate"] = sources.get("compensation") or "user"
    cleaned = _COMMISSION_CLAUSE.sub("", text)
    cleaned = _DANGLING_JOIN.sub("", cleaned).strip(" ,.;")
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip()
    if cleaned:
        values["compensation"] = cleaned


def _stamp_play(values: Dict[str, Any], sources: Dict[str, str], play: Any, *, from_offers: bool) -> None:
    """Write the derived type and playbook, fill blanks, drop fields that do not apply."""
    _split_commission(values, sources)
    if from_offers and values.get("campaign_type") != play.id:
        values["campaign_type"] = play.id
        sources["campaign_type"] = "site"
    elif not from_offers:
        values["campaign_type"] = play.id
        sources.setdefault("campaign_type", "user")
    if values.get("playbook") != play.playbook:
        values["playbook"] = play.playbook
        sources["playbook"] = "site"
    for name, default in play.defaults.items():
        if _is_blank(values.get(name)):
            values[name] = default
            sources[name] = "site"
    for name in play.n_a:
        if not _is_blank(values.get(name)):
            values[name] = None
            sources.pop(name, None)


def _apply_play(values: Dict[str, Any], sources: Dict[str, str]) -> List[str]:
    """Normalize the play, fill its defaults, drop fields that do not apply.

    ``offers`` wins. A gifted mix or an unknown id returns ``["offers"]`` and
    is not stored. A legacy brief with only ``campaign_type`` still resolves
    through the five plays. Returns ``["campaign_type"]`` when that value was
    not a known play, after clearing it.
    """
    extra: List[str] = []
    if not plays_mod.offers_blank(values.get("offers")):
        play, status = plays_mod.active_play(values)
        if status != "ok" or play is None:
            values["offers"] = None
            sources.pop("offers", None)
            extra.append("offers")
            return extra
        _stamp_play(values, sources, play, from_offers=True)
        return extra
    play, status = plays_mod.resolve_play(values.get("campaign_type"))
    if status == "unknown":
        values["campaign_type"] = None
        sources.pop("campaign_type", None)
        extra.append("campaign_type")
        play = None
    elif play is not None:
        _stamp_play(values, sources, play, from_offers=False)
    return extra


def creator_languages(criteria: Mapping[str, Any]) -> Tuple[str, ...]:
    """The languages the creators post in, off the ``language`` criterion.
    The disclosure is read by them, so it is written in one of these."""
    entry = criteria.get("language")
    params = entry.get("params") if isinstance(entry, dict) else None
    raw = params.get("languages") if isinstance(params, dict) else None
    if not isinstance(raw, (list, tuple)):
        return ()
    return tuple(str(code).strip().lower() for code in raw if str(code).strip())


def disclosure_rule(fields: Mapping[str, Any]) -> str:
    """What the disclosure must satisfy, in words the model can act on."""
    return plays_mod.disclosure_rule_for(fields).guidance


def check_disclosure(brief: Mapping[str, Any]) -> Optional[str]:
    """``None``, or why this brief's disclosure breaks the play's rule."""
    fields = brief.get("fields", {})
    return plays_mod.check_disclosure(
        fields.get("disclosure"), fields, creator_languages(brief.get("criteria", {}))
    )


def fallback_disclosure(brief: Mapping[str, Any]) -> str:
    """The legal minimum, word for word what the signup form shows in place of
    a disclosure that fails the rule (``fallbackDisclosure`` in
    ``packages/shared/src/campaign/disclosure.ts``). Keep the two identical:
    the brief card and the form must read the same line."""
    fields = brief.get("fields", {})
    gifted = plays_mod.is_gifted(fields)
    if "en" in creator_languages(brief.get("criteria", {})):
        base = (
            'Put #ad in the visible part of your caption, not behind "more", and switch on your '
            "platform's branded-content setting."
        )
        return f"{base} You receive free product for this collaboration, not payment." if gifted else base
    base = "캡션에서 더보기 뒤가 아닌 바로 보이는 자리에 #ad를 넣고, 플랫폼의 브랜디드 콘텐츠 표시를 켜 주세요."
    return f"{base} 이번 협업은 제품 제공이며 금전 지급은 없습니다." if gifted else base


def missing_criteria(criteria: Dict[str, Any]) -> List[str]:
    return [name for name in CRITERIA_FIELDS if not isinstance(criteria.get(name), dict) or "params" not in criteria[name]]


def missing_all(brief: Dict[str, Any]) -> List[str]:
    """Facts first, then whatever the play still needs, then criteria."""
    fields = brief.get("fields", {})
    return missing_required(fields) + play_gaps(fields) + missing_criteria(brief.get("criteria", {}))


def questions_for(missing: Iterable[str]) -> List[Dict[str, str]]:
    return [
        {"field": name, "question": REQUIRED_FIELDS[name]["question"]}
        for name in missing
        if name in REQUIRED_FIELDS
    ]


def validate_criteria(raw: Mapping[str, Any]) -> Tuple[Dict[str, Dict[str, Any]], List[Dict[str, str]]]:
    """Split a ``{field: params}`` mapping into normalized-valid entries and
    ``[{field, error}]`` rejects. Unknown criterion names are rejects too."""
    valid: Dict[str, Dict[str, Any]] = {}
    errors: List[Dict[str, str]] = []
    for raw_name, params in raw.items():
        name = _canon_name(raw_name)
        try:
            valid[name] = criteria_mod.validate_params(name, params)
        except criteria_mod.CriteriaInvalid as exc:
            errors.append({"field": name, "error": str(exc)})
    return valid, errors


# ---------------------------------------------------------------------------
# Mutation
# ---------------------------------------------------------------------------


def _canon_name(raw: Any) -> str:
    return str(raw).strip().lower().replace(" ", "_").replace("-", "_")


def _sources_from(inferred: Optional[Iterable[str] | Mapping[str, str]]) -> Dict[str, str]:
    """``inferred`` names values read off the site (or a pasted brief when
    given as ``{name: "brief_text"}``). Everything else is ``user``."""
    if isinstance(inferred, Mapping):
        return {_canon_name(k): (v if v in VALID_SOURCES else "site") for k, v in inferred.items()}
    return {_canon_name(n): "site" for n in (inferred or [])}


def _criterion_entry(name: str, params: Dict[str, Any], source: str) -> Dict[str, Any]:
    return {"params": params, "display": criteria_mod.render(name, params), "source": source}


def _apply_fixed(values: Dict[str, Any], sources: Dict[str, str]) -> None:
    """Overwrite whatever the model sent for a product-fixed field.

    The CM is told TikTok-only, but a brief that quietly ran on the wrong
    platform would be worse than a refusal — so the value is set here rather
    than validated. Marked ``site`` so the card does not credit the user.
    """
    for name, fixed in FIXED_FIELDS.items():
        values[name] = list(fixed) if isinstance(fixed, list) else fixed
        sources[name] = "site"


def create_brief(
    campaign_id: str,
    fields: Mapping[str, Any],
    criteria: Mapping[str, Dict[str, Any]],
    inferred: Optional[Iterable[str] | Mapping[str, str]] = None,
) -> Tuple[Optional[Dict[str, Any]], List[str], List[str], Dict[str, str]]:
    """Build the official brief from an approved text proposal, in one go.

    ``criteria`` must already be validated (``validate_criteria``). Returns
    ``(brief, missing, unknown_fields, refused)``; ``brief`` is None when
    anything required is missing or a value broke a rule — a brief is never
    written half-complete, and never written non-compliant. ``refused`` maps
    a field to the reason, so the model can rewrite that one value.
    """
    marked = _sources_from(inferred)
    values: Dict[str, Any] = {name: None for name in REQUIRED_FIELDS}
    sources: Dict[str, str] = {}
    unknown: List[str] = []
    bad_regions = False
    offer_error: Optional[str] = None
    for raw_name, raw_value in fields.items():
        name = _canon_name(raw_name)
        if not name:
            continue
        if name == "outreach_email":
            # Sending uses the assigned mailbox pool. The address is not a brief fact.
            continue
        if name == "offers":
            _resolved, status = plays_mod.resolve_offers(raw_value)
            if status == "empty":
                continue
            if status != "ok" or _resolved is None:
                offer_error = status
                continue
            values["offers"] = list(_resolved.offers)
            sources["offers"] = marked.get(name, "user")
            continue
        if name not in KNOWN_FIELDS:
            unknown.append(name)
        if _bad_regions(name, raw_value):
            bad_regions = True
            continue
        value = _normalize_value(name, raw_value)
        values[name] = value
        if value is not None:
            sources[name] = marked.get(name, "user")
    _apply_fixed(values, sources)
    type_errors = _apply_play(values, sources)
    _fill_shipping_regions(values, sources, _active(values)[0])
    crit = {name: _criterion_entry(name, params, marked.get(name, "user")) for name, params in criteria.items()}

    brief = {
        "campaign_id": campaign_id,
        "version": 1,
        "status": "final",
        "finalized_version": 1,
        "finalized_at": datetime.now(timezone.utc).isoformat(),
        "fields": values,
        "sources": sources,
        "criteria": crit,
    }
    missing = type_errors + missing_all(brief)
    refused: Dict[str, str] = {}
    if offer_error == "exclusive":
        refused["offers"] = "offers_exclusive"
    elif offer_error == "unknown":
        refused["offers"] = "offers_unknown"
    reason = check_disclosure(brief)
    if reason:
        refused["disclosure"] = reason
    if bad_regions:
        # Named rather than counted as missing: the model wrote a region, and
        # being told "blank" when it wrote "EU" sends it round the same answer.
        refused["shipping_regions"] = "shipping_regions_unknown"
    if missing or refused:
        return None, missing, unknown, refused
    criteria_mod.apply_performance_floors(brief["criteria"])
    return brief, [], unknown, {}


def apply_update(
    brief: Dict[str, Any],
    fields: Optional[Dict[str, Any]] = None,
    unset: Optional[Iterable[str]] = None,
    inferred: Optional[Iterable[str] | Mapping[str, str]] = None,
    criteria: Optional[Mapping[str, Dict[str, Any]]] = None,
    repair_disclosure: bool = False,
) -> Dict[str, Any]:
    """Edit an existing (final) brief: merge ``fields`` and validated
    ``criteria``; ``unset`` clears optional facts and resets criteria to
    ``{"none": true}``. Required facts cannot be cleared (reported in
    ``refused``) — a brief never becomes incomplete again. Unchanged echoes
    keep their source; changed values become ``user`` unless named in
    ``inferred``. Bumps ``version`` when anything changed.

    The merged brief is checked against the play's disclosure rule last. A
    brief that would end up non-compliant — because the disclosure itself was
    rewritten badly, or because the compensation moved and the old wording no
    longer fits — is rolled back whole, so nothing is half-applied.

    ``repair_disclosure`` is for the brief card, where a person saves without
    the model: a failing disclosure they did not touch is replaced with
    ``fallback_disclosure`` instead of rolling the save back.

    Returns ``{"changed", "cleared", "refused", "reasons", "unknown_fields",
    "criteria_changed", "repaired"}``.
    """
    fields = fields or {}
    criteria = criteria or {}
    marked = _sources_from(inferred)
    before = copy.deepcopy(
        {
            "fields": brief.get("fields", {}),
            "sources": brief.get("sources", {}),
            "criteria": brief.get("criteria", {}),
            "version": brief.get("version", 0),
        }
    )

    current = brief.setdefault("fields", {})
    sources = brief.setdefault("sources", {})
    crit = brief.setdefault("criteria", {})
    changed: List[str] = []
    cleared: List[str] = []
    refused: List[str] = []
    unknown: List[str] = []
    criteria_changed: List[str] = []
    reasons: Dict[str, str] = {}
    before_params = {
        name: (entry.get("params") if isinstance(entry, dict) else None) for name, entry in crit.items()
    }

    for raw_name, raw_value in fields.items():
        name = _canon_name(raw_name)
        if not name:
            continue
        if name == "outreach_email":
            continue
        if name in FIXED_FIELDS:
            # Product-fixed (TikTok): not the user's to change, and silently
            # accepting it would leave the card disagreeing with the search.
            refused.append(name)
            continue
        if name == "campaign_type":
            play, status = plays_mod.resolve_play(raw_value)
            if status == "unknown":
                refused.append(name)
                continue
            if play is not None:
                raw_value = play.id
        elif name == "offers":
            _resolved, status = plays_mod.resolve_offers(raw_value)
            if status != "ok" or _resolved is None:
                refused.append(name)
                reasons["offers"] = (
                    "offers_exclusive" if status == "exclusive" else "offers_unknown"
                )
                continue
            raw_value = list(_resolved.offers)
        elif (
            "offers" not in {_canon_name(key) for key in fields}
            and not _is_blank(raw_value)
            and _play_excludes(current, name)
        ):
            # The play does not have this field. Taking the value and clearing
            # it below would report the same name as both changed and cleared;
            # refusing says which it is, and nothing downstream ever sees it.
            refused.append(name)
            continue
        elif _bad_regions(name, raw_value):
            refused.append(name)
            reasons["shipping_regions"] = "shipping_regions_unknown"
            continue
        if name not in KNOWN_FIELDS:
            unknown.append(name)
        value = _normalize_value(name, raw_value)
        if value is None:
            if name in REQUIRED_FIELDS or name == "disclosure" or _play_requires(current, name):
                refused.append(name)
            elif not _is_blank(current.get(name)):
                current[name] = None
                sources.pop(name, None)
                cleared.append(name)
            continue
        if current.get(name) != value:
            current[name] = value
            changed.append(name)
            sources[name] = marked.get(name, "user")
        elif name in marked:
            sources[name] = marked[name]

    for name, params in criteria.items():
        entry = crit.get(name)
        prev = entry.get("params") if isinstance(entry, dict) else None
        if prev != params:
            crit[name] = _criterion_entry(name, params, marked.get(name, "user"))
            criteria_changed.append(name)
        elif name in marked and entry is not None:
            entry["source"] = marked[name]

    type_changed = "campaign_type" in changed or "offers" in changed
    play_now, play_status = _active(current)
    if play_status == "ok" and play_now is not None and not plays_mod.offers_blank(current.get("offers")):
        if current.get("campaign_type") != play_now.id:
            current["campaign_type"] = play_now.id
            sources["campaign_type"] = "site"
            if "campaign_type" not in changed:
                changed.append("campaign_type")
        if current.get("playbook") != play_now.playbook:
            current["playbook"] = play_now.playbook
            sources["playbook"] = "site"
            if "playbook" not in changed:
                changed.append("playbook")
    elif type_changed and play_status == "ok" and play_now is not None:
        if current.get("playbook") != play_now.playbook:
            current["playbook"] = play_now.playbook
            sources["playbook"] = "site"
            changed.append("playbook")
    if type_changed and play_status == "ok" and play_now is not None:
        for name, default in play_now.defaults.items():
            if not _is_blank(current.get(name)):
                continue
            current[name] = default
            sources[name] = "site"
            changed.append(name)
    # Every save, not only when the type changed: a brief written before a
    # field moved into `n_a` is still holding it, and the next save is the
    # first chance to notice. Which is this brief right now — the plays stopped
    # having revision rounds and pre-approval after these briefs were made.
    if play_status == "ok" and play_now is not None:
        for name in play_now.n_a:
            if _is_blank(current.get(name)):
                continue
            current[name] = None
            sources.pop(name, None)
            cleared.append(name)

    # Every save, like the clearing above: a brief written before this field
    # existed ships and says nothing about where, and the next save is the
    # first chance to write it down. A campaign that stops shipping keeps the
    # value — it is not asked for any more, and clearing it would throw away
    # the answer if the product comes back.
    changed += _fill_shipping_regions(current, sources, play_now)

    for raw_name in unset or []:
        name = _canon_name(raw_name)
        if not name:
            continue
        if name in FIXED_FIELDS or name == "disclosure":
            refused.append(name)
        elif name in criteria_mod.EXPLORATION_AXES:
            # No "제한 없음" on the exploration axes — clearing one would delete
            # search combinations. Replace the keywords instead.
            refused.append(name)
        elif name in CRITERIA_FIELDS:
            none = {"none": True}
            if (crit.get(name) or {}).get("params") != none:
                crit[name] = _criterion_entry(name, none, "user")
                criteria_changed.append(name)
                cleared.append(name)
        elif name in REQUIRED_FIELDS or _play_requires(current, name):
            refused.append(name)
        elif not _is_blank(current.get(name)):
            current[name] = None
            sources.pop(name, None)
            cleared.append(name)

    criteria_mod.apply_performance_floors(crit)
    criteria_changed = [
        name for name in criteria_changed if (crit.get(name) or {}).get("params") != before_params.get(name)
    ]
    cleared = [
        name
        for name in cleared
        if name not in CRITERIA_FIELDS or (crit.get(name) or {}).get("params") != before_params.get(name)
    ]

    # A person saving the brief card is not the one who wrote a disclosure that
    # predates the rule, and has nobody to rewrite it for them the way the model
    # does in chat. When they left Disclosure alone, put in the line the signup
    # form already shows instead, and save what they did change.
    repaired: List[str] = []
    touched = {_canon_name(name) for name in [*fields.keys(), *(unset or [])]}
    if repair_disclosure and "disclosure" not in touched and check_disclosure(brief):
        current["disclosure"] = fallback_disclosure(brief)
        sources["disclosure"] = "site"
        if "disclosure" not in changed:
            changed.append("disclosure")
        repaired.append("disclosure")

    disclosure_reason = check_disclosure(brief)
    if disclosure_reason:
        brief["fields"] = before["fields"]
        brief["sources"] = before["sources"]
        brief["criteria"] = before["criteria"]
        brief["version"] = before["version"]
        reasons["disclosure"] = disclosure_reason
        return {
            "changed": [],
            "cleared": [],
            "refused": sorted({*refused, "disclosure"}),
            "reasons": reasons,
            "unknown_fields": unknown,
            "criteria_changed": [],
        }

    if changed or cleared or criteria_changed:
        brief["version"] = int(brief.get("version", 0)) + 1

    return {
        "changed": changed,
        "cleared": cleared,
        "refused": refused,
        "reasons": reasons,
        "unknown_fields": unknown,
        "criteria_changed": criteria_changed,
        "repaired": repaired,
    }


def is_final(brief: Mapping[str, Any]) -> bool:
    return brief.get("status") == "final"


# ---------------------------------------------------------------------------
# Presentation
# ---------------------------------------------------------------------------


def summarize(brief: Dict[str, Any]) -> Dict[str, Any]:
    fields = brief.get("fields", {})
    sources = brief.get("sources", {})
    crit = brief.get("criteria", {})
    filled = {k: v for k, v in fields.items() if not _is_blank(v)}
    return {
        "campaign_id": brief["campaign_id"],
        "exists": True,
        "version": brief.get("version", 0),
        "status": "final",
        "final": True,
        "finalized_version": brief.get("finalized_version"),
        "fields": filled,
        "sources": {k: sources[k] for k in filled if k in sources},
        "criteria": {
            k: {key: v[key] for key in ("params", "display", "source") if key in v}
            for k, v in crit.items()
        },
    }


def criteria_catalog() -> List[Dict[str, Any]]:
    return criteria_mod.catalog_for_llm()


def play_catalog() -> List[Dict[str, Any]]:
    return plays_mod.catalog_for_llm()
