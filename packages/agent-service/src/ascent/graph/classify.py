"""Heuristic tagging of a TikTok account from its name + bio.

Everything here runs on what the following-list response already gives us
(``nickname`` + ``signature``), so tagging costs zero API calls. That is the
whole point: the following page returns each profile inline, and re-fetching a
person to learn they are a beauty creator in LA would multiply the crawl cost
by 30x for information already on screen.

Tags are deliberately coarse. They rank seed candidates and feed the per-page
harvest curve; they are not a final classification of the creator.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

__all__ = ["Tags", "TOPIC_KEYS", "classify", "extract_email", "is_target", "metro_of"]

# Bios put the address behind an emoji, a "based in", or nothing at all, so we
# match the city name anywhere in the text rather than trying to find the line.
# Several cities can share a metro; the specific ones come first so a San Diego
# creator keeps their city instead of collapsing into "california".
#
# Bare "la" is a Spanish article — only accept it next to a pin, the state, or
# "based". Same idea for two-letter state codes: `📍CA` and `, CA` are real
# location lines; a lone `ca` inside a word is not.
_METROS: list[tuple[str, str, list[str]]] = [
    # (metro key, city, patterns)
    ("la", "los angeles", [
        r"los\s*angeles", r"\bl\.a\.", r"\bsocal\b", r"southern california",
        r"\bhollywood\b", r"west hollywood", r"santa monica", r"long beach",
        r"\bpasadena\b", r"\bburbank\b", r"culver city", r"\bglendale\b",
        r"beverly hills", r"\bbeverly\s*hills\b", r"\bmalibu\b", r"\bvenice\s*beach\b",
        r"\bla\s*,?\s*(?:ca|calif|california)\b", r"\bin\s+la\b", r"\bla\s+based\b",
        # Pin-anchored LA: "📍LA" / "LA 📍". Bare "la" alone stays rejected.
        r"📍\s*la\b", r"\bla\s*📍",
    ]),
    ("new_york", "new york", [
        r"new\s*york", r"\bnyc\b", r"\bn\.y\.c", r"\bbrooklyn\b", r"\bmanhattan\b",
        r"\bqueens\s*,?\s*ny\b", r"\bny\s*,?\s*ny\b",
        r"📍\s*nyc\b", r"\bnyc\s*📍", r"📍\s*ny\b", r"\bny\s*📍",
        r",\s*ny\b", r"\bny\s*,?\s*usa\b",
    ]),
    ("miami", "miami", [
        r"\bmiami\b", r"south florida", r"\bmia\s*,?\s*fl\b", r"\bbrickell\b",
        r"📍\s*mia\b", r"\bmia\s*📍", r"📍\s*miami\b",
    ]),
    ("miami", "fort lauderdale", [r"fort lauderdale"]),
    ("california", "san diego", [r"san diego"]),
    ("california", "san francisco", [r"san francisco", r"\bsf\s*,?\s*ca\b", r"\bbay area\b"]),
    ("california", "orange county", [
        r"orange county", r"\birvine\b", r"\banaheim\b", r"\boc\s*,?\s*ca\b",
    ]),
    ("california", "san jose", [r"san jose"]),
    ("california", "sacramento", [r"\bsacramento\b"]),
    ("california", "california", [
        r"\bcalifornia\b", r"\bcali\b",
        # State code with a location cue. Bare "ca" alone is too noisy.
        r"📍\s*ca\b", r"\bca\s*📍", r",\s*ca\b", r"\bbased\s+in\s+ca\b",
    ]),
]

# Known-but-not-target cities. We still record where they are (the plan keeps
# every row, small city or not); metro becomes "other" for US cities and "intl"
# for everywhere else. The split matters because the fallback when the target
# metros run dry is *US* big cities — shipping a seeding product to London is a
# different problem.
_OTHER_CITIES: list[tuple[str, list[str]]] = [
    ("dallas", [r"\bdallas\b", r"\bdfw\b", r"\bdtx\b"]),
    ("houston", [r"\bhouston\b", r"\bhtx\b"]),
    ("austin", [r"\baustin\b", r"\batx\b", r"\bsatx\b"]),
    ("san antonio", [r"san antonio"]),
    ("chicago", [r"\bchicago\b", r"\bchi\s*town\b"]),
    ("atlanta", [r"\batlanta\b", r"\batl\b"]),
    ("seattle", [r"\bseattle\b", r"\bpnw\b"]),
    ("phoenix", [r"\bphoenix\b", r"\bscottsdale\b", r"\bgilbert\s*,?\s*az\b"]),
    ("las vegas", [r"las vegas", r"\bvegas\b"]),
    ("denver", [r"\bdenver\b", r"\bcolorado\b"]),
    ("boston", [r"\bboston\b"]),
    ("nashville", [r"\bnashville\b"]),
    ("orlando", [r"\borlando\b", r"\btampa\b"]),
    ("philadelphia", [r"\bphiladelphia\b", r"\bphilly\b"]),
    ("portland", [r"\bportland\b"]),
    ("detroit", [r"\bdetroit\b", r"metro detroit"]),
    ("charlotte", [r"\bcharlotte\b"]),
    ("memphis", [r"\bmemphis\b"]),
    ("baltimore", [r"\bbaltimore\b"]),
    ("raleigh", [r"\braleigh\b"]),
    ("boise", [r"\bboise\b"]),
    ("st augustine", [r"st\.?\s*aug(?:ustine)?\b"]),
    ("rio grande valley", [r"\brgv\b", r"rio grande valley"]),
    # State-level cues when the city itself is missing. City label is the state
    # name so a later enrichment can still tell Texas from Florida.
    ("florida", [
        r"\bflorida\b", r"📍\s*fl\b", r"\bfl\s*📍", r",\s*fl\b", r"\bbased\s+in\s+fl\b",
    ]),
    ("texas", [
        r"\btexas\b", r"📍\s*tx\b", r"\btx\s*📍", r",\s*tx\b", r"\bbased\s+in\s+tx\b",
    ]),
    ("arizona", [
        r"\barizona\b", r"📍\s*az\b", r"\baz\s*📍", r",\s*az\b", r"\bbased\s+in\s+az\b",
    ]),
    ("new jersey", [
        r"new\s*jersey", r"📍\s*nj\b", r"\bnj\s*📍", r",\s*nj\b",
    ]),
    ("north carolina", [
        r"north\s*carolina", r"📍\s*nc\b", r"\bnc\s*📍", r",\s*nc\b", r"\benc\b",
    ]),
    ("south carolina", [
        r"south\s*carolina", r"📍\s*sc\b", r"\bsc\s*📍", r",\s*sc\b",
    ]),
    ("ohio", [r"\bohio\b", r"📍\s*oh\b", r"\boh\s*📍", r",\s*oh\b"]),
    ("michigan", [r"\bmichigan\b", r"📍\s*mi\b", r"\bmi\s*📍", r",\s*mi\b"]),
    ("georgia", [r"\bgeorgia\b", r"📍\s*ga\b", r"\bga\s*📍", r",\s*ga\b"]),
    ("illinois", [r"\billinois\b", r"📍\s*il\b", r"\bil\s*📍", r",\s*il\b"]),
    ("pennsylvania", [r"\bpennsylvania\b", r"📍\s*pa\b", r"\bpa\s*📍", r",\s*pa\b"]),
    ("massachusetts", [
        r"\bmassachusetts\b", r"📍\s*ma\b", r"\bma\s*📍", r",\s*ma\b",
        r"southcoast", r"south\s*coast",
    ]),
    ("maryland", [r"\bmaryland\b", r"📍\s*md\b", r"\bmd\s*📍", r",\s*md\b"]),
    ("connecticut", [r"\bconnecticut\b", r"📍\s*ct\b", r"\bct\s*📍", r",\s*ct\b"]),
    ("minnesota", [r"\bminnesota\b", r"📍\s*mn\b", r"\bmn\s*📍", r",\s*mn\b"]),
    ("tennessee", [r"\btennessee\b", r"📍\s*tn\b", r"\btn\s*📍", r",\s*tn\b"]),
    ("colorado", [r"📍\s*co\b", r"\bco\s*📍", r",\s*co\b"]),
    ("washington", [r"📍\s*wa\b", r"\bwa\s*📍", r",\s*wa\b"]),
    # Short codes that are also English words (or, in, ok, hi, id) only count
    # with a pin — `, or` / `, in` would match half the bios on the platform.
    ("oregon", [r"\boregon\b", r"📍\s*or\b", r"\bor\s*📍"]),
    ("nevada", [r"\bnevada\b", r"📍\s*nv\b", r"\bnv\s*📍", r",\s*nv\b"]),
    ("virginia", [r"\bvirginia\b", r"📍\s*va\b", r"\bva\s*📍", r",\s*va\b"]),
    ("indiana", [r"\bindiana\b", r"📍\s*in\b", r"\bin\s*📍"]),
    ("missouri", [r"\bmissouri\b", r"📍\s*mo\b", r"\bmo\s*📍", r",\s*mo\b"]),
    ("wisconsin", [r"\bwisconsin\b", r"📍\s*wi\b", r"\bwi\s*📍", r",\s*wi\b"]),
    ("alabama", [r"\balabama\b", r"📍\s*al\b", r"\bal\s*📍", r",\s*al\b"]),
    ("kentucky", [r"\bkentucky\b", r"📍\s*ky\b", r"\bky\s*📍", r",\s*ky\b"]),
    ("utah", [r"\butah\b", r"📍\s*ut\b", r"\but\s*📍", r",\s*ut\b"]),
    ("idaho", [r"\bidaho\b", r"📍\s*id\b", r"\bid\s*📍"]),
    ("hawaii", [r"\bhawaii\b", r"📍\s*hi\b", r"\bhi\s*📍"]),
    ("new mexico", [r"new\s*mexico", r"📍\s*nm\b", r"\bnm\s*📍", r",\s*nm\b", r"\b505\b"]),
    ("oklahoma", [r"\boklahoma\b", r"📍\s*ok\b", r"\bok\s*📍"]),
]

_INTL_CITIES: list[tuple[str, list[str]]] = [
    ("toronto", [r"\btoronto\b", r"\bgta\b"]),
    ("vancouver", [r"\bvancouver\b"]),
    ("london", [r"\blondon\b"]),
    ("sydney", [r"\bsydney\b", r"\bmelbourne\b"]),
    ("brisbane", [r"\bbrisbane\b"]),
    ("dubai", [r"\bdubai\b", r"\buae\b"]),
    ("seoul", [r"\bseoul\b", r"\bkorea\b"]),
    ("mexico city", [r"\bcdmx\b", r"mexico\s*city", r"\bcondesa\b"]),
    ("finland", [r"\bfinland\b", r"🇫🇮"]),
    ("germany", [r"\bgermany\b", r"🇩🇪", r"\bberlin\b", r"\bmunich\b"]),
    ("netherlands", [r"\bnetherlands\b", r"🇳🇱", r"\bamsterdam\b", r"📍\s*nl\b", r"\bnl\s*📍"]),
    ("australia", [r"\baustralia\b", r"🇦🇺", r"\btasmania\b"]),
    ("brazil", [r"\bbrazil\b", r"\bbrasil\b", r"🇧🇷"]),
    ("italy", [r"\bitaly\b", r"🇮🇹", r"lake\s*como", r"\bmilan\b"]),
    ("uk", [r"🇬🇧", r"\bbrighton\b", r"\bmanchester\b", r"\buk\b"]),
]

_UGC = [r"\bugc\b", r"user[\s-]*generated", r"\bugc\s*creator\b"]

_BEAUTY = [
    r"\bbeauty\b", r"\bskincare\b", r"\bskin care\b", r"\bmakeup\b", r"\bmua\b",
    r"\bcosmetics\b", r"\bhaircare\b", r"\bhair care\b", r"\besthetician\b",
    r"\bglam\b", r"\bgrwm\b", r"\blashes\b", r"\bbrows\b", r"\bnails\b",
    r"\bfragrance\b", r"\bperfume\b",
]

# A beauty account that is a shop, not a person who makes content. Their
# following lists hold clients, not creators, so they are neither targets nor
# seeds. UGC accounts are exempt — a creator who also takes bookings is still a
# creator. Kept strict on purpose: a false hit drops a creator from the target.
_BEAUTY_BUSINESS = [
    # Booking platforms. A creator's bio never names these.
    r"\bvagaro\b", r"gloss\s*genius", r"\bbooksy\b", r"\bstyleseat\b", r"\bfresha\b",
    r"\bacuity\b", r"\bsquare\s*appointments\b",
    # The service itself is the account.
    r"\baccepting new clients\b", r"\bwalk[\s-]?ins?\b", r"\bby appointment\b",
    r"\bappointments?\b", r"\bbook(?:ing)?\s+now\b", r"\bbook (?:your|an|online)\b",
    r"\bopen (?:mon|tue|wed|thu|fri|sat|sun)",
    # The trades, as opposed to someone who films them.
    r"\b(?:nail|lash|brow|wax|spray tan|hair)\s+tech\b",
    r"\b(?:hair|nail|lash|brow)\s+stylist\b",
    r"\blicensed\s+(?:esthetician|cosmetologist|mua|nail|lash)\b",
    r"\bcosmetologist\b", r"\besthetician\s+services?\b",
    # A premises.
    r"\b(?:beauty|hair|nail|lash|brow|wax|tanning|spray tan)\s+(?:salon|studio|spa|bar|lounge|suite)s?\b",
    r"\b(?:salon|spa)\s+(?:suite|studio)s?\b",
    r"\bsalon\b",
    r"\b\d{2,5}\s+[a-z0-9.'\-]+(?:\s+[a-z0-9.'\-]+){0,3}\s+(?:st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive)\b",
    r"\bllc\b",
]

# Extra bio signal worth keeping. Not used for ranking today; it is cheap to
# collect now and expensive to backfill (it would mean re-walking every list).
_TOPICS: list[tuple[str, list[str]]] = [
    ("fashion", [r"\bfashion\b", r"\bstyle\b", r"\boutfit", r"\bootd\b", r"\bthrift"]),
    ("fitness", [r"\bfitness\b", r"\bgym\b", r"\bworkout", r"\bpilates\b", r"\brunning\b"]),
    ("wellness", [r"\bwellness\b", r"\bhealth\b", r"\bholistic\b", r"\bmental health\b"]),
    ("mom", [r"\bmom\b", r"\bmama\b", r"\bmotherhood\b", r"\bmommy\b", r"\bparent"]),
    ("food", [r"\bfood\b", r"\brecipe", r"\bcooking\b", r"\bbaking\b", r"\bfoodie\b"]),
    ("travel", [r"\btravel\b", r"\bwanderlust\b", r"\bflight deals\b"]),
    ("home", [r"\bhome decor\b", r"\bhomebody\b", r"\binterior\b", r"\bcleaning\b"]),
    ("pets", [r"\bdog mom\b", r"\bcat mom\b", r"\bpuppy\b", r"\bpet\b"]),
    ("tech", [r"\btech\b", r"\bgadget", r"\bapp dev\b"]),
    ("lifestyle", [r"\blifestyle\b", r"\bdaily vlog", r"\bvlog\b"]),
    ("wedding", [r"\bbride\b", r"\bwedding\b", r"\bengaged\b"]),
    ("tiktok_shop", [r"tiktok shop", r"\bttshop\b", r"\baffiliate\b", r"\bshop my\b"]),
    ("amazon", [r"\bamazon\b", r"\bstorefront\b"]),
    ("collab", [r"\bcollab", r"\bpartnership", r"\bbrand deals?\b", r"\bwork with me\b"]),
    ("agency", [r"\bagency\b", r"\bmanaged by\b", r"\brepped by\b", r"\broster\b"]),
]

#: Closed vocabulary for LLM topic enrichment — keep in sync with ``_TOPICS``.
TOPIC_KEYS: tuple[str, ...] = tuple(name for name, _ in _TOPICS)

_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")

# Role addresses belong to a brand or a manager, not the creator; prefer a
# personal one when the bio lists both.
_ROLE_PREFIXES = ("info@", "hello@", "contact@", "support@", "admin@", "press@", "team@")


def _matches(patterns: list[str], text: str) -> bool:
    return any(re.search(p, text) for p in patterns)


def extract_email(text: str) -> str | None:
    """First email in the bio, preferring a personal address over a role one."""
    found = _EMAIL_RE.findall(text or "")
    if not found:
        return None
    cleaned = [e.strip(" .,:;") for e in found]
    personal = [e for e in cleaned if not e.lower().startswith(_ROLE_PREFIXES)]
    return (personal or cleaned)[0]


def is_target(
    *,
    is_ugc: bool,
    is_beauty: bool,
    is_beauty_business: bool,
    geo: str,
) -> bool:
    """What the crawl is trying to collect.

    A US (or no-location) account that is UGC, or a beauty creator. Beauty
    businesses — salons, shops, anyone selling appointments — are not creators,
    unless they are also UGC. ``geo`` comes from :func:`account_geo`.
    """
    creator = is_ugc or (is_beauty and not is_beauty_business)
    return creator and geo != "intl"


def metro_of(text: str) -> tuple[str | None, str | None]:
    """(city, metro) for a bio. metro is a boost key, "other", or None."""
    text = (text or "").lower()
    for metro, city, patterns in _METROS:
        if _matches(patterns, text):
            return city, metro
    for city, patterns in _OTHER_CITIES:
        if _matches(patterns, text):
            return city, "other"
    for city, patterns in _INTL_CITIES:
        if _matches(patterns, text):
            return city, "intl"
    return None, None


@dataclass
class Tags:
    is_ugc: bool = False
    is_beauty: bool = False
    # Beauty account that sells appointments rather than content. Only matters
    # for accounts that are not UGC — see ``is_target``.
    is_beauty_business: bool = False
    city: str | None = None
    metro: str | None = None
    email: str | None = None
    topics: list[str] = field(default_factory=list)


def classify(name: str, bio: str, *, tt_seller: bool = False) -> Tags:
    """Tag one account from the fields the following list already returned."""
    text = f"{name or ''}\n{bio or ''}".lower()
    city, metro = metro_of(text)
    topics = [topic for topic, patterns in _TOPICS if _matches(patterns, text)]
    if tt_seller and "tiktok_shop" not in topics:
        topics.append("tiktok_shop")
    email = extract_email(bio or "")
    # A dedicated collab address (jayneugc@gmail.com) says the same thing as
    # "UGC" in the bio text, and word boundaries would never catch it.
    email_is_ugc = bool(email) and "ugc" in email.split("@")[0].lower()
    return Tags(
        is_ugc=_matches(_UGC, text) or email_is_ugc,
        is_beauty=_matches(_BEAUTY, text),
        is_beauty_business=_matches(_BEAUTY_BUSINESS, text),
        city=city,
        metro=metro,
        email=email,
        topics=topics,
    )
