"""Cheap LLM labels for a crawled retailer. Heuristics run first; the model fills gaps."""

from __future__ import annotations

import json
import logging
import os
import re
from typing import Any

import httpx

logger = logging.getLogger("ascent.retail.classify")

GEMINI_MODEL = "gemini-3.1-flash-lite"
OPENROUTER_MODEL = "google/gemma-3-27b-it"

SYSTEM = """You classify a US retail store from public website text.
Return JSON only:
{"category":"Beauty","carries_kbeauty":false,"brands":[],"product_categories":[],"price_range":[null,null],"accepts_new_brands":false,"instagram":null}
Rules:
- Use only facts in the supplied text. Never invent emails, brands, or prices.
- brands must be names that appear in the text.
- category is a short label such as Beauty, Boutique, Grocery, Gift, Spa.
- price_range is [min, max] USD or [null, null].
- instagram is a handle without @, or null.
"""


def needs_llm(extract: dict[str, Any]) -> bool:
    if extract.get("carries_kbeauty") and extract.get("brands") and extract.get("emails"):
        return False
    return bool(extract.get("text"))


def _parse_json(raw: str) -> dict[str, Any]:
    start = raw.find("{")
    end = raw.rfind("}")
    if start < 0 or end <= start:
        return {}
    try:
        data = json.loads(raw[start : end + 1])
    except json.JSONDecodeError:
        return {}
    return data if isinstance(data, dict) else {}


def merge_llm(extract: dict[str, Any], llm: dict[str, Any]) -> dict[str, Any]:
    out = dict(extract)
    text = str(extract.get("text") or "")
    brands = list(extract.get("brands") or [])
    for brand in llm.get("brands") or []:
        name = str(brand).strip()
        if name and re.search(rf"\b{re.escape(name)}\b", text, re.I) and name not in brands:
            brands.append(name)
    out["brands"] = brands
    categories = list(extract.get("product_categories") or [])
    for item in llm.get("product_categories") or []:
        label = str(item).strip().lower()
        if label and label not in categories:
            categories.append(label)
    out["product_categories"] = categories
    if llm.get("carries_kbeauty") is True:
        out["carries_kbeauty"] = True
    if llm.get("accepts_new_brands") is True:
        out["accepts_new_brands"] = True
    price = llm.get("price_range") or [None, None]
    if isinstance(price, (list, tuple)) and len(price) >= 2:
        lo, hi = price[0], price[1]
        if out.get("price_min") is None and isinstance(lo, (int, float)):
            out["price_min"] = float(lo)
        if out.get("price_max") is None and isinstance(hi, (int, float)):
            out["price_max"] = float(hi)
    handle = llm.get("instagram")
    if not out.get("instagram") and isinstance(handle, str) and handle.strip():
        cleaned = handle.strip().lstrip("@").lower()
        if cleaned and cleaned in text.lower():
            out["instagram"] = cleaned
    if llm.get("category"):
        out["category"] = str(llm["category"])[:80]
    return out


async def classify_extract(extract: dict[str, Any], name: str, city: str | None) -> dict[str, Any]:
    if not needs_llm(extract):
        return extract
    prompt = (
        f"Store: {name}\nCity: {city or ''}\n\nWebsite text:\n{(extract.get('text') or '')[:8000]}"
    )
    raw = await _complete(prompt)
    if not raw:
        return extract
    parsed = _parse_json(raw)
    merged = merge_llm(extract, parsed)
    merged["llm"] = parsed
    return merged


async def _complete(prompt: str) -> str | None:
    gemini = (os.environ.get("GEMINI_API_KEY") or "").strip()
    openrouter = (os.environ.get("OPENROUTER_API_KEY") or "").strip()
    try:
        if gemini:
            return await _gemini(gemini, prompt)
        if openrouter:
            return await _openrouter(openrouter, prompt)
    except Exception as exc:
        logger.warning("retail classify failed: %s", exc)
    return None


async def _gemini(key: str, prompt: str) -> str:
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent"
    async with httpx.AsyncClient(timeout=30) as client:
        response = await client.post(
            url,
            params={"key": key},
            json={
                "systemInstruction": {"parts": [{"text": SYSTEM}]},
                "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                "generationConfig": {"temperature": 0, "maxOutputTokens": 400, "responseMimeType": "application/json"},
            },
        )
        response.raise_for_status()
        body = response.json()
    parts = (((body.get("candidates") or [{}])[0].get("content") or {}).get("parts") or [])
    return "".join(str(part.get("text") or "") for part in parts)


async def _openrouter(key: str, prompt: str) -> str:
    async with httpx.AsyncClient(timeout=30) as client:
        response = await client.post(
            "https://openrouter.ai/api/v1/chat/completions",
            headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
            json={
                "model": OPENROUTER_MODEL,
                "temperature": 0,
                "max_tokens": 400,
                "response_format": {"type": "json_object"},
                "messages": [
                    {"role": "system", "content": SYSTEM},
                    {"role": "user", "content": prompt},
                ],
            },
        )
        response.raise_for_status()
        body = response.json()
    return str((((body.get("choices") or [{}])[0].get("message") or {}).get("content") or ""))
