"""Campaign types (plays) and the fields each one requires.

``campaign_type`` is a closed id from this module. The outreach playbook and
which brief fields are required, defaulted, or not applicable are derived
here — not chosen as a second free-text field, and not left to the prompt.

Follower bands (3k, 10k) are proposal guidance. They are not create gates:
a brief is refused only when a field this play marks required is still blank
after defaults.

What a play marks ``n_a`` it does not have at all, and the gifted plays
(``seeding``, ``organic_ugc``) do not have revision rounds or approval before
posting. Nothing is paid for, so there is nothing to hold back: asking a
creator to redo a post, or to wait for the brand before publishing, is a term
of a paid deal. Leaving either on a gifted brief puts a promise on the signup
form and in Kaya's replies that the campaign cannot keep.

Not everything required is required by the play. ``conditional_required``
answers for shipping, because whether a parcel goes out is something the brief
says and not something the play id decides — the same play is asked where it
ships when a sample is added and not asked when it is not.

A play also carries its ``DisclosureRule``. The disclosure sentence is not
stored here — the model writes one per campaign from the proposal — but what
that sentence has to be true of is, and ``brief.py`` refuses a brief whose
disclosure does not hold.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Dict, Iterable, List, Mapping, Optional, Sequence, Tuple

#: Starting commission shown as a hypothesis, never as an industry rate.
COMMISSION_HYPOTHESIS = "15% (가설 시작값. 업계 평균이 아님)"


@dataclass(frozen=True)
class DisclosureRule:
    """What a disclosure must be true of. The sentence itself is written per
    campaign from the proposal; only the rule lives here."""

    #: ``(reason, pattern)`` — every pattern must appear in the disclosure.
    require: Tuple[Tuple[str, str], ...]
    #: Phrasings a gifted campaign must not use. A sentence that attributes the
    #: wording to the platform's own setting is exempt (see ``check_disclosure``).
    forbid_when_gifted: Tuple[str, ...]
    #: Told to the model before it writes the disclosure.
    guidance: str


BASE_DISCLOSURE = DisclosureRule(
    # Not `\b`: "#ad를" ends the tag for a Korean reader, and Python and
    # JavaScript disagree about whether that is a word boundary.
    require=(("disclosure_missing_ad", r"#ad(?![A-Za-z0-9_])"),),
    forbid_when_gifted=(
        r"paid\s+partnership",
        r"paid\s+collab\w*",
        r"paid\s+sponsorship",
        r"유료\s*협업",
        r"유료\s*광고",
        r"유료\s*파트너십",
    ),
    guidance=(
        "Write the disclosure yourself from the proposal, in the language the "
        "creators post in. It has to carry #ad, tell the creator to keep it in "
        "the visible part of the caption rather than behind 'more', and tell "
        "them to switch on the platform's branded-content setting. When the "
        "campaign is gifted (product, no money) never call it a paid "
        "partnership, a paid collaboration or 유료 협업 — say the creator "
        "receives free product and no payment. You may still explain that "
        "TikTok's own setting is labelled 'Paid partnership', as long as that "
        "sentence names the platform or the setting it belongs to."
    ),
)

_HANGUL = re.compile(r"[\uac00-\ud7a3]")
_SENTENCE = re.compile(r"(?<=[.!?。])\s+|[\n·]+")
#: A platform surface the wording can be attributed to.
_PLATFORM = re.compile(
    r"tiktok|instagram|youtube|branded[\s-]*content|브랜디드|플랫폼|platform|toggle|setting|앱",
    re.IGNORECASE,
)
#: "TikTok *calls* it ...", as opposed to the brief calling it that itself.
_ATTRIBUTION = re.compile(
    r"\b(?:label|labels|labeled|labelled|call|calls|called|name|names|named|says|say|wording)\b"
    r"|라고|표시됩|부릅|부른",
    re.IGNORECASE,
)
_MONEY = re.compile(
    r"(?:\$|US\$|USD|KRW|₩)|\d\s*(?:원|달러|dollars?)|commission|커미션|bonus|보너스"
    r"|usage fee|사용료",
    re.IGNORECASE,
)
_NO_PRODUCT = frozenset({"no", "none", "false", "n/a", "없음", "아니오", "안 함", "안함", "미발송"})
_PRODUCT = re.compile(r"제품|증정|샘플|gift|sample|seeding|기프팅|product", re.IGNORECASE)

#: Where a parcel can go. Closed, because the last step is mechanical: the
#: signup form rejects an address by comparing its country to this set, and a
#: region nobody can check is a promise to a creator whose form then refuses
#: them. ``packages/shared/src/outreach/shipping.ts`` holds the same codes and
#: generates the sentence creators read from them; its test asserts the two
#: lists match, so neither side can grow a region alone.
SHIPPABLE_REGIONS: Dict[str, str] = {
    "US": "the United States",
    "CA": "Canada",
    "GB": "the United Kingdom",
    "KR": "South Korea",
    "JP": "Japan",
    "AU": "Australia",
    "SG": "Singapore",
}

#: What the model or a person writes for each. Korean included: the brief is
#: filled from a Korean conversation.
_REGION_ALIASES: Dict[str, str] = {
    "us": "US", "usa": "US", "u.s.": "US", "u.s.a.": "US", "america": "US",
    "united states": "US", "united states of america": "US", "미국": "US",
    "ca": "CA", "can": "CA", "canada": "CA", "캐나다": "CA",
    "gb": "GB", "uk": "GB", "u.k.": "GB", "britain": "GB", "great britain": "GB",
    "england": "GB", "united kingdom": "GB", "영국": "GB",
    "kr": "KR", "kor": "KR", "korea": "KR", "south korea": "KR",
    "republic of korea": "KR", "한국": "KR", "대한민국": "KR",
    "jp": "JP", "jpn": "JP", "japan": "JP", "일본": "JP",
    "au": "AU", "aus": "AU", "australia": "AU", "호주": "AU",
    "sg": "SG", "sgp": "SG", "singapore": "SG", "싱가포르": "SG",
}

_REGION_SPLIT = re.compile(r"[,/·]|\bor\b", re.IGNORECASE)


def normalize_regions(raw: object) -> Tuple[Tuple[str, ...], Tuple[str, ...]]:
    """``(codes, unreadable)`` for a written ``shipping_regions`` value.

    Unreadable tokens are returned rather than dropped. Keeping the part we
    understood and discarding the rest is how a brief ends up saying it ships
    somewhere the form will refuse, which is the whole failure this field
    exists to stop — ``brief.py`` refuses the value instead.
    """
    parts: Iterable[object]
    if isinstance(raw, (list, tuple)):
        parts = raw
    else:
        parts = _REGION_SPLIT.split(str(raw or ""))
    codes: List[str] = []
    unreadable: List[str] = []
    for part in parts:
        text = str(part).strip().rstrip(".")
        if not text:
            continue
        code = _REGION_ALIASES.get(text.lower())
        if code is None:
            unreadable.append(text)
        elif code not in codes:
            codes.append(code)
    return tuple(codes), tuple(unreadable)


@dataclass(frozen=True)
class Play:
    id: str
    label: str
    #: ``campaigns.playbook`` value. Not chosen separately from the type.
    playbook: str
    #: Blank fields filled at create (and when the type changes).
    defaults: Mapping[str, str]
    #: Must be non-blank after defaults. Create refuses these.
    required: Tuple[str, ...]
    #: Cleared. Never required. Not part of this play — a value here is
    #: refused on the way in, so the field never reaches the form or a reply.
    n_a: Tuple[str, ...]
    #: When to propose this play. Guidance for the skill, not a validator.
    when: str
    #: What the written disclosure must satisfy. Checked on create and update.
    disclosure: DisclosureRule = BASE_DISCLOSURE


def _base(**over: str) -> Dict[str, str]:
    fields = {
        "content_due": "14",
    }
    fields.update(over)
    return fields


PLAYS: Dict[str, Play] = {
    "seeding": Play(
        id="seeding",
        label="시딩",
        playbook="product_seeding",
        defaults=_base(
            compensation="제품 증정",
            posting_mode="own_account_or_website",
            usage_rights="creator_posting",
            product_shipping="yes",
            shipping_regions="US",
        ),
        required=("compensation", "posting_mode"),
        n_a=(
            "commission_rate",
            "asset_count",
            "spark_ads",
            "collab_boost",
            "revision_rounds",
            "approval_required",
        ),
        when=(
            "Social presence is thin. The job is to fill the brand's own "
            "accounts and site. Propose creators under 10k followers, and "
            "prefer under 1k. Gifted product only — no cash, no commission, "
            "and so no revisions and no approval before posting."
        ),
    ),
    "organic_ugc": Play(
        id="organic_ugc",
        label="오가닉 UGC",
        playbook="product_seeding",
        defaults=_base(
            compensation="제품 증정",
            posting_mode="own_account",
            usage_rights="creator_posting, brand_organic",
            product_shipping="yes",
            shipping_regions="US",
        ),
        required=("compensation", "posting_mode"),
        n_a=("commission_rate", "revision_rounds", "approval_required"),
        when=(
            "Nano creators under 10k followers post on their own accounts. "
            "Under 3k followers the offer is gifted product only. At 3k and "
            "above a small cash fee may be added. Brand repost is included; "
            "paid ad usage is a separate right and is not implied. No "
            "revisions and no approval before posting."
        ),
    ),
    "ad_creative": Play(
        id="ad_creative",
        label="광고 소재",
        playbook="paid_collab_call",
        defaults=_base(
            posting_mode="files_to_brand",
            revision_rounds="2",
            approval_required="yes",
            usage_rights="paid_usage:12",
        ),
        required=(
            "compensation",
            "asset_count",
            "content_formats",
            "revision_rounds",
            "usage_rights",
            "approval_required",
        ),
        n_a=("commission_rate",),
        when=(
            "The message is known enough to cut ads. Creators deliver files. "
            "Rate per asset and asset count are required. Usage for paid ads "
            "defaults to 12 months. Spark Ads and collab boosting are optional "
            "and never implied by the creator posting."
        ),
    ),
    "affiliate": Play(
        id="affiliate",
        label="어필리에이트",
        playbook="affiliate",
        defaults=_base(
            compensation="커미션",
            commission_rate=COMMISSION_HYPOTHESIS,
            posting_mode="own_account",
            revision_rounds="0",
            approval_required="no",
            usage_rights="creator_posting",
        ),
        required=("compensation", "commission_rate"),
        n_a=("asset_count", "spark_ads", "collab_boost"),
        when=(
            "Useful after some social proof exists. Commission is required. "
            "15% is only a hypothesis to start from, not an industry rate — "
            "any other rate the brand names replaces it. A sample may ship; "
            "whether a parcel goes out follows the product component, not this id."
        ),
    ),
    "influencer_partnership": Play(
        id="influencer_partnership",
        label="인플루언서 파트너십",
        playbook="paid_collab_call",
        defaults=_base(
            posting_mode="own_account",
            revision_rounds="2",
            approval_required="yes",
            usage_rights="negotiated",
            product_shipping="yes",
            shipping_regions="US",
        ),
        required=("compensation", "usage_rights", "approval_required"),
        n_a=("commission_rate", "asset_count"),
        when=(
            "A creator with real reach and a clear fit — typically 10k "
            "followers and up. Cash plus product. Usage is negotiated, "
            "approval is on, exclusivity is optional. The follower number is "
            "a reason to propose this play, not a reason to reject a brief."
        ),
    ),
}

PLAY_IDS: Tuple[str, ...] = tuple(PLAYS)

#: Free-text aliases the model already writes. Unknown text is not mapped.
_ALIASES: Dict[str, str] = {
    "seeding": "seeding",
    "product_seeding": "seeding",
    "gifted": "seeding",
    "gifting": "seeding",
    "시딩": "seeding",
    "기프팅": "seeding",
    "organic_ugc": "organic_ugc",
    "organic": "organic_ugc",
    "ugc": "organic_ugc",
    "오가닉": "organic_ugc",
    "오가닉ugc": "organic_ugc",
    "ad_creative": "ad_creative",
    "ads": "ad_creative",
    "ad": "ad_creative",
    "paid_ads": "ad_creative",
    "광고": "ad_creative",
    "광고소재": "ad_creative",
    "affiliate": "affiliate",
    "commission": "affiliate",
    "어필리에이트": "affiliate",
    "커미션": "affiliate",
    "influencer_partnership": "influencer_partnership",
    "partnership": "influencer_partnership",
    "influencer": "influencer_partnership",
    "paid": "influencer_partnership",
    "sponsorship": "influencer_partnership",
    "파트너십": "influencer_partnership",
}


def _canon(raw: object) -> str:
    text = str(raw or "").strip().lower().replace("-", "_").replace(" ", "_")
    return text.replace("·", "").replace(".", "")


def resolve_play(raw: object) -> Tuple[Optional[Play], str]:
    """``(play, status)`` where status is ``none``, ``ok``, or ``unknown``.

    Blank is ``none`` (no play yet). A known id or alias is ``ok``. Anything
    else is ``unknown`` — the brief must not store it as if it were a type.
    """
    if raw is None:
        return None, "none"
    text = _canon(raw)
    if not text:
        return None, "none"
    play_id = _ALIASES.get(text)
    if play_id is None and text in PLAYS:
        play_id = text
    if play_id is None:
        return None, "unknown"
    return PLAYS[play_id], "ok"


def playbook_for(campaign_type: object) -> Optional[str]:
    play, status = resolve_play(campaign_type)
    if status != "ok" or play is None:
        return None
    return play.playbook


# ---------------------------------------------------------------------------
# Offers the intake chips show. Gifted is alone. Paid and affiliate combine.
# Ad creative is its own chip: always paid, and the creator hands over files
# instead of posting. It is not stacked with the posting offers.
# ``campaign_type`` and the outreach playbook are derived here.
# ---------------------------------------------------------------------------

OFFER_IDS: Tuple[str, ...] = ("gifted", "paid", "affiliate", "ad_creative")

#: Chip order is also the token order (``offers:paid+affiliate``).
OFFER_CHOICES: Tuple[Tuple[str, str], ...] = (
    ("gifted", "Gifted seeding"),
    ("paid", "Paid"),
    ("affiliate", "Affiliate"),
    ("ad_creative", "Ad creative"),
)

#: One tap, not part of the combine row. Always paid; the creator delivers files.
FILE_OFFER_IDS: Tuple[str, ...] = ("ad_creative",)

_OFFER_TOKEN = re.compile(r"(?:^|\s)offers:([a-z0-9_+]+)\b", re.IGNORECASE)
#: Longest phrases first so "paid partnership" is not also just "paid", and
#: "ad creative" is not split.
_OFFER_PHRASES: Tuple[Tuple[str, str], ...] = (
    ("gifted seeding", "gifted"),
    ("paid partnership", "paid"),
    ("ad creative", "ad_creative"),
    ("ad_creative", "ad_creative"),
    ("광고 소재", "ad_creative"),
    ("광고소재", "ad_creative"),
    ("gifted", "gifted"),
    ("gifting", "gifted"),
    ("기프팅", "gifted"),
    ("시딩", "gifted"),
    ("affiliate", "affiliate"),
    ("어필리에이트", "affiliate"),
    ("제휴", "affiliate"),
    ("commission", "affiliate"),
    ("커미션", "affiliate"),
    ("paid", "paid"),
    ("유료", "paid"),
    ("ads", "ad_creative"),
)


@dataclass(frozen=True)
class ResolvedOffers:
    """One creator's offer, already checked for the gifted exclusion."""

    offers: Tuple[str, ...]
    play: Play
    #: ``seed`` divides the budget by product+shipping (or $30). ``fee`` divides
    #: by cash and must not fall back to $30. ``sample`` is affiliate-only with
    #: a parcel. ``named`` is affiliate-only with nothing to mail — the budget
    #: does not produce a headcount.
    cost_basis: str
    #: ``nano`` under 10k, ``paid`` at 10k and up, ``open`` when reach is not
    #: what the offer is buying.
    tier_hint: str
    posts: bool
    files: bool
    call: bool


