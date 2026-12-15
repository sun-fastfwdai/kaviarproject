"""The search catalog — fixed in code, never asked of the prompt.

A model choosing its own queries produces a different brief for the same brand
on every run, and the query set is exactly what decides whether the brief has
the three competitor kinds and a compliance section at all. So the questions
live here and the model only gets to answer them.

Three batches, in order, because the third depends on the second's answer:

1. :func:`market_queries` — where the brand sits, what it costs, who talks
   about it. Runs off the URL alone, in parallel with the site fetch.
2. :func:`competitor_voc_queries` — the named competitors and what real buyers
   say. Needs the site read first, or the "competitors" are guesses.
3. :func:`compliance_queries` — keyed to the product class. A cosmetic and a
   bottle of makgeolli have almost no rules in common, so asking the same
   questions of both would waste the batch on one of them.

Every query is public-web phrasing, not a prompt: short, quoted where a brand
name would otherwise scatter, and English where the US answer lives.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Iterable, Sequence

__all__ = [
    "CategoryHint",
    "classify_site",
    "competitor_seeds",
    "compliance_queries",
    "competitor_voc_queries",
    "detect_alcohol",
    "market_queries",
    "presence_queries",
]

_BEAUTY = re.compile(
    r"(beauty|skincare|skin care|cosmetic|serum|toner|cleanser|sunscreen|makeup|"
    r"뷰티|스킨케어|화장품|화장품류|세럼|토너|선크림)",
    re.IGNORECASE,
)
#: Alcohol is not a product class in the schema (the FDA one is ``food``), but
#: it changes who the regulator is — TTB, a state licence, a three-tier
#: distributor — so it gets its own questions whenever the site smells of it.
_ALCOHOL = re.compile(
    r"(alcohol|abv|makgeolli|soju|sool|brewery|brewing|distiller|liqueur|sake|"
    r"wine|beer|spirits|막걸리|소주|증류|양조|도가|주류|탁주|약주|청주)",
    re.IGNORECASE,
)


def _clean(text: str | None) -> str:
    return re.sub(r"\s+", " ", str(text or "")).strip()


def _quoted(text: str) -> str:
    """Quote a multi-word name so search treats it as one thing."""
    clean = _clean(text)
    return f'"{clean}"' if " " in clean else clean


def _dedupe(queries: Iterable[str]) -> list[str]:
    seen: dict[str, None] = {}
    for query in queries:
        clean = _clean(query)
        if clean:
            seen.setdefault(clean, None)
    return list(seen)


def detect_alcohol(*texts: str | None) -> bool:
    """Whether anything read so far suggests an alcoholic product."""
    return any(_ALCOHOL.search(text) for text in texts if text)


# ---------------------------------------------------------------------------
# The classification hint that batches 2 and 3 are keyed to
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class CategoryHint:
    """What the site looks like, decided by keyword, not by a model.

    Deterministic on purpose: this hint chooses which searches run, and a run
    whose searches change every time cannot be compared against the last one.
    The LLM still owns the final ``product_class`` in the brief — it has read
    the claims and the ingredients, and it may disagree with this guess.
    """

    category: str = ""
    #: A ``schema.ProductClass`` value.
    product_class: str = "unknown"
    #: The job in plain words, used to find US brands and drugstore substitutes.
    job: str = ""
    alcohol: bool = False


#: (pattern, category, product_class, job). First match wins, so the specific
#: products come before the umbrella categories.
_CATEGORY_RULES: tuple[tuple[str, str, str, str], ...] = (
    (r"sunscreen|spf\s?\d|선크림|자외선", "sunscreen", "cosmetic", "daily sunscreen"),
    (r"serum|앰플|세럼", "serum", "cosmetic", "brightening serum"),
    (r"toner|토너|스킨", "toner", "cosmetic", "hydrating toner"),
    (r"cleanser|클렌저|클렌징", "cleanser", "cosmetic", "gentle cleanser"),
    (r"lip balm|lipstick|립밤|립스틱|틴트", "lip", "cosmetic", "lip color"),
    (r"shampoo|scalp|샴푸|두피", "hair care", "cosmetic", "scalp care shampoo"),
    (r"perfume|fragrance|향수|향", "fragrance", "cosmetic", "everyday fragrance"),
    (r"supplement|vitamin|probiotic|영양제|유산균|비타민", "supplement", "dietary_supplement", "daily supplement"),
    (r"makgeolli|soju|brewery|wine|막걸리|소주|주류|양조", "traditional alcohol", "food", "craft rice wine"),
    (r"tea|coffee|beverage|drink|차|음료|커피", "beverage", "food", "everyday drink"),
    (r"snack|sauce|noodle|kimchi|과자|소스|라면|김치|간식", "packaged food", "food", "korean pantry staple"),
    (r"candle|diffuser|home fragrance|캔들|디퓨저", "home fragrance", "general_consumer", "home scent"),
    (r"skincare|스킨케어|화장품|cosmetic", "skincare", "cosmetic", "skincare routine"),
    (r"apparel|clothing|bag|jewelry|의류|가방|주얼리", "accessory", "general_consumer", "everyday accessory"),
)


def classify_site(text: str, *, title: str = "", description: str = "") -> CategoryHint:
    """Guess category, product class and job from the site's own words."""
    blob = _clean(f"{title} {description} {text}")[:20_000]
    if not blob:
        return CategoryHint()

    alcohol = detect_alcohol(blob)
    for pattern, category, product_class, job in _CATEGORY_RULES:
        if re.search(pattern, blob, re.IGNORECASE):
            return CategoryHint(
                category=category, product_class=product_class, job=job, alcohol=alcohol
            )
    if alcohol:
        return CategoryHint(
            category="traditional alcohol",
            product_class="food",
            job="craft rice wine",
            alcohol=True,
        )
    return CategoryHint()


