"""Reading the brand's own pages — the only primary source in the brief.

Everything else in a run is somebody's opinion about the brand; this module is
the brand's own words, which is why the prices, the claims and the tone have to
come from here rather than from search snippets.

Two behaviours earn their complexity:

* **Jina fallback.** Korean beauty and food shops sit behind WAFs that 403 a
  plain client (oliveyoung.co.kr, anua.kr). A failed direct GET retries once
  through the public reader, which renders the page in a real browser. Same
  shape either way, so callers never branch on it.
* **Following a few internal links.** A landing page sells a mood; the price,
  the ingredient list and the claims live on the PDP, the About page and the
  reviews. :func:`fetch_brand` follows up to three scored internal links, which
  is the difference between "clean beauty brand" and "$33, 60 mL, 나이아신아마이드
  10%, '미백' 표기".

Stdlib parsing (``html.parser``) and httpx for transport, so tests inject an
``httpx.MockTransport`` and never touch the network.
"""

from __future__ import annotations

import asyncio
import logging
import re
from dataclasses import dataclass, field
from html.parser import HTMLParser
from typing import Any, Optional
from urllib.parse import urljoin, urlparse

__all__ = [
    "BrandPages",
    "FetchFailed",
    "MAX_FOLLOWED_PAGES",
    "Page",
    "PAGE_TEXT_LIMIT",
    "brand_guess_from_url",
    "fetch_brand",
    "fetch_page",
]

logger = logging.getLogger("ascent.research.brand")

PAGE_TEXT_LIMIT = 8_000
#: Everything the LLM gets from the site, across all pages.
BRAND_TEXT_LIMIT = 24_000
FETCH_TIMEOUT_S = 12.0
#: The reader renders JS-heavy shops in a real browser; slow ones take 20s+.
READER_TIMEOUT_S = 60.0
READER_PREFIX = "https://r.jina.ai/"
#: Internal pages followed after the landing page.
MAX_FOLLOWED_PAGES = 3

_USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/120.0 Safari/537.36"
)
_SKIP_TAGS = {"script", "style", "noscript", "template", "svg"}
_BLOCK_TAGS = {
    "p", "div", "section", "article", "li", "br", "tr",
    "h1", "h2", "h3", "h4", "h5", "h6",
}

#: Path fragments worth a second request, best first. A PDP gives the price and
#: the claim; About gives the story; ingredients decide the product class.
_LINK_SCORES: tuple[tuple[str, int], ...] = (
    ("/products/", 10),
    ("/product/", 10),
    ("/goods", 9),
    ("/ingredient", 8),
    ("/about", 7),
    ("/story", 6),
    ("/review", 6),
    ("/collections/", 5),
    ("/shop", 4),
    ("/faq", 3),
    ("/pages/", 3),
)
#: Never worth a fetch: legal boilerplate, accounts, carts, feeds.
_LINK_SKIP = re.compile(
    r"(login|signin|signup|join|cart|checkout|order|mypage|account|wishlist|"
    r"privacy|terms|policy|refund|shipping-policy|sitemap|rss|\.(jpg|jpeg|png|"
    r"gif|webp|svg|pdf|zip|mp4|css|js)$)",
    re.IGNORECASE,
)


class FetchFailed(RuntimeError):
    """The site could not be read. ``reason`` is safe to show a model or user."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


@dataclass
class Page:
    """One fetched page."""

    url: str
    text: str
    title: str = ""
    description: str = ""
    site_name: str = ""
    #: Absolute same-host links, in document order.
    links: list[str] = field(default_factory=list)
    #: Off-site Instagram, TikTok, YouTube and Amazon links. The brief's
    #: presence section starts from these; same-host filtering used to drop them.
    social_links: list[str] = field(default_factory=list)
    #: True when the direct GET failed and the reader proxy answered instead.
    via_reader: bool = False


@dataclass
class BrandPages:
    """Everything read from one brand's site."""

    url: str
    name_guess: str
    pages: list[Page] = field(default_factory=list)
    #: Pages that were attempted and failed — kept so a brief can say so.
    failures: list[str] = field(default_factory=list)

    @property
    def root(self) -> Page | None:
        return self.pages[0] if self.pages else None

    def urls(self) -> list[str]:
        return [p.url for p in self.pages]

    def social_links(self) -> list[str]:
        """Off-site channel links across every page read, first seen first."""
        seen: dict[str, None] = {}
        for page in self.pages:
            for link in page.social_links:
                seen.setdefault(link, None)
        return list(seen)

    def combined_text(self, limit: int = BRAND_TEXT_LIMIT) -> str:
        """All page text, each block labelled with its URL so the model can cite it."""
        blocks: list[str] = []
        for page in self.pages:
            head = f"--- {page.url}"
            if page.title:
                head += f" · {page.title}"
            blocks.append(f"{head}\n{page.text}")
        return "\n\n".join(blocks)[:limit]