def _offer_parts(raw: object) -> List[str]:
    if raw is None:
        return []
    if isinstance(raw, (list, tuple, set)):
        parts: List[str] = []
        for item in raw:
            parts.extend(_offer_parts(item))
        return parts
    text = str(raw).strip()
    if not text:
        return []
    if text.lower().startswith("offers:"):
        text = text.split(":", 1)[1]
    return [part.strip() for part in re.split(r"[+,/]|\s+and\s+|\s*&\s*", text) if part.strip()]


def _offer_id(token: str) -> Optional[str]:
    key = token.strip().lower().replace("-", "_").replace(" ", "_")
    aliases = {
        "gifted": "gifted",
        "gifted_seeding": "gifted",
        "gifting": "gifted",
        "seeding": "gifted",
        "시딩": "gifted",
        "기프팅": "gifted",
        "paid": "paid",
        "paid_partnership": "paid",
        "partnership": "paid",
        "influencer_partnership": "paid",
        "sponsorship": "paid",
        "유료": "paid",
        "affiliate": "affiliate",
        "commission": "affiliate",
        "어필리에이트": "affiliate",
        "제휴": "affiliate",
        "커미션": "affiliate",
        "ad": "ad_creative",
        "ads": "ad_creative",
        "ad_creative": "ad_creative",
        "adcreative": "ad_creative",
        "광고": "ad_creative",
        "광고소재": "ad_creative",
        "광고_소재": "ad_creative",
    }
    found = aliases.get(key)
    if found:
        return found
    if key in OFFER_IDS:
        return key
    return None


