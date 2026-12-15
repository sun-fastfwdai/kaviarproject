"""IC discovery filter catalog + the user-language *criteria* schema on top of it.

Two layers, both pure data / pure functions:

- :data:`FILTER_CATALOG` — every influencers.club discovery filter (Instagram
  40 / TikTok 38, per ``docs.influencers.club/_spec/openapi.json``) with its
  platforms, value kind and a one-line description. The four list-management
  keys in :data:`INTERNAL_KEYS` are set by code, never proposed.
- :data:`CRITERIA_SPEC` — the criteria the Campaign Manager talks about with
  the user (시장·언어·규모·주제 …). Each carries a typed ``params`` schema, a
  Korean renderer (so the brief card and the chat say the same thing) and
  ``to_filters`` that turns params into IC filters for a platform. Engagement
  rate (≥1%) and Instagram audience credibility are locked floors set by code
  — not criteria. Every catalog key is reachable from some criterion, internal,
  or locked — :func:`uncovered_keys` is asserted empty in tests.

The user never sees IC key names: the CM proposes criteria params, code
renders ``display`` text and, after the brief is finalized, maps them.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, FrozenSet, List, Mapping, Optional, Tuple

# Hangul (jamo + syllables), kana and CJK ideographs — the ai_search engine only
# matches reliably in English, so a creator_profile containing these is invalid.
_NON_LATIN = re.compile(r"[\u1100-\u11ff\u3040-\u30ff\u3130-\u318f\u4e00-\u9fff\uac00-\ud7a3]")
# Real values only — these reject CM placeholders like '브랜드의 공식 계정' or '경쟁사'.
_HANDLE_RE = re.compile(r"^[A-Za-z0-9._-]{2,60}$")
_DOMAIN_RE = re.compile(r"^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$")

PLATFORMS: Tuple[str, ...] = ("instagram", "tiktok")
_BOTH = frozenset(PLATFORMS)
_IG = frozenset({"instagram"})
_TT = frozenset({"tiktok"})


# ---------------------------------------------------------------------------
# Layer 1 — IC filter catalog


@dataclass(frozen=True)
class FilterSpec:
    key: str
    platforms: FrozenSet[str]
    kind: str  # str | list | bool | range | number | enum | object
    desc: str
    allowed: Tuple[str, ...] = ()


def _f(key: str, platforms: FrozenSet[str], kind: str, desc: str, allowed: Tuple[str, ...] = ()) -> FilterSpec:
    return FilterSpec(key, platforms, kind, desc, allowed)


FILTER_CATALOG: Dict[str, FilterSpec] = {
    s.key: s
    for s in (
        _f("location", _BOTH, "list", "Creator is based in any one of these countries/states/cities (OR)."),
        _f("type", _BOTH, "enum", "Account type.", ("creator", "business")),
        _f("gender", _BOTH, "enum", "Creator gender.", ("male", "female")),
        _f("profile_language", _BOTH, "list", "Language(s) the profile posts in (ISO codes)."),
        _f("ai_search", _BOTH, "str", "Free-text niche description, 3–150 chars, one niche."),
        _f("keywords_in_bio", _BOTH, "list", "Bio must contain one of these words."),
        _f("exclude_keywords_in_bio", _BOTH, "list", "Bio must not contain these words."),
        _f("hashtags", _BOTH, "list", "Recently used these hashtags."),
        _f("not_hashtags", _BOTH, "list", "Has not used these hashtags."),
        _f("keywords_in_captions", _IG, "list", "Captions contain these words."),
        _f("keywords_not_in_captions", _IG, "list", "Captions do not contain these words."),
        _f("video_description", _TT, "list", "Video descriptions contain these words."),
        _f("not_video_description", _TT, "list", "Video descriptions do not contain these words."),
        _f("link_in_bio", _BOTH, "list", "Bio link points to one of these domains."),
        _f("not_link_in_bio", _BOTH, "list", "Bio link does not point to these domains."),
        _f("number_of_followers", _BOTH, "range", "Follower count {min,max}."),
        _f("engagement_percent", _BOTH, "range", "Engagement rate in percent {min,max}."),
        _f("average_likes", _BOTH, "range", "Average likes per post {min,max}."),
        _f("average_comments", _BOTH, "range", "Average comments per post {min,max}."),
        _f("number_of_posts", _IG, "range", "Total posts {min,max}."),
        _f("video_count", _TT, "range", "Total videos {min,max}."),
        _f("reels_percent", _IG, "range", "Share of posts that are reels {min,max}."),
        _f("average_views_for_reels", _IG, "range", "Average reel views {min,max}."),
        _f("average_views", _TT, "range", "Average video views {min,max}."),
        _f("average_video_downloads", _TT, "range", "Average video downloads {min,max}."),
        _f("posting_frequency", _BOTH, "number", "Minimum posts per week."),
        _f("follower_growth", _BOTH, "object", "{growth_percentage, time_range_months}."),
        _f("income", _IG, "range", "Estimated monthly income USD {min,max}."),
        _f("last_post", _BOTH, "enum", "Posted within N days.", ("any", "90", "365")),
        _f("has_videos", _IG, "bool", "Has video posts (true only)."),
        _f("exclude_private_profile", _BOTH, "bool", "Drop private accounts."),
        _f("is_verified", _BOTH, "bool", "Verified accounts only."),
        _f("brands", _BOTH, "list", "Has mentioned / worked with these brands."),
        _f("audience", _IG, "object", "Audience composition + credibility (location/gender/age/language/interests/credibility)."),
        _f("creator_has", _BOTH, "object", "Other channels/links the creator has (has_youtube, has_phone, ...)."),
        _f("promotes_affiliate_links", _BOTH, "bool", "Uses affiliate links."),
        _f("has_done_brand_deals", _BOTH, "bool", "Has done sponsored posts (true only)."),
        _f("has_link_in_bio", _BOTH, "bool", "Has any link in bio (true only)."),
        _f("does_live_streaming", _BOTH, "bool", "Live-streams."),
        _f("has_merch", _BOTH, "bool", "Sells merchandise (true only)."),
        _f("has_tik_tok_shop", _TT, "bool", "Runs a TikTok Shop (true only)."),
        _f("exclude_role_based_emails", _BOTH, "bool", "Drop info@/contact@ style emails."),
        _f("exclude_handles", _BOTH, "list", "Never return these handles."),
        _f("exclude_list", _BOTH, "list", "Exclusion list ids to apply."),
        _f("exclude_default_list", _BOTH, "bool", "Apply the team's default exclusion list."),
        _f("exclude_all_lists", _BOTH, "bool", "Apply every exclusion list."),
    )
}

#: Set by code on every request; never part of a proposal.
INTERNAL_KEYS: FrozenSet[str] = frozenset(
    {"exclude_all_lists", "exclude_default_list", "exclude_list", "exclude_role_based_emails"}
)

#: Always applied by :func:`apply_locked_floors`; not user-editable criteria.
LOCKED_ENGAGEMENT_MIN = 1.0
#: IC audience.credibility enum floor (bad < low < normal < good < high < best).
LOCKED_AUDIENCE_CREDIBILITY = "normal"
#: Creators must have posted recently — 90 days, whatever the brief's `activity` says.
LOCKED_LAST_POST = "90"
#: Non-shrinking audience over the last quarter (0% is "not declining").
LOCKED_GROWTH: Dict[str, Any] = {"growth_percentage": 0, "time_range_months": 3}
LOCKED_KEYS: FrozenSet[str] = frozenset({"engagement_percent", "last_post", "follower_growth"})

#: Views floor injected when the brief leaves `reach` open, keyed by creator tier.
#: Relaxable (unlike ER / recency / growth) so a tiny pool can still drop it.
REACH_VIEWS_BY_TIER: Dict[str, int] = {
    "nano": 200,
    "micro": 1_000,
    "mid": 5_000,
    "macro": 20_000,
    "mega": 50_000,
}
LOCKED_ACTIVITY_DISPLAY = f"최근 {LOCKED_LAST_POST}일 내 게시"
LOCKED_ENGAGEMENT_DISPLAY = f"{LOCKED_ENGAGEMENT_MIN:g}% 이상"
LOCKED_GROWTH_DISPLAY = "최근 3개월 감소하지 않음"


def catalog_keys(platform: str) -> FrozenSet[str]:
    return frozenset(k for k, s in FILTER_CATALOG.items() if platform in s.platforms)


def keys_of_kind(kind: str) -> FrozenSet[str]:
    return frozenset(k for k, s in FILTER_CATALOG.items() if s.kind == kind)


# ---------------------------------------------------------------------------
# Layer 2 — criteria (user language)

GROUPS: Tuple[Tuple[str, str], ...] = (
    ("creator", "크리에이터"),
    ("content", "콘텐츠"),
    ("performance", "성과"),
    ("commerce", "상업 활동"),
    ("exclusion", "제외"),
)
GROUP_LABELS: Dict[str, str] = dict(GROUPS)

TIER_BANDS: Dict[str, Tuple[int, int]] = {
    "nano": (1_000, 10_000),
    "micro": (10_000, 100_000),
    "mid": (100_000, 500_000),
    "macro": (500_000, 1_000_000),
    "mega": (1_000_000, 50_000_000),
}
TIER_LABELS: Dict[str, str] = {
    "nano": "나노",
    "micro": "마이크로",
    "mid": "미드",
    "macro": "매크로",
    "mega": "메가",
}

NONE_DISPLAY = "제한 없음"


class CriteriaInvalid(ValueError):
    """``params`` do not match the criterion's schema."""