def brand_guess_from_url(url: str) -> str:
    """``melixir.com`` → ``Melixir``. A guess, replaced by whatever the site says."""
    try:
        host = (urlparse(_absolute(url)).hostname or "").replace("www.", "", 1)
    except ValueError:
        return ""
    base = host.split(".")[0]
    return base[:1].upper() + base[1:] if base else ""


# ---------------------------------------------------------------------------
# Parsing
# ---------------------------------------------------------------------------


class _PageParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.chunks: list[str] = []
        self.hrefs: list[str] = []
        self.title = ""
        self.description = ""
        self.site_name = ""
        self._skip_depth = 0
        self._in_title = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in _SKIP_TAGS:
            self._skip_depth += 1
            return
        if tag == "title":
            self._in_title = True
        elif tag == "a":
            href = dict(attrs).get("href")
            if href:
                self.hrefs.append(href.strip())
        elif tag == "meta":
            a = dict(attrs)
            content = (a.get("content") or "").strip()
            if not content:
                return
            if a.get("name") == "description" and not self.description:
                self.description = content
            if a.get("property") == "og:description" and not self.description:
                self.description = content
            if a.get("property") == "og:site_name" and not self.site_name:
                self.site_name = content
        if tag in _BLOCK_TAGS:
            self.chunks.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag in _SKIP_TAGS:
            self._skip_depth = max(0, self._skip_depth - 1)
        if tag == "title":
            self._in_title = False
        if tag in _BLOCK_TAGS:
            self.chunks.append("\n")

    def handle_data(self, data: str) -> None:
        if self._skip_depth:
            return
        if self._in_title:
            self.title += data
        elif data.strip():
            self.chunks.append(data)


def _clean_text(chunks: list[str], limit: int = PAGE_TEXT_LIMIT) -> str:
    text = "".join(chunks)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r" ?\n ?", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()[:limit]


def _absolute(url: str) -> str:
    url = (url or "").strip()
    return url if re.match(r"^https?://", url) else f"https://{url}"


#: Hosts a brand's own footer uses to point at a channel. ``amazon.`` covers
#: amazon.com and the country stores (amazon.co.kr) without matching a page
#: that merely mentions the word.
_PRESENCE_HOSTS = ("instagram.com", "tiktok.com", "youtube.com")


def _is_presence_url(url: str) -> bool:
    """Whether ``url`` is an Instagram, TikTok, YouTube or Amazon page."""
    try:
        host = (urlparse(url).hostname or "").lower().removeprefix("www.")
    except ValueError:
        return False
    if not host:
        return False
    if any(host == name or host.endswith("." + name) for name in _PRESENCE_HOSTS):
        return True
    return "amazon." in host


def _same_host(candidate: str, base: str) -> bool:
    try:
        a = (urlparse(candidate).hostname or "").replace("www.", "", 1)
        b = (urlparse(base).hostname or "").replace("www.", "", 1)
    except ValueError:
        return False
    return bool(a) and a == b


def _parse(url: str, html: str) -> Page:
    parser = _PageParser()
    try:
        parser.feed(html)
        parser.close()
    except Exception as exc:  # noqa: BLE001 - malformed HTML must not crash a run
        raise FetchFailed(f"unreadable HTML: {exc}") from exc

    text = _clean_text(parser.chunks)
    if not text and not parser.title:
        raise FetchFailed("page contained no readable text")

    links: list[str] = []
    social: list[str] = []
    for href in parser.hrefs:
        if href.startswith(("#", "mailto:", "tel:", "javascript:")):
            continue
        absolute = urljoin(url, href).split("#")[0]
        if _same_host(absolute, url):
            if absolute not in links:
                links.append(absolute)
        elif _is_presence_url(absolute) and absolute not in social:
            social.append(absolute)
    return Page(
        url=url,
        text=text,
        title=parser.title.strip(),
        description=parser.description,
        site_name=parser.site_name,
        links=links,
        social_links=social,
    )


def _parse_reader(url: str, raw: str) -> Page:
    """The reader answers ``Title: …\\nURL Source: …\\nMarkdown Content:\\n<body>``."""
    head, marker, body = raw.partition("Markdown Content:")
    if not marker:
        raise FetchFailed("unexpected reader response")
    match = re.search(r"^Title:\s*(.+)$", head, flags=re.M)
    title = match.group(1).strip() if match else ""
    found = [u.split("#")[0] for u in re.findall(r"\]\((https?://[^)\s]+)\)", body)]
    body = re.sub(r"!\[[^\]]*\]\([^)]*\)", " ", body)  # drop image markdown
    body = re.sub(r"\[([^\]]*)\]\(([^)]*)\)", r"\1", body)  # links -> label
    text = _clean_text([body])
    if not text and not title:
        raise FetchFailed("reader returned no readable text")
    links: list[str] = []
    social: list[str] = []
    for link in found:
        if _same_host(link, url):
            if link not in links:
                links.append(link)
        elif _is_presence_url(link) and link not in social:
            social.append(link)
    return Page(
        url=url, text=text, title=title, links=links, social_links=social, via_reader=True
    )


