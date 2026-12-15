"""Can we build a store out of this URL? Answer before spending 40 seconds on it.

The scraper already knows how to read a catalog, so this reuses it and stops at
the first honest verdict. Two rules keep it fast enough to run on every keystroke
of a paste: no LLM (no translation, no vision) and no writes anywhere.

    cd packages/agent-service
    .venv/bin/python -m ascent.store.probe https://bord.co.kr --limit 6
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import datetime, timezone
from typing import Any, Optional
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse
from urllib.request import urlopen

from ..shopify_min import (
    Opener,
    Product,
    _open,
    _plain_text,
    brand_name,
    fetch_html,
    has_cjk,
    scrape_brand,
    tagline_from_html,
)

# Matches the builder's MAX_LIMIT: a product shown here must be buildable.
PROBE_LIMIT = 20
# Params that identify a campaign, not a page.
_JUNK_PARAMS = re.compile(r"^(utm_|fbclid|gclid|ttclid|msclkid|yclid|_ga|ref$)", re.I)
# What a bot wall says when it returns 200 instead of 403.
_WALL = re.compile(
    r"just a moment|attention required|checking your browser|cf-browser-verification"
    r"|are you a (human|robot)|access denied|enable javascript and cookies"
    # Cafe24 fronts its own challenge with Cloudflare Turnstile and answers 200.
    r"|access temporarily restricted|challenges\.cloudflare\.com/turnstile|/\.well-known/cc-challenge",
    re.I,
)
_BLOCKED_STATUS = {401, 403, 406, 429}


class BadUrl(ValueError):
    """The string isn't a URL we can fetch."""


def normalize_url(raw: str) -> str:
    """A fetchable URL, or ``BadUrl``.

    Operators paste from address bars and chat, so the input arrives with
    whitespace, a missing scheme, or a campaign tail. The path is kept: a brand
    that hands over its collection page means that page.
    """
    text = (raw or "").strip().strip("<>").strip()
    if not text:
        raise BadUrl("URL이 비어 있습니다")
    if not re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*://", text):
        text = f"https://{text}"
    parsed = urlparse(text)
    if parsed.scheme not in ("http", "https"):
        raise BadUrl("http 또는 https 주소만 됩니다")
    if not parsed.hostname or "." not in parsed.hostname:
        raise BadUrl("호스트가 없는 주소입니다")
    query = urlencode([(k, v) for k, v in parse_qsl(parsed.query) if not _JUNK_PARAMS.match(k)])
    return urlunparse((parsed.scheme, parsed.netloc, parsed.path or "/", "", query, ""))


def _price_value(price: str | None) -> float:
    digits = re.sub(r"[^0-9.]", "", (price or "").replace(",", ""))
    try:
        return float(digits) if digits else 0.0
    except ValueError:
        return 0.0


def _platform(html: str, host: str, source: str | None) -> str:
    lowered = html.lower()
    if "cafe24" in lowered or host.endswith("cafe24.com"):
        return "cafe24"
    if "cdn.shopify.com" in lowered or "shopify" in lowered or source == "shopify_json":
        return "shopify"
    if source == "jsonld":
        return "jsonld"
    return "unknown"


def _verdict(
    *,
    url: str,
    ok: bool,
    reason: Optional[str] = None,
    detail: str = "",
    platform: str = "unknown",
    source: Optional[str] = None,
    english_url: Optional[str] = None,
    brand: Optional[str] = None,
    currency: Optional[str] = None,
    language: Optional[str] = None,
    products: Optional[list[Product]] = None,
) -> dict[str, Any]:
    found = products or []
    payload: dict[str, Any] = {
        "ok": ok,
        "url": url,
        "host": (urlparse(url).hostname or "") if url else "",
        "platform": platform,
        "source": source,
        "englishUrl": english_url,
        "brandName": brand,
        "currency": currency,
        "language": language,
        "productsFound": len(found),
        "sample": [
            {
                # The probe never translates, so this is the source handle — the
                # one the scrape reports back as `sourceHandle`. It is how a pick
                # made here survives the rename translation does to `handle`.
                "handle": p.handle,
                "title": p.title,
                "price": p.price or None,
                "image": p.image_urls[0] if p.image_urls else None,
            }
            for p in found
        ],
        "checkedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }
    if reason:
        payload["reason"] = reason
    if detail:
        payload["detail"] = detail
    return payload


def probe(raw_url: str, *, limit: int = PROBE_LIMIT, opener: Opener | None = None) -> dict[str, Any]:
    """A ``StoreProbe`` for ``raw_url``. Never raises for a bad site."""
    opener = opener or urlopen
    try:
        url = normalize_url(raw_url)
    except BadUrl as exc:
        return _verdict(url=(raw_url or "").strip(), ok=False, reason="bad_url", detail=str(exc))

    try:
        status, raw = _open(url, opener=opener, accept="text/html")
    except RuntimeError as exc:
        return _verdict(url=url, ok=False, reason="unreachable", detail=str(exc))
    html = raw.decode("utf-8", errors="replace") if raw else ""
    if status in _BLOCKED_STATUS:
        return _verdict(url=url, ok=False, reason="blocked", detail=f"HTTP {status}")
    if status >= 400:
        return _verdict(url=url, ok=False, reason="unreachable", detail=f"HTTP {status}")
    if _WALL.search(html[:4000]):
        return _verdict(url=url, ok=False, reason="blocked", detail="봇 차단 페이지")

    try:
        entry, switched, source, products = scrape_brand(url, limit=limit, opener=opener)
    except RuntimeError as exc:
        message = str(exc)
        blocked = re.search(r"HTTP (?:401|403|406|429)", message)
        return _verdict(
            url=url,
            ok=False,
            reason="blocked" if blocked else "not_a_shop",
            detail=message,
            platform=_platform(html, urlparse(url).hostname or "", None),
        )
    except ValueError as exc:  # limit < 1
        return _verdict(url=url, ok=False, reason="bad_url", detail=str(exc))

    host = urlparse(entry).hostname or ""
    if switched:
        try:
            html = fetch_html(entry, opener=opener)
        except RuntimeError:
            pass

    platform = _platform(html, host, source)
    brand = brand_name(url, products)
    currency = next((p.currency for p in products if p.currency), "") or None
    copy = " ".join([tagline_from_html(html), *(p.title for p in products)])
    copy += " " + " ".join(_plain_text(p.body_html) for p in products)
    language = "cjk" if has_cjk(copy) else "en"
    priced = [p for p in products if _price_value(p.price) > 0]
    if not priced:
        return _verdict(
            url=url,
            ok=False,
            reason="no_price",
            detail=f"상품 {len(products)}개를 찾았는데 가격이 비어 있습니다",
            platform=platform,
            source=source,
            english_url=entry if switched else None,
            brand=brand,
            currency=currency,
            language=language,
            products=products,
        )
    return _verdict(
        url=url,
        ok=True,
        platform=platform,
        source=source,
        english_url=entry if switched else None,
        brand=brand,
        currency=currency,
        language=language,
        products=products,
    )


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Is this brand URL buildable into a store?")
    parser.add_argument("url")
    parser.add_argument("--limit", type=int, default=PROBE_LIMIT, help=f"Products to look for (default {PROBE_LIMIT})")
    parser.add_argument("--json", action="store_true", help="Kept for callers that ask for it; output is always JSON")
    args = parser.parse_args(argv)

    verdict = probe(args.url, limit=max(1, args.limit))
    print(json.dumps(verdict, ensure_ascii=False), flush=True)
    if not verdict["ok"]:
        print(f"{verdict.get('reason')}: {verdict.get('detail', '')}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