def is_none(params: Mapping[str, Any]) -> bool:
    return bool(params.get("none"))


def _fmt_count(n: float) -> str:
    n = float(n)
    if n >= 10_000:
        v = n / 10_000
        return f"{v:g}만"
    if n >= 1_000:
        return f"{n / 1_000:g}천"
    return f"{int(n)}"


def _join(items: List[str]) -> str:
    return " · ".join(items)


# ---- params schema ----------------------------------------------------------
# A tiny JSON-schema subset, enough to describe the params to the CM and to
# validate/normalize what it sends back. ``{"none": true}`` is always allowed.

#: Words the CM reaches for when it means "no constraint" but is filling a
#: string slot anyway. They would otherwise become real search terms: a brief
#: with hashtags ``["none"]`` searches for creators posting #none and finds
#: nobody. The sanctioned way to say this is ``{"none": true}``.
_PLACEHOLDER_WORDS = frozenset(
    {
        "none", "n/a", "na", "null", "nil", "nothing", "no", "any", "unknown",
        "tbd", "todo", "-", "--", "없음", "없다", "해당 없음", "해당없음",
        "미정", "제한 없음", "제한없음", "무제한", "상관없음", "상관 없음",
        "no limit", "nolimit", "unlimited",
    }
)


def _check(schema: Dict[str, Any], value: Any, path: str) -> Any:
    kind = schema.get("type")
    if kind == "string":
        if not isinstance(value, str) or not value.strip():
            raise CriteriaInvalid(f"{path} must be a non-empty string")
        value = value.strip()
        if "enum" in schema:
            if value not in schema["enum"]:
                raise CriteriaInvalid(f"{path} must be one of {list(schema['enum'])}")
            return value
        if value.lower().lstrip("#@") in _PLACEHOLDER_WORDS:
            raise CriteriaInvalid(
                f"{path}: '{value}' is a placeholder, not a value — it would be "
                "searched for literally (hashtags ['none'] looks for #none and "
                "finds nobody). Pass {'none': true} for the whole criterion when "
                "there is no constraint."
            )
        return value
    if kind == "boolean":
        if not isinstance(value, bool):
            raise CriteriaInvalid(f"{path} must be true or false")
        return value
    if kind in ("number", "integer"):
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise CriteriaInvalid(f"{path} must be a number")
        if "minimum" in schema and value < schema["minimum"]:
            raise CriteriaInvalid(f"{path} must be >= {schema['minimum']}")
        if "enum" in schema and value not in schema["enum"]:
            raise CriteriaInvalid(f"{path} must be one of {list(schema['enum'])}")
        return int(value) if kind == "integer" else value
    if kind == "array":
        if isinstance(value, str):
            value = [v.strip() for v in value.split(",") if v.strip()]
        if not isinstance(value, list):
            raise CriteriaInvalid(f"{path} must be an array")
        items = schema.get("items", {"type": "string"})
        out = [_check(items, v, f"{path}[{i}]") for i, v in enumerate(value)]
        if schema.get("minItems") and len(out) < schema["minItems"]:
            raise CriteriaInvalid(f"{path} needs at least {schema['minItems']} item(s)")
        return out
    if kind == "object":
        if not isinstance(value, dict):
            raise CriteriaInvalid(f"{path} must be an object")
        props = schema.get("properties", {})
        out: Dict[str, Any] = {}
        for k, v in value.items():
            if k not in props:
                raise CriteriaInvalid(f"{path}.{k} is not a known parameter (allowed: {sorted(props)})")
            if v is None:
                continue
            out[k] = _check(props[k], v, f"{path}.{k}")
        for req in schema.get("required", []):
            if req not in out:
                raise CriteriaInvalid(f"{path}.{req} is required")
        return out
    raise CriteriaInvalid(f"{path}: unsupported schema kind {kind!r}")


