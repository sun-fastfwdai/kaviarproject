"""What a Korean brand's product should cost on its US store.

An exchange rate answers a different question. ₩15,000 divided by 1,380 is
$10.87, which tells an American shopper nothing about whether this lip tint
belongs next to a $9 drugstore tint or a $24 one — and the brand's US margin has
to carry shipping, duties, and returns that its Korean price never did. So the
price comes from the US shelf: comparable products an American would buy
instead, at the same tier and size.

The model says what it anchored on, and that sentence ships with the store, so an
operator can disagree with a number instead of trusting it. With no API key or a
reply we can't read, this returns nothing and the caller prices some other way.
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import sys
from dataclasses import dataclass
from typing import Any, Sequence

_SYSTEM = """You price a Korean brand's products for its own direct-to-consumer store in the United States.

- Price for the US market, not by exchange rate. The Korean price says where the brand sits at home; US shelves decide what the product costs here.
- Anchor each price on what Americans pay for comparable products: the brands a US shopper would buy instead, at the same tier, size, and quality.
- A brand entering the US direct usually lands at or slightly above its home tier, because the price carries shipping, duties, and returns.
- Use the endings the category actually uses: whole dollars, or .99 / .50 where that is the norm. Never a number that reads as a conversion, like 10.87.
- `basis` is one sentence naming what you anchored on and the band you placed it in. Write it in Korean.
- Only list a comparable you are confident exists, with a price you are confident about. An empty list is better than an invented one.
- Never price above the tier the product belongs to just to raise margin."""

_USER = """Price each item for a US storefront.

Reply with JSON only, one entry per input, same `i` values:
{"items": [{"i": 0, "usd": 22, "basis": "...", "comparables": [{"brand": "...", "product": "...", "usd": 19}]}]}

"""


@dataclass(frozen=True)
class Item:
    """One product to price, as the store's own catalog knows it."""

    handle: str
    title: str
    description: str = ""
    source_price: str = ""
    source_currency: str = ""


@dataclass(frozen=True)
class Comparable:
    brand: str
    product: str
    usd: float


@dataclass(frozen=True)
class Priced:
    handle: str
    usd: float
    basis: str
    comparables: tuple[Comparable, ...]

    def as_json(self) -> dict[str, Any]:
        return {
            "handle": self.handle,
            "usd": self.usd,
            "basis": self.basis,
            "comparables": [
                {"brand": c.brand, "product": c.product, "usd": c.usd}
                for c in self.comparables
            ],
        }


def _amount(value: Any) -> float | None:
    """A price we are willing to put on a shelf, or nothing."""
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        n = float(value)
    elif isinstance(value, str):
        cleaned = re.sub(r"[^0-9.]", "", value)
        try:
            n = float(cleaned)
        except ValueError:
            return None
    else:
        return None
    if not (0 < n < 100_000):
        return None
    return round(n, 2)


def _comparables(value: Any) -> tuple[Comparable, ...]:
    if not isinstance(value, list):
        return ()
    out: list[Comparable] = []
    for entry in value[:4]:
        if not isinstance(entry, dict):
            continue
        usd = _amount(entry.get("usd"))
        brand = str(entry.get("brand") or "").strip()
        if usd is None or not brand:
            continue
        out.append(
            Comparable(brand=brand, product=str(entry.get("product") or "").strip(), usd=usd)
        )
    return tuple(out)


def _parse(reply: str, items: Sequence[Item]) -> list[Priced | None]:
    """Prices in input order. An entry we can't read comes back as None."""
    out: list[Priced | None] = [None] * len(items)
    text = (reply or "").strip()
    fenced = re.match(r"^```(?:json)?\s*(.*?)\s*```$", text, re.S)
    if fenced:
        text = fenced.group(1)
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        return out
    entries = data.get("items") if isinstance(data, dict) else data
    if not isinstance(entries, list):
        return out
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        try:
            index = int(entry.get("i"))
        except (TypeError, ValueError):
            continue
        if not 0 <= index < len(items):
            continue
        usd = _amount(entry.get("usd"))
        if usd is None:
            continue
        out[index] = Priced(
            handle=items[index].handle,
            usd=usd,
            basis=str(entry.get("basis") or "").strip(),
            comparables=_comparables(entry.get("comparables")),
        )
    return out


def price_for_us(
    items: Sequence[Item], *, brand: str = "", env: dict[str, str] | None = None
) -> list[Priced | None]:
    """A US price per item, positionally. All None when there is no model to ask."""
    entries = list(items)
    if not entries:
        return []
    environ = env if env is not None else dict(os.environ)
    # Same client the translation step builds: one place decides which model and
    # key a store build uses.
    from ..translate import _client

    try:
        client = _client(environ)
    except Exception:
        return [None] * len(entries)

    from ..agent.llm import CompletionOptions

    payload = json.dumps(
        {
            "brand": brand,
            "market": "United States",
            "items": [
                {
                    "i": i,
                    "title": item.title,
                    "description": item.description[:600],
                    "home_price": item.source_price,
                    "home_currency": (item.source_currency or "").upper(),
                }
                for i, item in enumerate(entries)
            ],
        },
        ensure_ascii=False,
    )
    messages = [
        {"role": "system", "content": _SYSTEM},
        {"role": "user", "content": _USER + payload},
    ]
    try:
        reply = asyncio.run(
            client.complete(messages, [], options=CompletionOptions(temperature=0.2))
        )
    except Exception:
        return [None] * len(entries)
    return _parse(reply.content or "", entries)


def _items(raw: Any) -> list[Item]:
    if not isinstance(raw, list):
        return []
    out: list[Item] = []
    for entry in raw:
        if not isinstance(entry, dict):
            continue
        title = str(entry.get("title") or "").strip()
        if not title:
            continue
        out.append(
            Item(
                handle=str(entry.get("handle") or "").strip(),
                title=title,
                description=str(entry.get("description") or ""),
                source_price=str(entry.get("sourcePrice") or entry.get("source_price") or ""),
                source_currency=str(
                    entry.get("sourceCurrency") or entry.get("source_currency") or ""
                ),
            )
        )
    return out


def main(argv: list[str] | None = None) -> int:
    """Read one JSON request on stdin, stream NDJSON out.

    In: `{"brand": "Dinto", "products": [{"handle", "title", "description",
    "sourcePrice", "sourceCurrency"}]}`. Out: a `pricing` line so a UI can say
    what is happening, then one `priced` line with everything we could price.
    """
    del argv

    def emit(event: str, **fields: object) -> None:
        print(json.dumps({"event": event, **fields}, ensure_ascii=False), flush=True)

    try:
        request = json.load(sys.stdin)
    except (json.JSONDecodeError, ValueError) as exc:
        emit("error", message=f"unreadable request: {exc}")
        return 1
    if not isinstance(request, dict):
        emit("error", message="request must be a JSON object")
        return 1

    items = _items(request.get("products"))
    brand = str(request.get("brand") or "").strip()
    emit("pricing", count=len(items))
    if not items:
        emit("priced", products=[])
        return 0

    priced = price_for_us(items, brand=brand)
    emit("priced", products=[p.as_json() for p in priced if p is not None])
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