def parse_offers(raw: object) -> Tuple[Tuple[str, ...], Tuple[str, ...]]:
    """``(known ids in chip order, unknown tokens)``.

    Blank input is ``((), ())``. Callers treat unknown tokens as a refusal
    rather than dropping them and keeping the rest.
    """
    known: List[str] = []
    unknown: List[str] = []
    for part in _offer_parts(raw):
        offer_id = _offer_id(part)
        if offer_id is None:
            unknown.append(part)
        elif offer_id not in known:
            known.append(offer_id)
    ordered = tuple(offer_id for offer_id in OFFER_IDS if offer_id in known)
    return ordered, tuple(unknown)


def resolve_offers(raw: object) -> Tuple[Optional[ResolvedOffers], str]:
    """``(resolved, status)`` where status is ``empty``, ``ok``, ``unknown``,
    or ``exclusive``.

    Gifted with any other offer is ``exclusive`` — the set is not stored.
    """
    ids, unknown = parse_offers(raw)
    if unknown:
        return None, "unknown"
    if not ids:
        return None, "empty"
    if "gifted" in ids and ids != ("gifted",):
        return None, "exclusive"
    return _resolve_known(ids), "ok"


def _resolve_known(ids: Tuple[str, ...]) -> ResolvedOffers:
    chosen = set(ids)
    gifted = chosen == {"gifted"}
    paid = "paid" in chosen
    affiliate = "affiliate" in chosen
    ad = "ad_creative" in chosen
    posts = gifted or paid or affiliate
    files = ad
    call = paid
    if gifted:
        playbook = "product_seeding"
        campaign_type = "seeding"
        cost_basis = "seed"
        tier_hint = "nano"
    elif paid:
        playbook = "paid_collab_call"
        campaign_type = "influencer_partnership"
        cost_basis = "fee"
        tier_hint = "paid"
    elif ad:
        playbook = "paid_direct"
        campaign_type = "ad_creative"
        cost_basis = "fee"
        tier_hint = "open"
    else:
        playbook = "affiliate"
        campaign_type = "affiliate"
        cost_basis = "sample"
        tier_hint = "open"

    cash = paid or ad
    defaults: Dict[str, str] = {"content_due": "14"}
    required: List[str] = ["compensation", "posting_mode"]
    n_a: List[str] = []

    if posts and files:
        defaults["posting_mode"] = "own_account_and_files"
    elif files:
        defaults["posting_mode"] = "files_to_brand"
    elif gifted:
        defaults["posting_mode"] = "own_account_or_website"
    else:
        defaults["posting_mode"] = "own_account"

    if files:
        defaults["usage_rights"] = (
            "creator_posting, paid_usage:12" if posts else "paid_usage:12"
        )
    elif paid:
        defaults["usage_rights"] = "negotiated"
    else:
        defaults["usage_rights"] = "creator_posting"

    if cash:
        defaults["revision_rounds"] = "2"
        defaults["approval_required"] = "yes"
        required.extend(["revision_rounds", "usage_rights", "approval_required"])
    else:
        n_a.extend(["revision_rounds", "approval_required"])

    if files:
        required.extend(["asset_count", "content_formats"])
    else:
        n_a.extend(["asset_count", "content_formats", "spark_ads", "collab_boost"])

    if affiliate:
        defaults["commission_rate"] = COMMISSION_HYPOTHESIS
        required.append("commission_rate")
    else:
        n_a.append("commission_rate")

    if gifted:
        defaults["compensation"] = "제품 증정"
    elif affiliate and not cash:
        defaults["compensation"] = "샘플 + 커미션"

    # A parcel is the default. Affiliate-only can turn the sample off later;
    # until the brief says no, the plan prices one.
    defaults["product_shipping"] = "yes"
    defaults["shipping_regions"] = "US"

    play = Play(
        id=campaign_type,
        label=" · ".join(label for offer_id, label in OFFER_CHOICES if offer_id in chosen),
        playbook=playbook,
        defaults=defaults,
        required=tuple(dict.fromkeys(required)),
        n_a=tuple(dict.fromkeys(n_a)),
        when=(
            "Chosen by the offer chips. Gifted is alone. Paid, affiliate and "
            "ad creative stack. The playbook, the post, the files and the "
            "call follow that set."
        ),
    )
    return ResolvedOffers(
        offers=ids,
        play=play,
        cost_basis=cost_basis,
        tier_hint=tier_hint,
        posts=posts,
        files=files,
        call=call,
    )