#: Params whose value is a *floor*: zero lets everybody through, so it is the
#: absence of a condition dressed up as one. Keeping it would put a dead key in
#: the IC filter and print "평균 조회 0+" on the brief card as if it meant
#: something.
_ZERO_IS_NOOP = frozenset(
    {
        "posts_per_week", "min_posts", "reels_min_percent", "min_percent",
        "views_min", "likes_min", "comments_min", "downloads_min",
    }
)

#: Enum values that spell out "no preference".
_ANY_IS_NOOP = {"gender": "any", "live_streaming": "any"}

#: On `audience` this is the share threshold for the other params, not a
#: condition of its own, so it cannot keep the criterion alive by itself.
_THRESHOLD_ONLY = {"audience": "min_percent"}


def _strip_noop(spec: "CriteriaSpec", out: Dict[str, Any]) -> Dict[str, Any]:
    """Drop params that impose nothing (zero floors, 'any' enums).

    Returns ``{}`` — meaning the caller turns the criterion into
    ``{"none": true}`` — when nothing that constrains anybody is left.
    """
    kept: Dict[str, Any] = {}
    for key, value in out.items():
        if key in _ZERO_IS_NOOP and isinstance(value, (int, float)) and value == 0:
            continue
        if _ANY_IS_NOOP.get(key) == value:
            continue
        if value == [] or value == {}:
            continue
        kept[key] = value
    if any(req not in kept for req in spec.params_schema.get("required", [])):
        return {}
    if set(kept) <= {_THRESHOLD_ONLY.get(spec.field)}:
        return {}
    return kept


def _range(min_key: str = "min", max_key: str = "max") -> Dict[str, Any]:
    return {
        "type": "object",
        "properties": {min_key: {"type": "number", "minimum": 0}, max_key: {"type": "number", "minimum": 0}},
    }


def _strings(min_items: int = 1) -> Dict[str, Any]:
    return {"type": "array", "items": {"type": "string"}, "minItems": min_items}


@dataclass(frozen=True)
class CriteriaSpec:
    field: str
    group: str
    label: str
    description: str
    params_schema: Dict[str, Any]
    maps_to: Tuple[str, ...]
    convention: str
    render: Callable[[Dict[str, Any]], str] = field(repr=False)
    to_filters: Callable[[Dict[str, Any], str], Dict[str, Any]] = field(repr=False)
    #: params that, when present, still count as "no constraint" for probing.
    relaxable: bool = True


# ---- renderers / mappers -----------------------------------------------------

# IC's `location` filter only understands English place names. The CM (and the
# card) speak Korean, so common names are translated at mapping time; the
# stored params and the rendered display keep whatever the user said.
_COUNTRY_EN = {
    "미국": "United States",
    "한국": "South Korea",
    "대한민국": "South Korea",
    "일본": "Japan",
    "중국": "China",
    "영국": "United Kingdom",
    "캐나다": "Canada",
    "호주": "Australia",
    "독일": "Germany",
    "프랑스": "France",
    "스페인": "Spain",
    "이탈리아": "Italy",
    "네덜란드": "Netherlands",
    "인도": "India",
    "인도네시아": "Indonesia",
    "베트남": "Vietnam",
    "태국": "Thailand",
    "싱가포르": "Singapore",
    "대만": "Taiwan",
    "홍콩": "Hong Kong",
    "필리핀": "Philippines",
    "말레이시아": "Malaysia",
    "멕시코": "Mexico",
    "브라질": "Brazil",
    "아랍에미리트": "United Arab Emirates",
    "usa": "United States",
    "us": "United States",
    "uk": "United Kingdom",
    "korea": "South Korea",
    "kr": "South Korea",
}


def country_en(name: Any) -> str:
    text = str(name).strip()
    return _COUNTRY_EN.get(text, _COUNTRY_EN.get(text.lower(), text))


def market_locations(p: Mapping[str, Any]) -> List[str]:
    """Where creators may be based. Briefs written before cities were allowed
    stored ``countries``; both read the same."""
    out: List[str] = []
    for raw in [*(p.get("locations") or []), *(p.get("countries") or [])]:
        text = str(raw).strip()
        if text and text not in out:
            out.append(text)
    return out


#: IC matches a creator based in ANY of the listed locations, so the card says
#: 또는 rather than the · every other list uses.
def _r_market(p: Dict[str, Any]) -> str:
    return " 또는 ".join(market_locations(p))


def _m_market(p: Dict[str, Any], platform: str) -> Dict[str, Any]:
    return {"location": list(dict.fromkeys(country_en(v) for v in market_locations(p)))}


def _r_language(p: Dict[str, Any]) -> str:
    return _join(p["languages"])


def _m_language(p: Dict[str, Any], platform: str) -> Dict[str, Any]:
    return {"profile_language": list(p["languages"])}


_GENDER_KO = {"female": "여성", "male": "남성", "any": NONE_DISPLAY}


def _r_gender(p: Dict[str, Any]) -> str:
    return _GENDER_KO[p["gender"]]


def _m_gender(p: Dict[str, Any], platform: str) -> Dict[str, Any]:
    return {} if p["gender"] == "any" else {"gender": p["gender"]}


def _r_tier(p: Dict[str, Any]) -> str:
    lo, hi = TIER_BANDS[p["tier"]]
    hi_txt = f"{_fmt_count(hi)}" if p["tier"] != "mega" else "∞"
    return f"{TIER_LABELS[p['tier']]} ({_fmt_count(lo)}~{hi_txt} 팔로워)"


def _m_tier(p: Dict[str, Any], platform: str) -> Dict[str, Any]:
    lo, hi = TIER_BANDS[p["tier"]]
    return {"number_of_followers": {"min": lo, "max": hi}}


_TYPE_KO = {"creator": "개인 크리에이터", "business": "비즈니스 계정", "any": "개인·비즈니스 모두"}


def _r_account(p: Dict[str, Any]) -> str:
    parts = [_TYPE_KO[p.get("type", "any")]]
    if p.get("exclude_private"):
        parts.append("비공개 제외")
    if p.get("verified_only"):
        parts.append("인증 계정만")
    return _join(parts)


def _m_account(p: Dict[str, Any], platform: str) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    if p.get("type") in ("creator", "business"):
        out["type"] = p["type"]
    if p.get("exclude_private"):
        out["exclude_private_profile"] = True
    if p.get("verified_only"):
        out["is_verified"] = True
    return out


def _r_profile(p: Dict[str, Any]) -> str:
    return p["text"]


