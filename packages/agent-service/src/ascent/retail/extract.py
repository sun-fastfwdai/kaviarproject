"""Pull public contacts, Instagram, brands, and prices from crawled HTML."""

from __future__ import annotations

import re
from typing import Any, Iterable
from urllib.parse import unquote, urlparse

from bs4 import BeautifulSoup

EMAIL_RE = re.compile(r"\b[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}\b", re.I)
INSTAGRAM_RE = re.compile(
    r"(?:https?://)?(?:www\.)?instagram\.com/([A-Za-z0-9._]{2,30})/?",
    re.I,
)
PRICE_RE = re.compile(r"\$\s*(\d{1,4}(?:\.\d{2})?)")
BUYER_HINT = re.compile(r"buyer|vendor|wholesale|brand\s*submission|stockist|partnership", re.I)
SKIP_EMAIL = re.compile(
    r"(noreply|no-reply|donotreply|privacy|legal|abuse|webmaster|example\.com|sentry\.io|wixpress|schema\.org)",
    re.I,
)
SKIP_IG = frozenset({"p", "reel", "reels", "stories", "explore", "accounts", "about", "legal", "directory"})

KBEAUTY_BRANDS = (
    "Anua", "Torriden", "COSRX", "Beauty of Joseon", "Round Lab", "Innisfree",
    "Laneige", "Sulwhasoo", "Some By Mi", "Isntree", "Pyunkang Yul", "Klairs",
    "I'm From", "Mixsoon", "Skin1004", "Medicube", "Numbuzin", "Axis-Y",
    "Purito", "Heimish", "Banila Co", "Etude", "Missha", "TonyMoly", "Holika Holika",
    "Dr. Jart", "Dr Jart", "Glow Recipe", "Peach & Lily", "Then I Met You",
    "Krave Beauty", "Benton", "Neogen", "Cosrx", "iUNIK", "Haruharu",
)

CATEGORY_HINTS: list[tuple[str, re.Pattern[str]]] = [
    ("skincare", re.compile(r"\b(skincare|skin care|serum|moisturizer|sunscreen|cleanser|toner)\b", re.I)),
    ("makeup", re.compile(r"\b(makeup|mascara|foundation|lipstick|concealer)\b", re.I)),
    ("hair", re.compile(r"\b(haircare|hair care|shampoo|conditioner)\b", re.I)),
    ("fragrance", re.compile(r"\b(perfume|fragrance|cologne)\b", re.I)),
    ("kbeauty", re.compile(r"\b(k-?beauty|korean beauty|korean skincare)\b", re.I)),
]


def _clean_email(value: str) -> str | None:
    email = unquote(value).strip().strip(".,;:()[]<>\"'").lower()
    if not EMAIL_RE.fullmatch(email) or SKIP_EMAIL.search(email):
        return None
    if email.endswith((".png", ".jpg", ".gif", ".webp", ".svg")):
        return None
    return email


def extract_emails(text: str) -> list[str]:
    found: list[str] = []
    for match in EMAIL_RE.findall(text or ""):
        email = _clean_email(match)
        if email and email not in found:
            found.append(email)
    return found


def extract_instagram(text: str) -> str | None:
    for match in INSTAGRAM_RE.finditer(text or ""):
        handle = match.group(1).strip(".").lower()
        if handle and handle not in SKIP_IG:
            return handle
    return None


def extract_brands(text: str) -> list[str]:
    blob = text or ""
    found: list[str] = []
    for brand in KBEAUTY_BRANDS:
        if re.search(rf"\b{re.escape(brand)}\b", blob, re.I) and brand not in found:
            found.append(brand)
    return found


def extract_prices(text: str) -> tuple[float | None, float | None]:
    values = [float(item) for item in PRICE_RE.findall(text or "") if 1 <= float(item) <= 500]
    if not values:
        return None, None
    return min(values), max(values)


