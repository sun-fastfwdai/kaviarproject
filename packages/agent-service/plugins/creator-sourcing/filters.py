"""IC discovery filter *validator* for ``generate_creator_filter``.

Filters are produced by ``criteria_map`` from the final brief's criteria; this
module only checks that what we are about to send is something IC discovery
accepts (whitelist per platform, value kinds, enum values). The whitelist
and kinds derive from the shared catalog in ``creator-campaign/criteria.py``
(mirrors ``InstagramDiscoveryFilters`` / ``TikTokDiscoveryFilters`` in
docs.influencers.club ``/_spec/openapi.json``).
"""

from __future__ import annotations

from typing import Any, Dict, Tuple
import importlib.util
import sys
from pathlib import Path


def _load_criteria():
    name = "creator_campaign_criteria"
    if name in sys.modules:
        return sys.modules[name]
    path = Path(__file__).resolve().parent.parent / "creator-campaign" / "criteria.py"
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    assert spec.loader is not None
    spec.loader.exec_module(mod)
    return mod


_crit = _load_criteria()
FILTER_CATALOG = _crit.FILTER_CATALOG
catalog_keys = _crit.catalog_keys
keys_of_kind = _crit.keys_of_kind

PLATFORMS: Tuple[str, ...] = ("instagram", "tiktok")

_PER_PLATFORM = {p: set(catalog_keys(p)) for p in PLATFORMS}
_BOOL_KEYS = set(keys_of_kind("bool"))
_LIST_KEYS = set(keys_of_kind("list"))
#: {min/max} range objects (+ follower_growth's own object shape) — only
#: follower/engagement get strict checks below.
_RANGE_KEYS = set(keys_of_kind("range")) | {"follower_growth"}
_ENUM_KEYS = {k: FILTER_CATALOG[k].allowed for k in keys_of_kind("enum")}


class FilterInvalid(ValueError):
    pass


def validate_filters(platform: str, filters: Dict[str, Any]) -> None:
    """Raise :class:`FilterInvalid` on anything IC discovery would reject."""
    allowed = _PER_PLATFORM.get(platform)
    if allowed is None:
        raise FilterInvalid(f"unsupported platform '{platform}'")
    for key, value in filters.items():
        if key not in allowed:
            raise FilterInvalid(f"filter '{key}' not allowed on {platform}")
        if key == "number_of_followers":
            if (
                not isinstance(value, dict)
                or not all(isinstance(value.get(b), int) and value[b] >= 0 for b in ("min", "max"))
                or value["min"] >= value["max"]
            ):
                raise FilterInvalid("number_of_followers must be {min:int, max:int} with min < max")
        elif key == "engagement_percent":
            if not isinstance(value, dict) or not any(
                isinstance(value.get(b), (int, float)) for b in ("min", "max")
            ):
                raise FilterInvalid("engagement_percent must be {min and/or max: number}")
        elif key in _LIST_KEYS:
            if not isinstance(value, list) or not all(isinstance(v, str) and v for v in value):
                raise FilterInvalid(f"{key} must be a non-empty string array")
        elif key in _ENUM_KEYS:
            if value not in _ENUM_KEYS[key]:
                raise FilterInvalid(f"{key} must be one of {list(_ENUM_KEYS[key])}")
        elif key == "ai_search":
            if not isinstance(value, str) or not (3 <= len(value.strip()) <= 150):
                raise FilterInvalid("ai_search must be a 3–150 character string")
        elif key == "posting_frequency":
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise FilterInvalid("posting_frequency must be a number")
        elif key in _BOOL_KEYS:
            if not isinstance(value, bool):
                raise FilterInvalid(f"{key} must be true or false")
        elif key in _RANGE_KEYS:
            if not isinstance(value, dict):
                raise FilterInvalid(f"{key} must be an object like {{min, max}}")
        elif key in ("audience", "creator_has"):
            if not isinstance(value, dict):
                raise FilterInvalid(f"{key} must be an object")


def validate_all(filters_by_platform: Dict[str, Dict[str, Any]]) -> None:
    for platform, filters in filters_by_platform.items():
        validate_filters(platform, filters)