def _m_profile(p: Dict[str, Any], platform: str) -> Dict[str, Any]:
    return {"ai_search": p["text"][:150]}


_AGE_RANGES = ("13-17", "18-24", "25-34", "35-44", "45-64", "65+")


def _r_audience(p: Dict[str, Any]) -> str:
    parts: List[str] = []
    if p.get("gender"):
        parts.append(f"{_GENDER_KO.get(p['gender'], p['gender'])} 위주")
    if p.get("age_ranges"):
        parts.append("연령 " + "/".join(p["age_ranges"]))
    if p.get("countries"):
        parts.append(_join(p["countries"]) + " 시청자")
    return _join(parts) or NONE_DISPLAY


def _m_audience(p: Dict[str, Any], platform: str) -> Dict[str, Any]:
    if platform != "instagram":
        return {}
    min_pct = float(p.get("min_percent", 30))
    aud: Dict[str, Any] = {}
    if p.get("gender") and p["gender"] != "any":
        aud["gender"] = {"type": p["gender"], "min_pct": min_pct}
    if p.get("age_ranges"):
        aud["age"] = [{"range": r, "min_pct": min_pct} for r in p["age_ranges"]]
    if p.get("countries"):
        aud["location"] = [
            {"name": country_en(c), "type": "country", "min_pct": min_pct} for c in p["countries"]
        ]
    return {"audience": aud} if aud else {}


def _r_topics(p: Dict[str, Any]) -> str:
    return " ".join(f"#{t.lstrip('#')}" for t in p["hashtags"])


def _m_topics(p: Dict[str, Any], platform: str) -> Dict[str, Any]:
    return {"hashtags": [t.lstrip("#") for t in p["hashtags"]]}


def _r_keywords(p: Dict[str, Any]) -> str:
    return _join(p["keywords"])


def _m_content_kw(p: Dict[str, Any], platform: str) -> Dict[str, Any]:
    key = "keywords_in_captions" if platform == "instagram" else "video_description"
    return {key: list(p["keywords"])}


def _m_bio_kw(p: Dict[str, Any], platform: str) -> Dict[str, Any]:
    return {"keywords_in_bio": list(p["keywords"])}


def _r_excluded_topics(p: Dict[str, Any]) -> str:
    parts: List[str] = []
    if p.get("hashtags"):
        parts.append(" ".join(f"#{t.lstrip('#')}" for t in p["hashtags"]))
    if p.get("keywords"):
        parts.append(_join(p["keywords"]))
    return "제외: " + _join(parts) if parts else NONE_DISPLAY


def _m_excluded_topics(p: Dict[str, Any], platform: str) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    if p.get("hashtags"):
        out["not_hashtags"] = [t.lstrip("#") for t in p["hashtags"]]
    if p.get("keywords"):
        out["exclude_keywords_in_bio"] = list(p["keywords"])
        out["keywords_not_in_captions" if platform == "instagram" else "not_video_description"] = list(p["keywords"])
    return out


_LIVE_KO = {"required": "라이브 방송 필수", "exclude": "라이브 방송 제외", "any": None}


def _r_format(p: Dict[str, Any]) -> str:
    parts: List[str] = []
    if p.get("reels_min_percent") is not None:
        parts.append(f"릴스 비중 {p['reels_min_percent']:g}% 이상")
    if p.get("video_required"):
        parts.append("영상 콘텐츠 필수")
    live = _LIVE_KO.get(p.get("live_streaming", "any"))
    if live:
        parts.append(live)
    return _join(parts) or NONE_DISPLAY


def _m_format(p: Dict[str, Any], platform: str) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    if platform == "instagram":
        if p.get("reels_min_percent") is not None:
            out["reels_percent"] = {"min": float(p["reels_min_percent"])}
        if p.get("video_required"):
            out["has_videos"] = True
    live = p.get("live_streaming", "any")
    if live == "required":
        out["does_live_streaming"] = True
    elif live == "exclude":
        out["does_live_streaming"] = False
    return out


def _activity_display(p: Mapping[str, Any]) -> str:
    """Recency is locked; cadence only appears when it actually constrains."""
    parts = [LOCKED_ACTIVITY_DISPLAY]
    if not is_none(p):
        ppw = p.get("posts_per_week")
        if ppw is not None and float(ppw) > 0:
            parts.append(f"주 {ppw:g}회 이상")
        posts = p.get("min_posts")
        if posts is not None and int(posts) > 0:
            parts.append(f"게시물 {int(posts)}개 이상")
    return _join(parts)


def _r_activity(p: Dict[str, Any]) -> str:
    return _activity_display(p)


def _m_activity(p: Dict[str, Any], platform: str) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    ppw = p.get("posts_per_week")
    if ppw is not None and float(ppw) > 0:
        out["posting_frequency"] = float(ppw)
    posts = p.get("min_posts")
    if posts is not None and int(posts) > 0:
        out["number_of_posts" if platform == "instagram" else "video_count"] = {"min": int(posts)}
    return out


def _r_range_pct(p: Dict[str, Any]) -> str:
    lo, hi = p.get("min"), p.get("max")
    if lo is not None and hi is not None:
        return f"{lo:g}~{hi:g}%"
    if lo is not None:
        return f"{lo:g}% 이상"
    if hi is not None:
        return f"{hi:g}% 이하"
    return NONE_DISPLAY


def _m_engagement(p: Dict[str, Any], platform: str) -> Dict[str, Any]:
    rng = {k: float(p[k]) for k in ("min", "max") if p.get(k) is not None}
    return {"engagement_percent": rng} if rng else {}


def _r_reach(p: Dict[str, Any]) -> str:
    parts: List[str] = []
    labels = (("views_min", "조회"), ("likes_min", "좋아요"), ("comments_min", "댓글"), ("downloads_min", "다운로드"))
    for key, ko in labels:
        value = p.get(key)
        if value is not None and float(value) > 0:
            parts.append(f"평균 {ko} {_fmt_count(value)}+")
    return _join(parts) or NONE_DISPLAY


def _m_reach(p: Dict[str, Any], platform: str) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    views = p.get("views_min")
    if views is not None and float(views) > 0:
        out["average_views_for_reels" if platform == "instagram" else "average_views"] = {"min": float(views)}
    likes = p.get("likes_min")
    if likes is not None and float(likes) > 0:
        out["average_likes"] = {"min": float(likes)}
    comments = p.get("comments_min")
    if comments is not None and float(comments) > 0:
        out["average_comments"] = {"min": float(comments)}
    downloads = p.get("downloads_min")
    if downloads is not None and float(downloads) > 0 and platform == "tiktok":
        out["average_video_downloads"] = {"min": float(downloads)}
    return out


