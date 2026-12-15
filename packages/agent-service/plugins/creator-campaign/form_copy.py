"""Validate the words Kaya stores on a campaign signup form.

The form frame (fields, channels, the submit button) is code. This only
checks the sentences she wants inside it, before anything is written.
"""

from __future__ import annotations

import importlib.util
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional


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

_HANGUL = re.compile(r"[\uac00-\ud7a3]")
_INTERNAL = re.compile(r"\b(budget|headcount|audience|goals?)\b", re.IGNORECASE)
_PAYMENT = re.compile(
    r"\b(payment|payout|paypal|venmo|invoice|bank account|wire)\b",
    re.IGNORECASE,
)
_URL = re.compile(r"https?://[^\s)>\]]+", re.IGNORECASE)
_MONEY = re.compile(r"(?:\$|US\$|USD|KRW|₩)\s?\d|\d+\s?(?:USD|KRW|원|dollars?)", re.IGNORECASE)
_DATE = re.compile(
    r"\b(?:\d{4}-\d{2}-\d{2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2})\b",
    re.IGNORECASE,
)
_FIELD_ASK = re.compile(
    r"\b(?:enter|type|fill in|provide) your (?:email|handle|name|phone|address|shipping address)\b",
    re.IGNORECASE,
)


def _strings(value: Any) -> List[str]:
    if isinstance(value, str):
        return [value]
    if isinstance(value, list):
        out: List[str] = []
        for item in value:
            out.extend(_strings(item))
        return out
    if isinstance(value, dict):
        out = []
        for item in value.values():
            out.extend(_strings(item))
        return out
    return []


def validate_signup_copy(
    copy: Dict[str, Any],
    *,
    brief_text: str = "",
    product_url: Optional[str] = None,
    pays: bool = False,
    gifted: bool = False,
) -> Optional[str]:
    """Return a refusal reason, or None when the copy can be stored."""
    title = str(copy.get("title") or "").strip()
    if not title:
        return "empty_title"
    product = str(copy.get("product") or "").strip()
    product_left = _URL.sub("", product).strip(" -–—:()[]")
    if not product or not product_left:
        return "product_unnamed"
    memo = copy.get("memo")
    if memo is None:
        memo = []
    if not isinstance(memo, list) or any(not isinstance(line, str) for line in memo):
        return "memo_shape"
    if len([line for line in memo if line.strip()]) > 4:
        return "memo_too_long"

    blob = "\n".join(_strings(copy))
    if _HANGUL.search(blob):
        return "hangul"
    if _INTERNAL.search(blob):
        return "internal"
    if _FIELD_ASK.search(blob):
        return "asks_for_field"
    if not pays and _PAYMENT.search(blob):
        return "payment_without_money"
    # The agreement below this copy says the creator receives free product and
    # no payment. The copy around it has to say the same thing.
    if gifted and plays_mod.paid_wording_on_gifted(blob):
        return "paid_on_gifted"

    allowed = (product_url or "").rstrip("/")
    for url in _URL.findall(blob):
        if url.rstrip("/") != allowed:
            return "url"
    brief = brief_text or ""
    for amount in _MONEY.findall(blob):
        if amount not in brief and amount.replace(" ", "") not in brief.replace(" ", ""):
            return "amount_not_in_brief"
    for date in _DATE.findall(blob):
        if date.lower() not in brief.lower():
            return "date_not_in_brief"
    return None
