"""Visit up to five public pages on a retailer site and extract contacts."""

from __future__ import annotations

import asyncio
import logging
from typing import Any
from urllib.parse import urljoin, urlparse
from urllib.robotparser import RobotFileParser

import httpx
from bs4 import BeautifulSoup

from .classify import classify_extract
from .extract import extract_from_pages, same_origin
from .filter import public_host
from .match import score_retailer
from .robots import USER_AGENT, url_is_public

logger = logging.getLogger("ascent.retail.crawl")

MAX_PAGES = 5
PAGE_PATHS = ("/", "/contact", "/about", "/vendors", "/brand-submissions")
NAV_HINTS = ("contact", "about", "vendor", "wholesale", "stockist", "brand", "submission")
TIMEOUT = 12.0
PAGE_GAP_S = 0.4
DOMAIN_GAP_S = 1.0


def seed_urls(website: str) -> list[str]:
    raw = website.strip()
    if "://" not in raw:
        raw = "https://" + raw
    parsed = urlparse(raw)
    host = public_host(parsed.hostname or "")
    if not host:
        return []
    origin = f"https://{host}"
    urls = [origin + "/"]
    for path in PAGE_PATHS[1:]:
        urls.append(origin + path)
    return urls


def extra_nav_urls(base: str, html: str) -> list[str]:
    soup = BeautifulSoup(html or "", "html.parser")
    found: list[str] = []
    for tag in soup.find_all("a", href=True):
        href = str(tag.get("href") or "")
        text = f"{tag.get_text(' ', strip=True)} {href}".lower()
        if not any(hint in text for hint in NAV_HINTS):
            continue
        absolute = same_origin(base, urljoin(base, href))
        if absolute and absolute not in found:
            found.append(absolute)
    return found


async def _get(client: httpx.AsyncClient, url: str) -> httpx.Response | None:
    current = url
    for _ in range(5):
        if not url_is_public(current):
            return None
        try:
            response = await client.get(current, follow_redirects=False)
        except httpx.HTTPError:
            return None
        if response.status_code in {301, 302, 303, 307, 308} and response.headers.get("location"):
            current = urljoin(current, response.headers["location"])
            continue
        return response
    return None


async def fetch_robots(client: httpx.AsyncClient, origin: str) -> RobotFileParser | None:
    robots_url = origin.rstrip("/") + "/robots.txt"
    response = await _get(client, robots_url)
    parser = RobotFileParser()
    parser.set_url(robots_url)
    if response is None:
        parser.parse([])
        return parser
    if response.status_code in {401, 403}:
        parser.parse(["User-agent: *", "Disallow: /"])
        return parser
    if response.status_code >= 400:
        parser.parse([])
        return parser
    parser.parse(response.text.splitlines())
    return parser


def _html_ok(response: httpx.Response) -> bool:
    if response.status_code >= 400:
        return False
    content_type = (response.headers.get("content-type") or "").lower()
    return "html" in content_type or content_type == "" or content_type.startswith("text/")


async def crawl_website(website: str, name: str = "", city: str | None = None) -> dict[str, Any]:
    urls = seed_urls(website)
    if not urls:
        return {"crawl_status": "skipped", "crawl_error": "No public website.", "pages_crawled": 0}
    origin = urls[0]
    if not url_is_public(origin):
        return {"crawl_status": "blocked", "crawl_error": "Host is not a public website.", "pages_crawled": 0}

    headers = {"User-Agent": USER_AGENT, "Accept": "text/html,application/xhtml+xml"}
    pages: list[tuple[str, str]] = []
    blocked = False
    error = None
    async with httpx.AsyncClient(timeout=TIMEOUT, headers=headers) as client:
        robots = await fetch_robots(client, origin)
        queue = list(urls)
        seen: set[str] = set()
        while queue and len(pages) < MAX_PAGES:
            url = queue.pop(0)
            if url in seen:
                continue
            seen.add(url)
            if robots and not robots.can_fetch(USER_AGENT, url):
                blocked = True
                continue
            response = await _get(client, url)
            await asyncio.sleep(PAGE_GAP_S)
            if response is None:
                error = error or f"Could not open {url}"
                continue
            if response.status_code in {401, 403, 429}:
                blocked = True
                error = f"Blocked ({response.status_code})"
                continue
            if not _html_ok(response):
                continue
            html = response.text[:400_000]
            pages.append((str(response.url), html))
            if len(pages) == 1:
                for extra in extra_nav_urls(origin, html):
                    if extra not in seen and extra not in queue:
                        queue.append(extra)

    if not pages:
        status = "blocked" if blocked else "failed"
        return {"crawl_status": status, "crawl_error": error or "No permitted pages.", "pages_crawled": 0}

    extract = extract_from_pages(pages)
    classified = await classify_extract(extract, name=name, city=city)
    emails = list(classified.get("emails") or [])
    score, _why = score_retailer({**classified, "name": name, "emails": emails})
    return {
        "crawl_status": "crawled",
        "crawl_error": None,
        "pages_crawled": len(pages),
        "emails": emails,
        "buyer_emails": classified.get("buyer_emails") or [],
        "instagram": classified.get("instagram"),
        "brands": classified.get("brands") or [],
        "product_categories": classified.get("product_categories") or [],
        "price_min": classified.get("price_min"),
        "price_max": classified.get("price_max"),
        "carries_kbeauty": classified.get("carries_kbeauty"),
        "accepts_new_brands": classified.get("accepts_new_brands"),
        "match_score": score,
        "llm": classified.get("llm"),
    }


async def crawl_domain_pause() -> None:
    await asyncio.sleep(DOMAIN_GAP_S)
