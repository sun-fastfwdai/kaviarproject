"""Brand-signal extraction for ``extract_brand_signals``.

Fetching reuses the creator-campaign plugin's stdlib fetcher (loaded by file
path — same folder layout on disk regardless of which plugins are enabled).
The page text then goes through an *extractor LLM* (the CM's own client,
injected via ``ctx.llm``) that returns strict JSON. Without an LLM (offline
tests, Hermes standalone) a deterministic heuristic fills the same shape from
the page hints and marks every field as an assumption — the sourcing loop
never blocks on extraction quality; swipes correct it.
"""

from __future__ import annotations

import importlib.util
import json
import re
import sys
from pathlib import Path
from typing import Any, Dict, Optional

SIGNAL_FIELDS = ("product", "category", "audience", "priceBand", "tone", "contentTypes")

_EXTRACT_SYSTEM = (
    "You extract brand signals for influencer sourcing from website text. "
    "Reply with ONLY a JSON object, no prose, with keys: "
    "product (string), category (string), audience (string), "
    "priceBand (string or null), tone (string or null), "
    "contentTypes (array of strings — content formats that would suit this brand), "
    "assumptions (array of strings — every field value you guessed rather than read). "
    "Write values in the language of the site text."
)


def _load_by_path(qualname: str, path: Path):
    if qualname in sys.modules:
        return sys.modules[qualname]
    spec = importlib.util.spec_from_file_location(qualname, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[qualname] = module
    spec.loader.exec_module(module)
    return module


def _research():
    """creator-campaign's fetch module (stdlib urllib + html parser)."""
    path = Path(__file__).resolve().parent.parent / "creator-campaign" / "research.py"
    return _load_by_path("creator_sourcing_research", path)


def fetch_page(url: str, *, opener: Any = None) -> Dict[str, Any]:
    """``{"url","text","hints"}`` or raises ``research.FetchFailed``."""
    research = _research()
    if opener is not None:
        return research.fetch_page_text(url, opener=opener)
    return research.fetch_page_text(url)


def fetch_failed_type():
    return _research().FetchFailed


def _parse_json_block(content: str) -> Optional[Dict[str, Any]]:
    text = (content or "").strip()
    fence = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.DOTALL)
    if fence:
        text = fence.group(1)
    else:
        brace = re.search(r"\{.*\}", text, re.DOTALL)
        if brace:
            text = brace.group(0)
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        return None
    return data if isinstance(data, dict) else None


def _clean_signals(data: Dict[str, Any]) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for key in ("product", "category", "audience", "priceBand", "tone"):
        value = data.get(key)
        out[key] = str(value).strip() if isinstance(value, (str, int, float)) and str(value).strip() else None
    types = data.get("contentTypes")
    out["contentTypes"] = [str(t).strip() for t in types if str(t).strip()] if isinstance(types, list) else []
    assumptions = data.get("assumptions")
    out["assumptions"] = [str(a).strip() for a in assumptions if str(a).strip()] if isinstance(assumptions, list) else []
    return out


def heuristic_signals(page: Dict[str, Any]) -> Dict[str, Any]:
    """No-LLM fallback: title/description become the product line; everything
    is flagged as an assumption so the CM presents it honestly."""
    hints = page.get("hints") or {}
    brand = hints.get("brand_guess") or hints.get("site_name") or ""
    title = (hints.get("title") or "").strip()
    desc = (hints.get("description") or "").strip()
    product = desc or title or (page.get("text") or "")[:120] or None
    return {
        "product": product,
        "category": None,
        "audience": None,
        "priceBand": None,
        "tone": None,
        "contentTypes": [],
        "assumptions": [
            f"no extractor LLM — signals taken verbatim from page metadata of {brand or page.get('url')}",
            "category/audience/price/tone unknown; refine via swipe feedback",
        ],
    }


async def extract_signals(page: Dict[str, Any], llm: Any = None) -> Dict[str, Any]:
    """Structured ``BrandSignals`` from a fetched page. Falls back to
    :func:`heuristic_signals` when no LLM is available or its reply is not
    valid JSON (extraction must never fail the tool)."""
    if llm is None:
        return heuristic_signals(page)
    hints = page.get("hints") or {}
    user = (
        f"URL: {page.get('url')}\n"
        f"Title: {hints.get('title') or '-'}\n"
        f"Description: {hints.get('description') or '-'}\n\n"
        f"Page text:\n{page.get('text') or ''}"
    )
    try:
        reply = await llm.complete(
            [
                {"role": "system", "content": _EXTRACT_SYSTEM},
                {"role": "user", "content": user},
            ],
            [],
        )
        data = _parse_json_block(getattr(reply, "content", None) or "")
    except Exception:  # noqa: BLE001 - extractor failure must not kill the tool
        data = None
    if data is None:
        signals = heuristic_signals(page)
        signals["assumptions"].insert(0, "extractor reply unusable — heuristic fallback")
        return signals
    return _clean_signals(data)
