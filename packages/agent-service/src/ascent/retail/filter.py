"""Keep US beauty-first stores from Foursquare OS Places.

Hair salons and spas stay out unless the name already looks like a product
retailer. National chains that will not take a new indie brand are dropped.
"""

from __future__ import annotations

import re
from typing import Any, Iterable
from urllib.parse import urlparse

PLACE_CAP = 1_000_000

COSMETICS_IDS = frozenset({
    "4bf58dd8d48988d10c951735",  # Cosmetics Store
    "52f2ab2ebcbc57f1066b8b23",  # Perfume Store
})
BOUTIQUE_IDS = frozenset({"4bf58dd8d48988d104951735"})
GIFT_IDS = frozenset({"4bf58dd8d48988d128951735"})
SKIN_IDS = frozenset({"63be6904847c3692a84b9b4b"})
GROCERY_IDS = frozenset({
    "4bf58dd8d48988d118951735",  # Grocery Store
    "52f2ab2ebcbc57f1066b8b46",  # Supermarket
})
SALON_SPA_IDS = frozenset({
    "4bf58dd8d48988d110951735",  # Hair Salon
    "4bf58dd8d48988d1ed941735",  # Spa
})

COSMETICS_LABELS = ("cosmetics store", "perfume store", "cosmetics shop")
BOUTIQUE_LABELS = ("boutique",)
GIFT_LABELS = ("gift store", "gift shop")
SKIN_LABELS = ("skin care clinic", "skincare clinic")
GROCERY_LABELS = ("grocery store", "supermarket")
SALON_SPA_LABELS = ("hair salon", "spa")

BEAUTY_NAME = re.compile(
    r"beauty\s*supply|k-?beauty|korean\s+beauty|cosmetics|\bskincare\b|\bskin\s*care\b",
    re.I,
)
ASIAN_GROCER = re.compile(
    r"\bh[\s-]?mart\b|99\s*ranch|korean|asian|tokyo|mitsuwa|lotte|hmart|"
    r"\bchina\s*town\b|oriental\s+market|ranch\s*99|zion\s+market|\bassi\b",
    re.I,
)
RETAIL_SALON = re.compile(
    r"beauty\s*supply|cosmetics|k-?beauty|korean\s+beauty|skincare|skin\s*care",
    re.I,
)

CHAIN_NAMES = (
    "sephora",
    "ulta",
    "target",
    "walmart",
    "cvs",
    "walgreens",
)

MATERNITY_CHAIN_NAMES = CHAIN_NAMES + (
    "babies r us",
    "babiesrus",
    "buy buy baby",
    "buybuy baby",
    "carter's",
    "carters",
)

BABY_IDS = frozenset({"52f2ab2ebcbc57f1066b8b32"})  # Baby Store
MATERNITY_CLINIC_IDS = frozenset({"56aa371be4b08b9a8d5734ff"})  # Maternity Clinic
WOMENS_HEALTH_IDS = frozenset({"63be6904847c3692a84b9bdf"})  # Women's Health Clinic
KIDS_CLOTHING_IDS = frozenset({"4bf58dd8d48988d105951735"})  # Children's Clothing Store

BABY_LABELS = ("baby store",)
MATERNITY_CLINIC_LABELS = ("maternity clinic",)
WOMENS_HEALTH_LABELS = ("women's health clinic", "womens health clinic")
KIDS_CLOTHING_LABELS = ("children's clothing store", "kids store")

MATERNITY_NAME = re.compile(
    r"maternity|prenatal|pregnan|motherhood|ob[\s-]?gyn|midwife|baby\s*boutique|baby\s*store|bumps?",
    re.I,
)

_HOST_RE = re.compile(r"^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")
_MULTI_SLD = frozenset({"co", "com", "org", "net", "ac", "gov"})