#: K-brands with real US shelf presence, by category. Used **only to seed batch-2
#: price/vs lookups** — nothing here reaches the brief unless a search result
#: confirms it. Without seeds the second batch has no names to confirm, and the
#: ``k_brand_in_us`` column comes back empty for every brand.
_COMPETITOR_SEEDS: dict[str, tuple[str, ...]] = {
    "sunscreen": ("Beauty of Joseon", "Round Lab", "Innisfree"),
    "serum": ("Anua", "COSRX", "Beauty of Joseon"),
    "toner": ("Anua", "Round Lab", "COSRX"),
    "cleanser": ("Anua", "COSRX", "Banila Co"),
    "skincare": ("Anua", "COSRX", "Beauty of Joseon"),
    "lip": ("Rom&nd", "Laneige", "Tirtir"),
    "hair care": ("Mise en Scene", "Amos Professional", "Daeng Gi Meo Ri"),
    "fragrance": ("Tamburins", "Nonfiction", "Le Labo"),
    "supplement": ("Korea Ginseng Corp", "Ritual", "Seed Health"),
    "traditional alcohol": ("Jinro", "Hana Makgeolli", "Tokki Soju"),
    "beverage": ("Osulloc", "Yakult", "Vita Coco"),
    "packaged food": ("Bibigo", "Nongshim", "Momofuku Goods"),
    "home fragrance": ("Nonfiction", "Tamburins", "Diptyque"),
    "accessory": ("Marhen J", "Stand Oil", "Baggu"),
}


def competitor_seeds(category: str, *, alcohol: bool = False) -> tuple[str, ...]:
    """Candidate names for batch 2 to price-check. Empty when the category is unknown."""
    if alcohol:
        return _COMPETITOR_SEEDS["traditional alcohol"]
    return _COMPETITOR_SEEDS.get(_clean(category).lower(), ())


# ---------------------------------------------------------------------------
# Batch 1 — the market
# ---------------------------------------------------------------------------


def market_queries(brand: str, category: str = "") -> list[str]:
    """Price, US availability, and whether anyone is already talking.

    ``{brand} 후기`` is deliberate: the Korean reviews exist today and the US
    ones may not, and a brief with no voice of customer is a brief nobody
    believes.
    """
    name = _quoted(brand)
    cat = _clean(category)
    queries = [
        f"{name} US buy price",
        f"{name} Amazon OR Sephora OR Ulta",
        f"{name} reddit",
        f"{_clean(brand)} 후기",
        f"{name} review",
    ]
    if cat:
        queries.append(
            f"{cat} K-beauty US" if _BEAUTY.search(cat) else f"Korean {cat} United States market"
        )
    return _dedupe(queries)


