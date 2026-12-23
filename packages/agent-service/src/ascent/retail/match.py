"""Score a discovered retailer for wholesale fit. Brand-specific scores live in the web app."""

from __future__ import annotations

from typing import Any


def score_retailer(place: dict[str, Any]) -> tuple[int, str]:
    score = 20
    reasons: list[str] = []
    labels = " ".join(str(item) for item in (place.get("category_labels") or place.get("fsq_category_labels") or [])).lower()
    name = str(place.get("name") or "").lower()
    if any(token in labels or token in name for token in ("cosmetic", "beauty", "perfume", "skin")):
        score += 25
        reasons.append("beauty category")
    if place.get("carries_kbeauty"):
        score += 25
        reasons.append("carries K-beauty")
    emails = list(place.get("emails") or [])
    if place.get("fsq_email"):
        emails.append(place["fsq_email"])
    if emails or place.get("buyer_emails"):
        score += 15
        reasons.append("has email")
    if place.get("accepts_new_brands"):
        score += 10
        reasons.append("vendor submissions")
    if place.get("instagram") or place.get("fsq_instagram"):
        score += 5
        reasons.append("Instagram")
    return min(100, score), ", ".join(reasons) or "listed store"
