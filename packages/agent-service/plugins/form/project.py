"""Project a final campaign brief into a read-only form.

Labels match the center card (``BriefFieldList``). Values come only from the
brief that was already saved — this module does not look up brand, research,
or mailbox context.
"""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

_CAMPAIGN = Path(__file__).resolve().parent.parent / "creator-campaign"

#: Required facts, in card order. Same labels as ``BriefFieldList``.
REQUIRED_FACTS: tuple[tuple[str, str], ...] = (
    ("brand", "브랜드"),
    ("product", "제품 · 서비스"),
    ("budget", "예산"),
    ("platforms", "플랫폼"),
    ("deliverables", "콘텐츠 산출물"),
    ("timeline", "일정"),
)

OPTIONAL_FACTS: tuple[tuple[str, str], ...] = (
    ("campaign_type", "캠페인 유형"),
    ("posting_mode", "게시 방식"),
    ("content_due", "콘텐츠 납기"),
    ("compensation", "보상"),
    ("commission_rate", "커미션율"),
    ("content_formats", "콘텐츠 포맷"),
    ("asset_count", "자산 수"),
    ("revision_rounds", "수정 횟수"),
    ("approval_required", "게시 전 승인"),
    ("usage_rights", "사용권"),
    ("spark_ads", "Spark Ads"),
    ("collab_boost", "콜랩 부스팅"),
    ("disclosure", "표시 의무"),
    ("content_retention_days", "게시 유지"),
    ("exclusivity", "독점"),
    ("product_shipping", "제품 배송"),
    ("shipping_regions", "배송 가능 지역"),
    ("product_delivery", "어떤 제품을 주는지"),
    ("creator_count", "크리에이터 수"),
    ("target_audience", "타겟 오디언스"),
    ("goals", "목표 · KPI"),
    ("tone", "톤 · 스타일"),
    ("notes", "메모"),
    ("product_url", "제품 · 브랜드 URL"),
    ("creative_brief", "크리에이티브 브리프"),
    ("playbook", "플레이북"),
)

#: Shown right under the brand it belongs to, and only when the brief has one;
#: otherwise the card fills in the brand profile's website.
BRAND_WEBSITE: tuple[str, str] = ("brand_website", "웹사이트")

NONE_DISPLAY = "제한 없음"

#: Terms a play does not have (``Play.n_a``), shown as what that means instead
#: of dropped. Saving clears them off the brief, and a row that disappears on
#: save reads as lost rather than as "this campaign has none".
NOT_IN_PLAY: Dict[str, str] = {
    "revision_rounds": "None",
    "approval_required": "Not required",
}


def _load(name: str, path: Path):
    if name in sys.modules:
        return sys.modules[name]
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


def _criteria():
    # Same module name ``brief.py`` uses, so we share one catalog.
    return _load("creator_campaign_criteria", _CAMPAIGN / "criteria.py")


def _not_in_play(fields: Dict[str, Any]) -> frozenset[str]:
    """Fields this offer does not have.

    ``offers`` wins over ``campaign_type``. Paid plus affiliate is still stored
    as campaign type ``influencer_partnership``, and that static play has no
    commission — so reading the type alone hides a rate the offer requires.
    """
    plays = _load("creator_campaign_plays", _CAMPAIGN / "plays.py")
    play, status = plays.active_play(fields)
    if status != "ok" or play is None:
        return frozenset()
    return frozenset(play.n_a)


def _text(value: Any) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, (list, tuple)):
        parts = [str(v).strip() for v in value if str(v).strip()]
        text = " · ".join(parts)
    else:
        text = str(value).strip()
    return text or None


def _field(fid: str, label: str, value: Optional[str], source: Optional[str]) -> Dict[str, Any]:
    item: Dict[str, Any] = {"id": fid, "label": label, "value": value}
    if source:
        item["source"] = source
    if value == NONE_DISPLAY:
        item["none"] = True
    return item


def project_brief(brief: Dict[str, Any], *, revision: int) -> Dict[str, Any]:
    """Map ``fields`` + criteria ``display`` + ``sources`` into form groups."""
    fields = brief.get("fields") or {}
    sources = brief.get("sources") or {}
    criteria = brief.get("criteria") or {}
    catalog = _criteria()

    campaign: List[Dict[str, Any]] = []
    for name, label in REQUIRED_FACTS:
        campaign.append(_field(name, label, _text(fields.get(name)), sources.get(name)))
        if name == "brand":
            site_name, site_label = BRAND_WEBSITE
            site = _text(fields.get(site_name))
            if site:
                campaign.append(_field(site_name, site_label, site, sources.get(site_name)))
    absent = _not_in_play(fields)
    for name, label in OPTIONAL_FACTS:
        if name in absent:
            if name in NOT_IN_PLAY:
                campaign.append({**_field(name, label, NOT_IN_PLAY[name], None), "fixed": True})
            continue
        value = _text(fields.get(name))
        if value:
            campaign.append(_field(name, label, value, sources.get(name)))

    by_group: Dict[str, List[Dict[str, Any]]] = {key: [] for key, _title in catalog.GROUPS}
    for spec in catalog.CRITERIA_SPEC:
        entry = criteria.get(spec.field)
        if not isinstance(entry, dict):
            continue
        by_group.setdefault(spec.group, []).append(
            _field(spec.field, spec.label, _text(entry.get("display")), entry.get("source"))
        )

    groups: List[Dict[str, Any]] = [{"key": "campaign", "title": "캠페인", "fields": campaign}]
    for key, title in catalog.GROUPS:
        rows = by_group.get(key) or []
        if rows:
            groups.append({"key": key, "title": title, "fields": rows})

    campaign_id = str(brief.get("campaign_id") or "")
    return {
        "id": f"form-{campaign_id}" if campaign_id else "form",
        "title": "Campaign",
        "mode": "readonly",
        "revision": revision,
        "groups": groups,
    }