def offer_token(ids: Sequence[str]) -> str:
    """``offers:paid+affiliate`` in chip order."""
    ordered = [offer_id for offer_id in OFFER_IDS if offer_id in set(ids)]
    return "offers:" + "+".join(ordered)


def selection_from_message(text: object) -> Optional[Tuple[str, Tuple[str, ...]]]:
    """``None`` when the message names no offer.

    Otherwise ``(status, ids)`` with status ``ok``, ``exclusive``, or
    ``unknown``. A leading ``offers:`` token wins over loose words.
    """
    body = str(text or "")
    token = _OFFER_TOKEN.search(body)
    if token:
        resolved, status = resolve_offers(token.group(1))
        if status == "empty":
            return "unknown", ()
        if resolved is None:
            return status, ()
        return "ok", resolved.offers

    found: List[str] = []
    remaining = body
    for phrase, offer_id in _OFFER_PHRASES:
        if re.search(r"[A-Za-z]", phrase):
            pattern = re.compile(
                rf"(?<![A-Za-z0-9_]){re.escape(phrase)}(?![A-Za-z0-9_])",
                re.IGNORECASE,
            )
            if pattern.search(remaining) is None:
                continue
            remaining = pattern.sub(" ", remaining)
        elif phrase not in remaining:
            continue
        else:
            remaining = remaining.replace(phrase, " ")
        if offer_id not in found:
            found.append(offer_id)
    if not found:
        return None
    resolved, status = resolve_offers(found)
    if resolved is None:
        return status, tuple(offer_id for offer_id in OFFER_IDS if offer_id in found)
    return "ok", resolved.offers


