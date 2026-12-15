"""Pick the image a storefront can open with.

A brand's homepage banner is the one image it made to be seen big, so it is what
the landing page should lead with. The trouble is that the same slot also holds
shop-theme sample art (another brand's products entirely) and banners with Korean
text burned in, which an English store cannot show. A URL cannot tell those
apart; only looking at the picture can.

Failure is not an error: with no key, no SDK, or a bad response the caller gets an
empty list and falls back to an image it already trusts.
"""

from __future__ import annotations

import asyncio
import json
import os
import re
from typing import Any, Sequence

_PROMPT = """You choose the hero image for an English-language online store for the brand "{brand}".

Reject an image if any of these is true:
- it carries text in Korean, Japanese, or Chinese
- it shows products that are not this brand's (shop-template sample art, stock photography)
- it is a logo, icon, button, badge, or screenshot of a web page rather than a photograph or a designed banner
- it is too plain or too cropped to open a page with

Rank what is left best first. The best hero is a wide, deliberately composed shot
of the brand's own products.

Reply with JSON only, no prose:
{{"keep": [0, 2], "notes": "one short line"}}

`keep` holds the 0-based index of each acceptable image, best first, and is empty
if none qualify. Image 0 is the first image below, then 1, and so on."""


def _parse(reply: str, count: int) -> list[int]:
    text = (reply or "").strip()
    fenced = re.match(r"^```(?:json)?\s*(.*?)\s*```$", text, re.S)
    if fenced:
        text = fenced.group(1)
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        return []
    keep = data.get("keep") if isinstance(data, dict) else data
    if not isinstance(keep, list):
        return []
    out: list[int] = []
    for entry in keep:
        try:
            index = int(entry)
        except (TypeError, ValueError):
            continue
        if 0 <= index < count and index not in out:
            out.append(index)
    return out


async def _ask_openai(
    model: str, key: str, prompt: str, urls: Sequence[str], timeout: float
) -> str:
    from openai import AsyncOpenAI

    content: list[dict[str, Any]] = [{"type": "text", "text": prompt}]
    for url in urls:
        content.append({"type": "image_url", "image_url": {"url": url}})
    client = AsyncOpenAI(api_key=key, timeout=timeout)
    resp = await client.chat.completions.create(
        model=model, messages=[{"role": "user", "content": content}]
    )
    return resp.choices[0].message.content or ""


async def _ask_anthropic(
    model: str, key: str, prompt: str, urls: Sequence[str], timeout: float
) -> str:
    from anthropic import AsyncAnthropic

    content: list[dict[str, Any]] = [{"type": "text", "text": prompt}]
    for url in urls:
        content.append({"type": "image", "source": {"type": "url", "url": url}})
    client = AsyncAnthropic(api_key=key, timeout=timeout)
    resp = await client.messages.create(
        model=model, max_tokens=512, messages=[{"role": "user", "content": content}]
    )
    return "".join(b.text for b in resp.content if getattr(b, "type", "") == "text")


def pick_hero_images(
    urls: Sequence[str],
    *,
    brand: str,
    limit: int = 2,
    env: dict[str, str] | None = None,
) -> list[str]:
    """The usable images among ``urls``, best first. Empty when it can't tell."""
    candidates = [u for u in urls if u]
    if not candidates:
        return []
    environ = env if env is not None else dict(os.environ)
    # Same provider choice as the text seam in `agent/llm.py`; the call is made
    # here because images go as URL blocks, which that text-only seam can't carry.
    provider = environ.get("AGENT_LLM_PROVIDER") or (
        "openai"
        if environ.get("OPENAI_API_KEY")
        else "anthropic"
        if environ.get("ANTHROPIC_API_KEY")
        else None
    )
    timeout = float(environ.get("AGENT_LLM_TIMEOUT_MS", "90000")) / 1000.0
    prompt = _PROMPT.format(brand=brand)
    override = environ.get("AGENT_LLM_MODEL") or ""
    try:
        if provider == "openai" and environ.get("OPENAI_API_KEY"):
            model = override if override.startswith(("gpt", "o")) else "gpt-4o-mini"
            reply = asyncio.run(
                _ask_openai(model, environ["OPENAI_API_KEY"], prompt, candidates, timeout)
            )
        elif provider == "anthropic" and environ.get("ANTHROPIC_API_KEY"):
            model = override if override.startswith("claude") else "claude-haiku-4-5-20251001"
            reply = asyncio.run(
                _ask_anthropic(model, environ["ANTHROPIC_API_KEY"], prompt, candidates, timeout)
            )
        else:
            return []
    except Exception:
        return []
    return [candidates[i] for i in _parse(reply, len(candidates))][:limit]
