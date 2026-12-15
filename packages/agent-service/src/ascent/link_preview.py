"""One link a brand pasted in chat → what a creator form can show for it.

This is deliberately not the store scraper. It makes a single request, reads the
Open Graph tags the page already prints for social cards, and gives up the moment
anything looks off. A form that names the wrong product is worse than a form that
shows the bare link, so every failure path here ends at "link only" rather than a
guess — the brand can always supply a title in chat instead.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Optional
from urllib.parse import urlsplit
from urllib.request import urlopen

from .shopify_min import BOT_WALL, Opener, _meta, _open

# A brand is waiting on the reply, and several links may be pasted at once.
PREVIEW_TIMEOUT_S = 6
TITLE_MAX = 120

# What a shop prints when the page has nothing to describe. A creator reading
# "Not Found" on a signup form learns less than they would from the URL.
_JUNK_TITLE = re.compile(
    r"^\s*(?:404|403|error)\b|\b(?:not found|page not found|access denied|forbidden"
    r"|just a moment|are you a robot)\b",
    re.I,
)


@dataclass
class LinkPreview:
    """`title is None` means: render the bare link."""

    url: str
    title: Optional[str] = None
    image: Optional[str] = None
    price: Optional[str] = None

    def as_dict(self) -> dict[str, Optional[str]]:
        return {"url": self.url, "title": self.title, "image": self.image, "price": self.price}


def _host(url: str) -> str:
    return urlsplit(url).netloc.lower().removeprefix("www.")


def _usable_title(raw: str, url: str) -> Optional[str]:
    title = re.sub(r"\s+", " ", raw).strip()
    if not title or _JUNK_TITLE.search(title):
        return None
    # A page that puts its whole description in og:title, or just repeats its own
    # domain, has not told us a product name.
    if len(title) > TITLE_MAX or title.lower().removeprefix("www.") == _host(url):
        return None
    return title


def _price(html: str) -> Optional[str]:
    amount = _meta(html, "product:price:amount").replace(",", "").strip()
    if not re.fullmatch(r"\d+(?:\.\d+)?", amount) or float(amount) <= 0:
        return None
    currency = _meta(html, "product:price:currency").strip().upper()
    return f"{amount} {currency}" if currency else amount


def _image(html: str) -> Optional[str]:
    image = _meta(html, "og:image").strip()
    if image.startswith("//"):
        image = f"https:{image}"
    return image if image.startswith(("http://", "https://")) else None


def preview_link(url: str, *, opener: Optional[Opener] = None) -> LinkPreview:
    """Never raises. An unreachable or unreadable page comes back link-only."""
    url = url.strip()
    if not url:
        raise ValueError("url is required")
    try:
        status, raw = _open(
            url,
            opener=opener or urlopen,
            accept="text/html,application/xhtml+xml",
            timeout=PREVIEW_TIMEOUT_S,
        )
    except Exception:  # noqa: BLE001 - a dead link still belongs on the form
        return LinkPreview(url=url)
    if status >= 400 or not raw:
        return LinkPreview(url=url)

    html = raw.decode("utf-8", errors="replace")
    # A bot wall answers 200 with its own og:title, which is not the product.
    if BOT_WALL.search(html[:20_000]):
        return LinkPreview(url=url)

    title = _usable_title(_meta(html, "og:title") or _meta(html, "twitter:title"), url)
    if title is None:
        return LinkPreview(url=url)
    return LinkPreview(url=url, title=title, image=_image(html), price=_price(html))
