"""Turn a shop's own copy into English.

Kay storefronts are English. Brands that publish an English shop still tend to
leave part of the catalog untranslated, so the choice for those products is
between Korean copy on an English store, no copy at all, or translating what the
brand actually wrote. This does the third — faithfully, adding nothing.

Failure is not an error here: with no API key, no SDK, or a bad response the
caller gets its own strings back and decides what to do (``shopify_min`` drops
copy that is still not English).
"""

from __future__ import annotations

import asyncio
import json
import os
import re
from dataclasses import dataclass
from typing import Any, Sequence

_SYSTEM = """You translate ecommerce copy into English for a brand's own store.

- Translate faithfully. Never add a claim, benefit, ingredient, or detail the source does not state.
- Never drop a detail the source does state.
- Keep brand, product, model, and color names as written when they are already in Latin script.
- Keep the sentence count and roughly the length of the source.
- Text that is already English comes back unchanged.
- Plain sentences. No marketing embellishment, no emoji, no surrounding quotes."""

_USER = """Translate each item's `text` into English.

Reply with JSON only, one entry per input, same `i` values:
{"items": [{"i": 0, "text": "..."}]}

"""


@dataclass
class _LLMEnv:
    """What ``make_llm`` reads.

    Deliberately not ``Config``: that requires DATABASE_URL, and translating a
    product description has nothing to do with the database.
    """

    llm_provider: str | None
    llm_model: str | None
    openai_api_key: str | None
    anthropic_api_key: str | None
    openai_base_url: str | None
    llm_timeout_s: float
    llm_temperature: float


def _client(env: dict[str, str]) -> Any:
    from .agent.llm import make_llm

    return make_llm(
        _LLMEnv(
            llm_provider=env.get("AGENT_LLM_PROVIDER") or None,
            llm_model=env.get("AGENT_LLM_MODEL") or None,
            openai_api_key=env.get("OPENAI_API_KEY") or None,
            anthropic_api_key=env.get("ANTHROPIC_API_KEY") or None,
            openai_base_url=env.get("OPENAI_BASE_URL") or None,
            llm_timeout_s=float(env.get("AGENT_LLM_TIMEOUT_MS", "60000")) / 1000.0,
            llm_temperature=0.0,
        )
    )


def _parse(reply: str, count: int) -> list[str] | None:
    """Pull ``count`` strings out of the model's JSON, in input order."""
    text = (reply or "").strip()
    fenced = re.match(r"^```(?:json)?\s*(.*?)\s*```$", text, re.S)
    if fenced:
        text = fenced.group(1)
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        return None
    items = data.get("items") if isinstance(data, dict) else data
    if not isinstance(items, list) or len(items) != count:
        return None
    out = [""] * count
    for entry in items:
        if not isinstance(entry, dict):
            return None
        try:
            index = int(entry.get("i"))
        except (TypeError, ValueError):
            return None
        value = entry.get("text")
        if not 0 <= index < count or not isinstance(value, str):
            return None
        out[index] = value.strip()
    return out


def translate_to_english(
    texts: Sequence[str], *, env: dict[str, str] | None = None
) -> list[str]:
    """English for each input, positionally. Returns the inputs unchanged on any failure."""
    items = list(texts)
    if not items:
        return []
    environ = env if env is not None else dict(os.environ)
    try:
        client = _client(environ)
    except Exception:
        return items

    from .agent.llm import CompletionOptions

    payload = json.dumps(
        [{"i": i, "text": t} for i, t in enumerate(items)], ensure_ascii=False
    )
    messages = [
        {"role": "system", "content": _SYSTEM},
        {"role": "user", "content": _USER + payload},
    ]
    # One retry: a transient provider error here doesn't fail the build, it
    # quietly ships Korean copy on an English store — worth a second attempt.
    for attempt in (1, 2):
        try:
            reply = asyncio.run(
                client.complete(messages, [], options=CompletionOptions(temperature=0.0))
            )
        except Exception:
            continue
        parsed = _parse(reply.content or "", len(items))
        if parsed is not None:
            return parsed
    return items