def _r_growth(p: Dict[str, Any]) -> str:
    months = int(p.get("months", 3))
    pct = float(p.get("min_percent") or 0)
    if pct <= 0:
        return LOCKED_GROWTH_DISPLAY if months == 3 else f"최근 {months}개월 감소하지 않음"
    return f"최근 {months}개월 팔로워 {pct:g}% 이상 성장"


def _m_growth(p: Dict[str, Any], platform: str) -> Dict[str, Any]:
    return {
        "follower_growth": {
            "growth_percentage": float(p["min_percent"]),
            "time_range_months": int(p.get("months", 3)),
        }
    }


def _r_brand_deals(p: Dict[str, Any]) -> str:
    parts: List[str] = []
    if p.get("required"):
        parts.append("브랜드 협업 경험 필수")
    if p.get("brands"):
        parts.append("협업 브랜드: " + _join(p["brands"]))
    return _join(parts) or NONE_DISPLAY


def _m_brand_deals(p: Dict[str, Any], platform: str) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    if p.get("required"):
        out["has_done_brand_deals"] = True
    if p.get("brands"):
        out["brands"] = list(p["brands"])
    return out


def _r_monetization(p: Dict[str, Any]) -> str:
    parts: List[str] = []
    if p.get("affiliate"):
        parts.append("제휴 링크 운영")
    if p.get("merch"):
        parts.append("굿즈 판매")
    if p.get("tiktok_shop"):
        parts.append("TikTok Shop 운영")
    inc = p.get("income") or {}
    if inc.get("min") is not None or inc.get("max") is not None:
        lo = f"${inc['min']:,.0f}" if inc.get("min") is not None else ""
        hi = f"${inc['max']:,.0f}" if inc.get("max") is not None else ""
        parts.append(f"월 예상 수입 {lo}~{hi}".rstrip("~") if lo or hi else "")
    return _join([x for x in parts if x]) or NONE_DISPLAY


def _m_monetization(p: Dict[str, Any], platform: str) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    if p.get("affiliate"):
        out["promotes_affiliate_links"] = True
    if p.get("merch"):
        out["has_merch"] = True
    if p.get("tiktok_shop") and platform == "tiktok":
        out["has_tik_tok_shop"] = True
    inc = p.get("income") or {}
    rng = {k: float(inc[k]) for k in ("min", "max") if inc.get(k) is not None}
    if rng and platform == "instagram":
        out["income"] = rng
    return out


def _r_bio_link(p: Dict[str, Any]) -> str:
    parts: List[str] = []
    if p.get("required"):
        parts.append("프로필 링크 필수")
    if p.get("include_domains"):
        parts.append("링크 포함: " + _join(p["include_domains"]))
    if p.get("exclude_domains"):
        parts.append("링크 제외: " + _join(p["exclude_domains"]))
    return _join(parts) or NONE_DISPLAY


def _m_bio_link(p: Dict[str, Any], platform: str) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    if p.get("required"):
        out["has_link_in_bio"] = True
    if p.get("include_domains"):
        out["link_in_bio"] = list(p["include_domains"])
    if p.get("exclude_domains"):
        out["not_link_in_bio"] = list(p["exclude_domains"])
    return out


_CHANNEL_KO = {
    "youtube": "유튜브",
    "tiktok": "틱톡",
    "instagram": "인스타그램",
    "twitter": "X(트위터)",
    "facebook": "페이스북",
    "pinterest": "핀터레스트",
    "twitch": "트위치",
    "linkedin": "링크드인",
    "kakao": "카카오",
    "phone": "전화번호",
    "personal_website": "개인 웹사이트",
    "shopify": "Shopify 스토어",
    "linktree": "Linktree",
    "amazonaffiliates": "아마존 제휴",
    "spotify": "스포티파이",
    "podcast": "팟캐스트",
    "substack": "Substack",
    "patreon": "Patreon",
}
CHANNELS: Tuple[str, ...] = tuple(_CHANNEL_KO)


def _r_channels(p: Dict[str, Any]) -> str:
    return "보유 채널: " + _join([_CHANNEL_KO.get(c, c) for c in p["channels"]])


def _m_channels(p: Dict[str, Any], platform: str) -> Dict[str, Any]:
    return {"creator_has": {f"has_{c}": True for c in p["channels"]}}


def _r_excluded_accounts(p: Dict[str, Any]) -> str:
    return "제외 계정: " + _join([f"@{h.lstrip('@')}" for h in p["handles"]])


def _m_excluded_accounts(p: Dict[str, Any], platform: str) -> Dict[str, Any]:
    return {"exclude_handles": [h.lstrip("@") for h in p["handles"]]}


# ---- the spec -------------------------------------------------------------------