def extract_categories(text: str) -> list[str]:
    return [name for name, pattern in CATEGORY_HINTS if pattern.search(text or "")]


def visible_text(html: str) -> str:
    soup = BeautifulSoup(html or "", "html.parser")
    for tag in soup(["script", "style", "noscript"]):
        tag.decompose()
    return " ".join(soup.get_text(" ", strip=True).split())


def extract_from_html(html: str, url: str = "") -> dict[str, Any]:
    soup = BeautifulSoup(html or "", "html.parser")
    mailtos = []
    hrefs = []
    for tag in soup.find_all("a", href=True):
        href = str(tag.get("href") or "")
        hrefs.append(href)
        if href.lower().startswith("mailto:"):
            mailtos.append(href.split(":", 1)[1])
    text = visible_text(html)
    blob = " ".join([text, " ".join(hrefs), url])
    emails = extract_emails(" ".join(mailtos) + " " + blob)
    buyer = [email for email in emails if BUYER_HINT.search(email) or BUYER_HINT.search(text[:2000])]
    if not buyer:
        buyer = [email for email in emails if BUYER_HINT.search(email)]
    price_min, price_max = extract_prices(text)
    return {
        "emails": emails,
        "buyer_emails": buyer,
        "instagram": extract_instagram(blob),
        "brands": extract_brands(text),
        "product_categories": extract_categories(text),
        "price_min": price_min,
        "price_max": price_max,
        "text": text[:12_000],
        "carries_kbeauty": bool(extract_brands(text) or re.search(r"\bk-?beauty|korean beauty\b", text, re.I)),
        "accepts_new_brands": bool(BUYER_HINT.search(text)),
    }


def merge_extracts(parts: Iterable[dict[str, Any]]) -> dict[str, Any]:
    emails: list[str] = []
    buyer: list[str] = []
    brands: list[str] = []
    categories: list[str] = []
    instagram = None
    price_min = None
    price_max = None
    texts: list[str] = []
    kbeauty = False
    vendors = False
    for part in parts:
        for email in part.get("emails") or []:
            if email not in emails:
                emails.append(email)
        for email in part.get("buyer_emails") or []:
            if email not in buyer:
                buyer.append(email)
        for brand in part.get("brands") or []:
            if brand not in brands:
                brands.append(brand)
        for category in part.get("product_categories") or []:
            if category not in categories:
                categories.append(category)
        instagram = instagram or part.get("instagram")
        lo, hi = part.get("price_min"), part.get("price_max")
        if lo is not None:
            price_min = lo if price_min is None else min(price_min, lo)
        if hi is not None:
            price_max = hi if price_max is None else max(price_max, hi)
        if part.get("text"):
            texts.append(str(part["text"]))
        kbeauty = kbeauty or bool(part.get("carries_kbeauty"))
        vendors = vendors or bool(part.get("accepts_new_brands"))
    return {
        "emails": emails,
        "buyer_emails": buyer,
        "instagram": instagram,
        "brands": brands,
        "product_categories": categories,
        "price_min": price_min,
        "price_max": price_max,
        "text": "\n".join(texts)[:16_000],
        "carries_kbeauty": kbeauty,
        "accepts_new_brands": vendors,
    }


def extract_from_pages(pages: Iterable[tuple[str, str]]) -> dict[str, Any]:
    return merge_extracts(extract_from_html(html, url) for url, html in pages)


def same_origin(base: str, href: str) -> str | None:
    try:
        root = urlparse(base)
        target = urlparse(href if "://" in href else f"{root.scheme}://{root.netloc}{href if href.startswith('/') else '/' + href}")
    except ValueError:
        return None
    if target.scheme not in {"http", "https"}:
        return None
    if (target.hostname or "").lower().removeprefix("www.") != (root.hostname or "").lower().removeprefix("www."):
        return None
    path = target.path or "/"
    return f"{target.scheme}://{target.netloc}{path}"