def playbook_from_offers(raw: object) -> Optional[str]:
    """Playbook for a stored ``offers`` value, or None when it does not resolve."""
    resolved, status = resolve_offers(raw)
    if status != "ok" or resolved is None:
        return None
    return resolved.play.playbook


def active_play(fields: Mapping[str, object]) -> Tuple[Optional[Play], str]:
    """The play this brief is held to.

    ``offers`` wins over ``campaign_type``. Status is ``ok``, ``none``,
    ``unknown``, or ``exclusive``.
    """
    raw = fields.get("offers")
    if raw not in (None, "", [], ()):
        resolved, status = resolve_offers(raw)
        if status != "ok" or resolved is None:
            return None, status
        return resolved.play, "ok"
    return resolve_play(fields.get("campaign_type"))


def offers_blank(raw: object) -> bool:
    return raw in (None, "", [], ())


def disclosure_rule_for(fields: Mapping[str, object]) -> DisclosureRule:
    play, status = resolve_play(fields.get("campaign_type"))
    if status != "ok" or play is None:
        return BASE_DISCLOSURE
    return play.disclosure


def pays(fields: Mapping[str, object]) -> bool:
    """Whether money changes hands. Product alone does not count."""
    text = " ".join(str(fields.get(name) or "") for name in ("compensation", "commission_rate"))
    return bool(_MONEY.search(text))