CRITERIA_SPEC: Tuple[CriteriaSpec, ...] = (
    # 크리에이터
    CriteriaSpec(
        "market", "creator", "시장 · 지역",
        "Where the creators should be based: countries, states or cities. Several "
        "locations are OR — a creator based in ANY of them matches.",
        {
            "type": "object",
            "properties": {"locations": _strings(), "countries": _strings()},
            "required": ["locations"],
        },
        ("location",),
        "Propose from the site's language, currency and shipping region. Never leave "
        "empty — this is the most important constraint and is never relaxed. Pass "
        "`locations`; list every place the user would accept ('Los Angeles' and "
        "'New York' = creators in either city). Write places in English, cities as "
        "'City, State, Country' ('Los Angeles, California, United States') — the "
        "search matches exact place names only.",
        _r_market, _m_market, relaxable=False,
    ),
    CriteriaSpec(
        "language", "creator", "언어",
        "Language(s) the creators post in (ISO codes such as ko, en, ja).",
        {"type": "object", "properties": {"languages": _strings()}, "required": ["languages"]},
        ("profile_language",),
        "Usually the site's language. Multi-market brands may list two.",
        _r_language, _m_language,
    ),
    CriteriaSpec(
        "gender", "creator", "성별",
        "Creator gender, or any.",
        {"type": "object", "properties": {"gender": {"type": "string", "enum": ["female", "male", "any"]}}, "required": ["gender"]},
        ("gender",),
        "Follow the product's buyer, not a stereotype; 'any' is a fine default.",
        _r_gender, _m_gender,
    ),
    CriteriaSpec(
        "creator_tier", "creator", "크리에이터 규모",
        "Follower tier: nano 1k-10k, micro 10k-100k, mid 100k-500k, macro 500k-1M, mega 1M+.",
        {"type": "object", "properties": {"tier": {"type": "string", "enum": list(TIER_BANDS)}}, "required": ["tier"]},
        ("number_of_followers",),
        "Derive from the offer: gifted → nano (under 10k, prefer under 1k). "
        "Paid in the set → 10k and up. Ad creative alone or affiliate alone → "
        "do not force a 10k floor. The funnel model may override the band later.",
        _r_tier, _m_tier,
    ),
    CriteriaSpec(
        "account_type", "creator", "계정 유형",
        "Individual creators vs business accounts; whether to drop private accounts; verified only.",
        {
            "type": "object",
            "properties": {
                "type": {"type": "string", "enum": ["creator", "business", "any"]},
                "exclude_private": {"type": "boolean"},
                "verified_only": {"type": "boolean"},
            },
            "required": ["type"],
        },
        ("type", "exclude_private_profile", "is_verified"),
        "Seeding / sponsorship: type=creator + exclude_private (brand accounts and private profiles cannot run the content). B2B / reseller campaigns may allow business accounts.",
        _r_account, _m_account, relaxable=False,
    ),
    CriteriaSpec(
        "creator_profile", "creator", "어떤 크리에이터인지",
        "One sentence describing the creator you want (niche + style), 3-150 chars. No brand or product names.",
        {"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]},
        ("ai_search",),
        "Describe the person, not the product — and ALWAYS IN ENGLISH, whatever "
        "the market ('beauty creators in their 20s-30s posting skincare "
        "routines'). AI search matches the text against profiles and only works "
        "reliably in English; non-English text is rejected as invalid.",
        _r_profile, _m_profile, relaxable=False,
    ),
    CriteriaSpec(
        "audience", "creator", "오디언스 구성",
        "Who follows them (Instagram only): dominant gender, age ranges, countries, with a minimum share.",
        {
            "type": "object",
            "properties": {
                "gender": {"type": "string", "enum": ["female", "male", "any"]},
                "age_ranges": {"type": "array", "items": {"type": "string", "enum": list(_AGE_RANGES)}},
                "countries": _strings(),
                "min_percent": {"type": "number", "minimum": 1},
            },
        },
        ("audience",),
        "Mirror the target audience from the brief when it is specific; otherwise none.",
        _r_audience, _m_audience,
    ),
    # 콘텐츠
    CriteriaSpec(
        "topics", "content", "주제 · 해시태그",
        "Hashtags the creators should be using (3-6, product category level). "
        "Exploration axis: REQUIRED, no '제한 없음'.",
        {"type": "object", "properties": {"hashtags": _strings()}, "required": ["hashtags"]},
        ("hashtags",),
        "Start with the brand name as a hashtag (#TheRaume for The Raume), then "
        "3-6 category hashtags in the market's language. Every hashtag becomes "
        "its own search combination, so keep them real — and propose them "
        "yourself when the user has no preference.",
        _r_topics, _m_topics,
    ),
    CriteriaSpec(
        "content_keywords", "content", "콘텐츠 키워드",
        "Words that should appear in captions / video descriptions. "
        "Exploration axis: REQUIRED, no '제한 없음'.",
        {"type": "object", "properties": {"keywords": _strings()}, "required": ["keywords"]},
        ("keywords_in_captions", "video_description"),
        "2-4 product-type words in the creators' posting language ('routine', "
        "'review' for a US market; 루틴, 리뷰 for Korea) describing what a "
        "matching post looks like. Propose them yourself when unspecified.",
        _r_keywords, _m_content_kw,
    ),
    CriteriaSpec(
        "bio_keywords", "content", "프로필 소개 키워드",
        "Words that should appear in the profile bio. "
        "Exploration axis: REQUIRED, no '제한 없음'.",
        {"type": "object", "properties": {"keywords": _strings()}, "required": ["keywords"]},
        ("keywords_in_bio",),
        "2-4 self-description words in the creators' posting language "
        "('esthetician', 'skincare' for a US market) — what the creator says "
        "about themselves, not about the product. Propose them yourself when "
        "unspecified.",
        _r_keywords, _m_bio_kw,
    ),
    CriteriaSpec(
        "excluded_topics", "content", "제외 주제",
        "Hashtags / words that disqualify a creator (competitor names, adjacent niches).",
        {"type": "object", "properties": {"hashtags": _strings(), "keywords": _strings()}},
        ("not_hashtags", "exclude_keywords_in_bio", "keywords_not_in_captions", "not_video_description"),
        "REAL competitor names / niche words only, in the creators' posting "
        "language — never a placeholder like '경쟁사'. None if you do not know "
        "concrete names.",
        _r_excluded_topics, _m_excluded_topics,
    ),
    CriteriaSpec(
        "content_format", "content", "콘텐츠 형식",
        "Format requirements: minimum reels share (Instagram), video required, live streaming required/excluded.",
        {
            "type": "object",
            "properties": {
                "reels_min_percent": {"type": "number", "minimum": 0},
                "video_required": {"type": "boolean"},
                "live_streaming": {"type": "string", "enum": ["required", "exclude", "any"]},
            },
        },
        ("reels_percent", "has_videos", "does_live_streaming"),
        "Match the deliverables: reels deliverable → reels_min_percent ~30; live commerce → live required.",
        _r_format, _m_format,
    ),
    CriteriaSpec(
        "activity", "content", "최근 활동",
        "Posting cadence: posts per week and minimum post count. Recency is NOT a choice — "
        "every search already requires a post within the last 90 days (locked floor).",
        {
            "type": "object",
            "properties": {
                "posts_per_week": {"type": "number", "minimum": 0},
                "min_posts": {"type": "integer", "minimum": 0},
            },
        },
        ("last_post", "posting_frequency", "number_of_posts", "video_count"),
        "Do not propose a recency window — 90 days is locked and always shown. "
        "Only set posts_per_week / min_posts when the campaign needs frequent posting; never zero.",
        _r_activity, _m_activity,
    ),
    # 성과 (engagement is a locked floor — see apply_locked_floors — not a criterion)
    CriteriaSpec(
        "reach", "performance", "평균 반응",
        "Minimum average views / likes / comments (/ downloads on TikTok).",
        {
            "type": "object",
            "properties": {
                "views_min": {"type": "number", "minimum": 0},
                "likes_min": {"type": "number", "minimum": 0},
                "comments_min": {"type": "number", "minimum": 0},
                "downloads_min": {"type": "number", "minimum": 0},
            },
        },
        ("average_views_for_reels", "average_views", "average_likes", "average_comments", "average_video_downloads"),
        "Code always sets a views floor from the creator tier (nano 200, micro 1천, …). "
        "Pass a higher floor when the campaign needs it; never zero.",
        _r_reach, _m_reach,
    ),
    CriteriaSpec(
        "growth", "performance", "팔로워 성장세",
        "Minimum follower growth percent over the last N months. A 0%/3-month floor "
        "(not shrinking) is locked on every search — set this only to ask for MORE.",
        {"type": "object", "properties": {"min_percent": {"type": "number"}, "months": {"type": "integer", "minimum": 1}}, "required": ["min_percent"]},
        ("follower_growth",),
        "Only for a 'rising creator' push; a 3-month non-shrinking floor is locked "
        "and always shown. Set min_percent only to ask for MORE.",
        _r_growth, _m_growth,
    ),
    # 상업 활동
    CriteriaSpec(
        "brand_deals", "commerce", "브랜드 협업 경험",
        "Require prior sponsored work; optionally specific brands they have worked with.",
        {"type": "object", "properties": {"required": {"type": "boolean"}, "brands": _strings()}},
        ("has_done_brand_deals", "brands"),
        "Paid sponsorship / ambassador: required=true lowers execution risk. Seeding: none.",
        _r_brand_deals, _m_brand_deals,
    ),
    CriteriaSpec(
        "monetization", "commerce", "수익화",
        "Affiliate links, merch, TikTok Shop, estimated monthly income (Instagram).",
        {
            "type": "object",
            "properties": {
                "affiliate": {"type": "boolean"},
                "merch": {"type": "boolean"},
                "tiktok_shop": {"type": "boolean"},
                "income": _range(),
            },
        },
        ("promotes_affiliate_links", "has_merch", "has_tik_tok_shop", "income"),
        "Group-buy / affiliate campaigns: affiliate=true (+ tiktok_shop on TikTok). Otherwise none.",
        _r_monetization, _m_monetization,
    ),
    CriteriaSpec(
        "bio_link", "commerce", "프로필 링크",
        "Require a bio link; include or exclude link domains.",
        {"type": "object", "properties": {"required": {"type": "boolean"}, "include_domains": _strings(), "exclude_domains": _strings()}},
        ("has_link_in_bio", "link_in_bio", "not_link_in_bio"),
        "exclude_domains takes REAL domains (e.g. 'competitorbrand.com'), never a "
        "placeholder like '경쟁사'. Requiring a bio link at all shrinks the pool; "
        "use only when outreach depends on it.",
        _r_bio_link, _m_bio_link,
    ),
    CriteriaSpec(
        "other_channels", "commerce", "다른 채널 보유",
        "Other platforms/links the creator must have (youtube, tiktok, phone, personal_website, shopify, ...).",
        {"type": "object", "properties": {"channels": {"type": "array", "items": {"type": "string", "enum": list(CHANNELS)}, "minItems": 1}}, "required": ["channels"]},
        ("creator_has",),
        "Only when the campaign needs it (e.g. YouTube repost rights → youtube). Usually none.",
        _r_channels, _m_channels,
    ),
    # 제외
    CriteriaSpec(
        "excluded_accounts", "exclusion", "제외 계정",
        "Handles that must never come back (the brand's own accounts, competitors, already-contacted creators).",
        {"type": "object", "properties": {"handles": _strings()}, "required": ["handles"]},
        ("exclude_handles",),
        "Always list the brand's own social handles when known; none otherwise.",
        _r_excluded_accounts, _m_excluded_accounts, relaxable=False,
    ),
)

CRITERIA_BY_FIELD: Dict[str, CriteriaSpec] = {c.field: c for c in CRITERIA_SPEC}
CRITERIA_FIELDS: Tuple[str, ...] = tuple(c.field for c in CRITERIA_SPEC)

#: The criteria the sourcing side turns into search combinations: every keyword
#: becomes its own combination, and the combinations ARE the exploration. These
#: three therefore have no "제한 없음" — an open axis is not a wider search, it
#: is one fewer thing to compare. When the user has no preference the CM still
#: has to propose its best guess from the brand and the product.
EXPLORATION_AXES: Tuple[str, ...] = ("topics", "content_keywords", "bio_keywords")


def _require_axis(field_name: str) -> None:
    if field_name not in EXPLORATION_AXES:
        return
    raise CriteriaInvalid(
        f"{field_name}: this criterion has no '제한 없음'. It is one of the three "
        "exploration axes (" + ", ".join(EXPLORATION_AXES) + "), and each keyword "
        "becomes its own search combination — an empty axis removes comparisons "
        "instead of widening the search. When the user states no preference, "
        "propose your own best guess from the brand and product (3-6 hashtags, "
        "2-4 content words, 2-4 bio words) in the creators' posting language."
    )


def spec_for(field_name: str) -> CriteriaSpec:
    try:
        return CRITERIA_BY_FIELD[field_name]
    except KeyError:
        raise CriteriaInvalid(f"unknown criterion '{field_name}' (valid: {', '.join(CRITERIA_FIELDS)})") from None


def validate_params(field_name: str, params: Any) -> Dict[str, Any]:
    """Normalize ``params`` for a criterion or raise :class:`CriteriaInvalid`.

    ``{"none": true}`` (no constraint) is accepted for every criterion. An
    otherwise-empty object is treated as none too, so the CM can say "nothing
    here" either way — and so is a body that only carries no-op values
    (:func:`_strip_noop`), because a floor of zero is not a condition.
    """
    spec = spec_for(field_name)
    if not isinstance(params, dict):
        raise CriteriaInvalid(f"{field_name}: params must be an object (or {{'none': true}})")
    if params.get("none"):
        _require_axis(field_name)
        return {"none": True}
    # An empty list/object is the CM saying "nothing here" in the shape of a
    # value. Drop it rather than failing `minItems`, so the answer is the same
    # whether it writes {"channels": []} or {"none": true}.
    body = {k: v for k, v in params.items() if k != "none" and v is not None and v != [] and v != {}}
    if field_name == "market" and "countries" in body:
        props = spec.params_schema["properties"]
        legacy = _check(props["countries"], body.pop("countries"), "market.countries")
        current = _check(props["locations"], body["locations"], "market.locations") if "locations" in body else []
        body["locations"] = market_locations({"locations": current, "countries": legacy})
    if not body:
        _require_axis(field_name)
        return {"none": True}
    out = _check(spec.params_schema, body, field_name)
    out = _strip_noop(spec, out)
    if not out:
        _require_axis(field_name)
        return {"none": True}
    if field_name == "creator_profile" and _NON_LATIN.search(str(out.get("text", ""))):
        raise CriteriaInvalid(
            "creator_profile: the description feeds an AI profile search that only "
            "works reliably in English — rewrite it in English, whatever the "
            "market (e.g. 'beauty creators posting skincare routines')."
        )
    if field_name == "excluded_accounts":
        for handle in out.get("handles", []):
            if not _HANDLE_RE.match(str(handle).lstrip("@")):
                raise CriteriaInvalid(
                    f"excluded_accounts: '{handle}' is not a real handle — pass actual "
                    "@handles, never a placeholder like '브랜드의 공식 계정'; use "
                    "{'none': true} when the handle is unknown."
                )
    if field_name == "bio_link":
        for key in ("include_domains", "exclude_domains"):
            for domain in out.get(key, []):
                if not _DOMAIN_RE.match(str(domain).strip()):
                    raise CriteriaInvalid(
                        f"bio_link: '{domain}' is not a domain — pass real domains like "
                        "'competitorbrand.com', never a placeholder like '경쟁사'."
                    )
    return out


def render(field_name: str, params: Mapping[str, Any]) -> str:
    spec = spec_for(field_name)
    if is_none(params):
        return NONE_DISPLAY
    return spec.render(dict(params))


def to_filters(field_name: str, params: Mapping[str, Any], platform: str) -> Dict[str, Any]:
    spec = spec_for(field_name)
    if is_none(params):
        return {}
    out = spec.to_filters(dict(params), platform)
    return {k: v for k, v in out.items() if k in FILTER_CATALOG and platform in FILTER_CATALOG[k].platforms}


def catalog_for_llm() -> List[Dict[str, Any]]:
    """What the CM sees: groups, labels, param schema and the convention hint."""
    return [
        {
            "group": GROUP_LABELS[c.group],
            "field": c.field,
            "label": c.label,
            "description": c.description,
            "params": c.params_schema,
            "convention": c.convention,
        }
        for c in CRITERIA_SPEC
    ]


def uncovered_keys() -> FrozenSet[str]:
    """Catalog keys no criterion maps to and that are not internal/locked — must be empty."""
    covered = {k for c in CRITERIA_SPEC for k in c.maps_to} | INTERNAL_KEYS | LOCKED_KEYS
    return frozenset(FILTER_CATALOG) - covered


def internal_defaults() -> Dict[str, Any]:
    """Hygiene filters code always sends (plus locked ER floor)."""
    return {
        "exclude_default_list": True,
        "exclude_role_based_emails": True,
        "engagement_percent": {"min": LOCKED_ENGAGEMENT_MIN},
    }


def apply_locked_floors(filters: Dict[str, Any], platform: str) -> Dict[str, Any]:
    """Force non-negotiable discovery floors. Mutates and returns ``filters``.

    - ``engagement_percent.min`` = 1% on every platform (never relaxed/raised by criteria)
    - ``last_post`` = 90 days. Overrides the ``activity`` criterion: a creator who has
      not posted in a quarter cannot run a campaign, so 365 is never sent.
    - ``follower_growth`` >= 0% over 3 months, unless the brief asked for more.
    - Instagram ``audience.credibility`` = ``normal`` (fake-follower floor; demography
      may still be relaxed separately)
    """
    filters["engagement_percent"] = {"min": LOCKED_ENGAGEMENT_MIN}
    filters["last_post"] = LOCKED_LAST_POST
    filters.setdefault("follower_growth", dict(LOCKED_GROWTH))
    if platform == "instagram":
        aud = filters.get("audience")
        if not isinstance(aud, dict):
            aud = {}
        else:
            aud = dict(aud)
        aud["credibility"] = LOCKED_AUDIENCE_CREDIBILITY
        filters["audience"] = aud
    return filters


def _entry_params(criteria: Mapping[str, Any], name: str) -> Dict[str, Any]:
    entry = criteria.get(name)
    if not isinstance(entry, dict):
        return {"none": True}
    params = entry.get("params", entry)
    return params if isinstance(params, dict) else {"none": True}


def _has_real_reach(params: Mapping[str, Any]) -> bool:
    if is_none(params):
        return False
    return any(float(params.get(k) or 0) > 0 for k in ("views_min", "likes_min", "comments_min", "downloads_min"))


def reach_views_floor(
    criteria: Mapping[str, Any],
    fallback_band: Optional[Tuple[int, int]] = None,
) -> int:
    """Views floor from the brief's tier, or from the funnel band, else nano."""
    params = _entry_params(criteria, "creator_tier")
    tier = None if is_none(params) else params.get("tier")
    if not tier and fallback_band:
        lo = int(fallback_band[0])
        for name, (low, high) in TIER_BANDS.items():
            if low <= lo < high:
                tier = name
                break
    return REACH_VIEWS_BY_TIER.get(str(tier or "nano"), REACH_VIEWS_BY_TIER["nano"])


def apply_performance_floors(criteria: Dict[str, Dict[str, Any]]) -> Dict[str, Dict[str, Any]]:
    """Write the locked/default performance floors onto the brief card.

    Search already forces ER ≥1%, 90-day recency and non-shrinking 3-month
    growth. This keeps the card in sync: no zeros, no 365-day window, no empty
    engagement row, and a views floor from the tier when ``reach`` was left open.
    Mutates and returns ``criteria``.
    """
    act = dict(criteria.get("activity") or {})
    act_params = act.get("params") if isinstance(act.get("params"), dict) else {"none": True}
    criteria["activity"] = {
        **act,
        "params": act_params,
        "display": _activity_display(act_params),
        "source": act.get("source", "user"),
    }

    growth = dict(criteria.get("growth") or {})
    growth_params = growth.get("params") if isinstance(growth.get("params"), dict) else {"none": True}
    if is_none(growth_params) or float(growth_params.get("min_percent") or 0) <= 0:
        growth_display = LOCKED_GROWTH_DISPLAY
    else:
        growth_display = _r_growth(growth_params)
    criteria["growth"] = {
        **growth,
        "params": growth_params,
        "display": growth_display,
        "source": growth.get("source", "user"),
    }

    reach = dict(criteria.get("reach") or {})
    reach_params = reach.get("params") if isinstance(reach.get("params"), dict) else {"none": True}
    if not _has_real_reach(reach_params):
        # Don't bake a nano floor when the tier is still open — search applies
        # the budget-derived band. Display still shows a number so the card
        # never reads as empty.
        if not is_none(_entry_params(criteria, "creator_tier")):
            reach_params = {"views_min": reach_views_floor(criteria)}
    views_shown = (
        _r_reach(reach_params)
        if _has_real_reach(reach_params)
        else f"평균 조회 {_fmt_count(reach_views_floor(criteria))}+"
    )
    criteria["reach"] = {
        **reach,
        "params": reach_params,
        "display": views_shown,
        "source": reach.get("source", "user"),
    }
    return criteria