# ---------------------------------------------------------------------------
# Fetching
# ---------------------------------------------------------------------------


async def fetch_page(url: str, *, transport: Any = None) -> Page:
    """GET one page, falling back to the reader proxy once.

    Raises :class:`FetchFailed` when both attempts fail; the direct error is
    reported, because "403" tells the operator more than "reader timeout".
    """
    import httpx

    target = _absolute(url)
    if urlparse(target).scheme not in ("http", "https") or not urlparse(target).hostname:
        raise FetchFailed("URL must start with http:// or https://")

    try:
        return await _fetch_direct(target, transport=transport)
    except FetchFailed as direct_err:
        try:
            return await _fetch_via_reader(target, transport=transport)
        except Exception:  # noqa: BLE001 - the fallback is best-effort
            raise direct_err from None
    except (httpx.HTTPError, OSError) as exc:
        try:
            return await _fetch_via_reader(target, transport=transport)
        except Exception:  # noqa: BLE001
            raise FetchFailed(f"fetch error: {exc}") from exc


async def _fetch_direct(url: str, *, transport: Any = None) -> Page:
    import httpx

    async with httpx.AsyncClient(
        timeout=FETCH_TIMEOUT_S,
        follow_redirects=True,
        headers={"user-agent": _USER_AGENT, "accept": "text/html"},
        transport=transport,
    ) as client:
        resp = await client.get(url)
    if resp.status_code >= 400:
        raise FetchFailed(f"HTTP {resp.status_code}")
    return _parse(url, resp.text)


async def _fetch_via_reader(url: str, *, transport: Any = None) -> Page:
    import httpx

    # NB: the reader 403s spoofed browser UAs from non-browser clients, so this
    # request is honest about what it is.
    async with httpx.AsyncClient(
        timeout=READER_TIMEOUT_S,
        follow_redirects=True,
        headers={"user-agent": "AscentBot/1.0", "accept": "text/plain"},
        transport=transport,
    ) as client:
        resp = await client.get(READER_PREFIX + url)
    if resp.status_code >= 400:
        raise FetchFailed(f"reader HTTP {resp.status_code}")
    return _parse_reader(url, resp.text)


def _score(link: str) -> int:
    path = (urlparse(link).path or "/").lower()
    if _LINK_SKIP.search(path):
        return -1
    best = 0
    for fragment, score in _LINK_SCORES:
        if fragment in path:
            best = max(best, score)
    # Prefer shallow pages when scores tie: /about beats /about/team/history.
    return best - path.count("/") if best else 0


def pick_links(page: Page, *, limit: int = MAX_FOLLOWED_PAGES) -> list[str]:
    """The internal pages most likely to carry price, claims and ingredients."""
    scored = [(link, _score(link)) for link in page.links if link != page.url]
    ranked = sorted(
        (item for item in scored if item[1] > 0),
        key=lambda item: item[1],
        reverse=True,
    )
    picked: list[str] = []
    seen_kinds: set[str] = set()
    for link, _ in ranked:
        # One page per kind — three PDPs say the same thing three times.
        kind = next((f for f, _s in _LINK_SCORES if f in (urlparse(link).path or "").lower()), "")
        if kind in seen_kinds:
            continue
        seen_kinds.add(kind)
        picked.append(link)
        if len(picked) >= limit:
            break
    return picked


async def fetch_brand(
    url: str,
    *,
    max_pages: int = MAX_FOLLOWED_PAGES,
    transport: Any = None,
) -> BrandPages:
    """Read the landing page, then up to ``max_pages`` scored internal pages.

    The landing page is required: without it there is no primary source and the
    brief would be search snippets about a brand nobody read. Followed pages are
    best-effort and fetched concurrently — a 404 on a PDP is recorded in
    ``failures`` and the run continues.
    """
    target = _absolute(url)
    root = await fetch_page(target, transport=transport)
    result = BrandPages(url=target, name_guess=root.site_name or brand_guess_from_url(target))
    result.pages.append(root)

    candidates = pick_links(root, limit=max_pages) if max_pages > 0 else []
    if not candidates:
        return result

    fetched = await asyncio.gather(
        *(fetch_page(link, transport=transport) for link in candidates),
        return_exceptions=True,
    )
    for link, outcome in zip(candidates, fetched):
        if isinstance(outcome, Page):
            result.pages.append(outcome)
        else:
            reason = getattr(outcome, "reason", None) or type(outcome).__name__
            result.failures.append(f"{link} — {reason}")
            logger.info("[research] skipped %s (%s)", link, reason)
    return result