def _as_list(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return []
        if text.startswith("[") and text.endswith("]"):
            inner = text[1:-1]
            return [part.strip().strip("'\"") for part in inner.split(",") if part.strip().strip("'\"")]
        return [text]
    if isinstance(value, (list, tuple)):
        return [str(item).strip() for item in value if str(item).strip()]
    return [str(value).strip()]


def _labels(place: dict[str, Any]) -> list[str]:
    return [item.lower() for item in _as_list(place.get("fsq_category_labels") or place.get("category_labels"))]


def _ids(place: dict[str, Any]) -> set[str]:
    return {item.lower() for item in _as_list(place.get("fsq_category_ids") or place.get("category_ids"))}


def _has_label(labels: list[str], needles: tuple[str, ...]) -> bool:
    blob = " | ".join(labels)
    return any(needle in blob for needle in needles)


def is_chain(name: str | None) -> bool:
    text = (name or "").strip().lower()
    if not text:
        return False
    return any(re.search(rf"\b{re.escape(chain)}\b", text) for chain in CHAIN_NAMES)


def public_host(input: str | None) -> str | None:
    """Host only, or None if it isn't a plain public domain (no IPs, no localhost, no ports)."""
    if not input:
        return None
    host = input.strip().lower()
    host = re.sub(r"^https?://", "", host).split("/")[0].split("?")[0].split("#")[0].rstrip(".")
    if ":" in host:
        host = host.split(":", 1)[0]
    if host.startswith("www."):
        host = host[4:]
    if not _HOST_RE.match(host) or re.fullmatch(r"\d+(\.\d+){3}", host):
        return None
    if host.endswith(".local") or host.endswith(".internal") or host in {"localhost"}:
        return None
    return host


def registrable_domain(host: str | None) -> str | None:
    clean = public_host(host or "")
    if not clean:
        return None
    parts = clean.split(".")
    if len(parts) >= 3 and parts[-2] in _MULTI_SLD and len(parts[-1]) == 2:
        return ".".join(parts[-3:])
    if len(parts) >= 2:
        return ".".join(parts[-2:])
    return clean


def domain_of(website: str | None) -> str | None:
    if not website:
        return None
    raw = website.strip()
    if not raw:
        return None
    if "://" not in raw:
        raw = "https://" + raw
    try:
        parsed = urlparse(raw)
    except ValueError:
        return None
    return registrable_domain(parsed.hostname or parsed.path)


def place_priority(place: dict[str, Any]) -> int | None:
    """Lower is better. None means the place is out of the beauty-first set."""
    name = str(place.get("name") or "")
    ids = _ids(place)
    labels = _labels(place)
    if ids & COSMETICS_IDS or _has_label(labels, COSMETICS_LABELS):
        return 1
    if BEAUTY_NAME.search(name):
        return 2
    grocery = bool(ids & GROCERY_IDS or _has_label(labels, GROCERY_LABELS))
    if grocery and ASIAN_GROCER.search(name):
        return 3
    if ids & BOUTIQUE_IDS or _has_label(labels, BOUTIQUE_LABELS):
        return 4
    if ids & GIFT_IDS or _has_label(labels, GIFT_LABELS):
        return 5
    if ids & SKIN_IDS or _has_label(labels, SKIN_LABELS):
        return 6
    salon = bool(ids & SALON_SPA_IDS or _has_label(labels, SALON_SPA_LABELS))
    if salon and RETAIL_SALON.search(name):
        return 7
    return None


def is_maternity_chain(name: str | None) -> bool:
    text = (name or "").strip().lower()
    if not text:
        return False
    return any(re.search(rf"\b{re.escape(chain)}\b", text) for chain in MATERNITY_CHAIN_NAMES)


def maternity_priority(place: dict[str, Any]) -> int | None:
    name = str(place.get("name") or "")
    ids = _ids(place)
    labels = _labels(place)
    if ids & MATERNITY_CLINIC_IDS or _has_label(labels, MATERNITY_CLINIC_LABELS):
        return 1
    if ids & BABY_IDS or _has_label(labels, BABY_LABELS):
        return 2
    if MATERNITY_NAME.search(name):
        return 3
    if ids & WOMENS_HEALTH_IDS or _has_label(labels, WOMENS_HEALTH_LABELS):
        return 4
    kids = bool(ids & KIDS_CLOTHING_IDS or _has_label(labels, KIDS_CLOTHING_LABELS))
    if kids and MATERNITY_NAME.search(name):
        return 5
    return None


def keep_maternity_place(place: dict[str, Any]) -> bool:
    country = str(place.get("country") or "").upper()
    if country and country != "US":
        return False
    if place.get("date_closed"):
        return False
    if is_maternity_chain(str(place.get("name") or "")):
        return False
    return maternity_priority(place) is not None


def keep_place(place: dict[str, Any]) -> bool:
    country = str(place.get("country") or "").upper()
    if country and country != "US":
        return False
    if place.get("date_closed"):
        return False
    if is_chain(str(place.get("name") or "")):
        return False
    return place_priority(place) is not None


def _rank(places: Iterable[dict[str, Any]], keep, priority, cap: int, segment: str) -> list[dict[str, Any]]:
    kept: list[dict[str, Any]] = []
    for place in places:
        if not keep(place):
            continue
        row = dict(place)
        row["priority"] = priority(place)
        row["domain"] = domain_of(str(place.get("website") or "") or None)
        row["has_website"] = bool(row["domain"])
        row["segment"] = segment
        kept.append(row)
    kept.sort(key=lambda row: (
        int(row["priority"] or 9),
        0 if row["has_website"] else 1,
        _refresh_desc(row.get("date_refreshed")),
        str(row.get("name") or "").lower(),
    ))
    return kept[: max(0, cap)]


def rank_places(places: Iterable[dict[str, Any]], cap: int = PLACE_CAP) -> list[dict[str, Any]]:
    return _rank(places, keep_place, place_priority, cap, "beauty")


def rank_maternity_places(places: Iterable[dict[str, Any]], cap: int = PLACE_CAP) -> list[dict[str, Any]]:
    return _rank(places, keep_maternity_place, maternity_priority, cap, "maternity")


def _refresh_desc(value: Any) -> str:
    """Sort helper: newer ISO dates come first."""
    text = str(value or "")
    return "".join(chr(255 - ord(ch)) if ord(ch) < 255 else ch for ch in text)


def group_by_domain(places: Iterable[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    groups: dict[str, list[dict[str, Any]]] = {}
    for place in places:
        domain = place.get("domain") or domain_of(str(place.get("website") or "") or None)
        if not domain:
            continue
        groups.setdefault(str(domain), []).append(place)
    return groups