# ---------------------------------------------------------------------------
# Batch 2 — competitors and voice of customer
# ---------------------------------------------------------------------------


def presence_queries(brand: str) -> list[str]:
    """Where the brand's own Instagram, TikTok and Amazon pages would be.

    Footer links are the better source when the site prints them. These exist
    for the brand that links nothing — a search hit is how the handle gets
    found at all. Six queries, under the batch cap.
    """
    name = _quoted(brand)
    clean = _clean(brand)
    return _dedupe(
        [
            f"{name} instagram",
            f"{name} tiktok",
            f"{name} amazon store",
            f"site:instagram.com {clean}",
            f"site:tiktok.com {clean}",
            f"site:amazon.com {clean}",
        ]
    )


def competitor_voc_queries(
    brand: str,
    *,
    category: str = "",
    job: str = "",
    competitors: Sequence[str] = (),
) -> list[str]:
    """Confirm prices for the competitors batch 1 surfaced, and find real comments.

    ``job`` is the job-to-be-done in plain words ("sunscreen that doesn't
    pill"). It is what finds the *US* brands and the drugstore substitutes —
    searching the category name only ever returns more Korean brands.
    """
    cat = _clean(category)
    task = _clean(job) or cat
    queries: list[str] = []

    for competitor in list(competitors)[:3]:
        name = _quoted(competitor)
        if not name:
            continue
        queries.append(f"{name} price")
        queries.append(f"site:reddit.com I bought {_clean(competitor)}")

    if task:
        queries.append(f"best {task} reddit")
        queries.append(f"{task} CeraVe OR drugstore dupe")
        queries.append(f"{task} Amazon best seller brand")
    if cat:
        queries.append(f"{cat} US brands 2026")
    queries.append(f"{_quoted(brand)} vs")
    return _dedupe(queries)


# ---------------------------------------------------------------------------
# Batch 3 — compliance, keyed to the product class
# ---------------------------------------------------------------------------

_CLASS_QUERIES: dict[str, tuple[str, ...]] = {
    "cosmetic": (
        "FDA cosmetic vs drug claim difference",
        "MoCRA FDA cosmetic facility registration product listing",
        "FDA prohibited restricted cosmetic ingredients",
    ),
    "drug": (
        "FDA OTC monograph drug listing requirement",
        "FDA drug establishment registration importer",
    ),
    "food": (
        "FDA Prior Notice food import Korea",
        "FDA food facility registration foreign supplier",
        "FDA food labeling allergen requirements imported",
    ),
    "dietary_supplement": (
        "DSHEA structure function claim rules",
        "FDA new dietary ingredient notification",
        "FDA supplement facts panel requirements",
    ),
    "general_consumer": (
        "CPSC import general consumer product certificate",
        "FTC Made in USA labeling imported goods",
    ),
    "unknown": (),
}

_ALCOHOL_QUERIES: tuple[str, ...] = (
    "TTB COLA certificate of label approval imported alcohol",
    "TTB importer basic permit requirements",
    "three tier system alcohol importer state license",
)


def compliance_queries(
    brand: str,
    *,
    product_class: str = "unknown",
    claims: Sequence[str] = (),
    ingredients: Sequence[str] = (),
    alcohol: bool = False,
) -> list[str]:
    """Rules that actually apply, plus this brand's own enforcement history.

    The brand-specific query is the only one that can produce a real blocker:
    a named FDA import alert or recall. Everything else establishes which rules
    to read the site against. There is no attempt to enumerate an agency
    database — what search does not show stays ``unknown`` and goes to ``gaps``.
    """
    queries: list[str] = [
        f"{_quoted(brand)} FDA import alert OR recall",
        "FTC advertising substantiation testimonials endorsements guide",
    ]

    for claim in list(claims)[:3]:
        clean = _clean(claim)
        if clean:
            queries.append(f'"{clean[:60]}" FDA claim allowed')

    for ingredient in list(ingredients)[:2]:
        clean = _clean(ingredient)
        if clean:
            queries.append(f"{clean} California Prop 65 warning")
    if not ingredients:
        queries.append("California Prop 65 warning requirements imported products")

    queries.extend(_CLASS_QUERIES.get(product_class, ()))
    if alcohol:
        queries.extend(_ALCOHOL_QUERIES)
    return _dedupe(queries)