def ships_product(fields: Mapping[str, object]) -> bool:
    shipping = str(fields.get("product_shipping") or "").strip().lower()
    if shipping:
        return shipping not in _NO_PRODUCT
    return bool(_PRODUCT.search(str(fields.get("compensation") or "")))


def conditional_required(fields: Mapping[str, object]) -> Tuple[str, ...]:
    """Fields this brief needs because of what it says, not because of its play.

    ``Play.required`` is static, and shipping is not: whether a parcel goes out
    follows ``product_shipping`` and the compensation text, both per-brief. An
    ad-creative campaign where creators hand over files has nothing to mail, and
    asking it where it ships would be a question with no answer. An affiliate
    campaign that adds a sample has to answer it, under the same play that
    would not have had to without the sample.
    """
    return ("shipping_regions",) if ships_product(fields) else ()


def is_gifted(fields: Mapping[str, object]) -> bool:
    """Free product and nothing else. This is the case the disclosure must not
    describe as a paid partnership."""
    return ships_product(fields) and not pays(fields)


def paid_wording_on_gifted(
    text: object,
    patterns: Sequence[str] = BASE_DISCLOSURE.forbid_when_gifted,
) -> bool:
    """Whether this text tells a gifted creator they are in a paid deal.

    Shared by the brief's disclosure check and the signup-copy check, so the
    agreement and the words around it cannot disagree. A sentence that
    attributes the wording to the platform — "TikTok labels that setting
    'Paid partnership'" — explains the app instead of claiming the deal is
    paid, and is left alone.
    """
    body = str(text or "")
    if not body.strip():
        return False
    for sentence in _SENTENCE.split(body):
        if _PLATFORM.search(sentence) and _ATTRIBUTION.search(sentence):
            continue
        for pattern in patterns:
            if re.search(pattern, sentence, re.IGNORECASE):
                return True
    return False


def check_disclosure(
    text: object,
    fields: Mapping[str, object],
    languages: Sequence[str] | Iterable[str] = (),
) -> Optional[str]:
    """``None`` when the written disclosure satisfies the play's rule,
    otherwise the reason it does not."""
    rule = disclosure_rule_for(fields)
    body = str(text or "").strip()
    if not body:
        return "disclosure_missing"
    for reason, pattern in rule.require:
        if not re.search(pattern, body, re.IGNORECASE):
            return reason
    if is_gifted(fields) and paid_wording_on_gifted(body, rule.forbid_when_gifted):
        return "disclosure_paid_on_gifted"
    codes = {str(code).strip().lower() for code in languages if str(code).strip()}
    if codes and not codes & {"ko", "kor", "korean"} and _HANGUL.search(body):
        return "disclosure_language"
    return None


def catalog_for_llm() -> list:
    """Compact play list for ``campaign_brief_get``. Field rules stay in code.

    ``shipping_regions`` is not in any play's ``required``: it is required when
    the brief ships, so it is reported by ``conditional_required`` instead and
    the model is told the vocabulary through the field's own description.
    """
    return [
        {
            "id": play.id,
            "label": play.label,
            "playbook": play.playbook,
            "when": play.when,
            "required": list(play.required),
            "defaults": dict(play.defaults),
            "n_a": list(play.n_a),
            "disclosure_rule": play.disclosure.guidance,
        }
        for play in PLAYS.values()
    ]
