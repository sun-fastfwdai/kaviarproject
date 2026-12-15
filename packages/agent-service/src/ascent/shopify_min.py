"""Brand URL in → create a *new* Shopify store for that brand → live products.

Not “add products to a store you already have”. Each run spawns a new
dev store under your Shopify Partner / Dev Dashboard org, then copies the
source catalog into it.

    cd packages/agent-service
    .venv/bin/python -m ascent.shopify_min https://www.allbirds.com --dry-run
    .venv/bin/python -m ascent.shopify_min https://www.allbirds.com

You cannot do this with zero Shopify account. Shopify does not let anyone
open a merchant store via a public API. The account you need is a
**Partner / Dev Dashboard org** (once). Then:

- ``SHOPIFY_ORGANIZATION_ID`` — from partners.shopify.com / Dev Dashboard URL
- Shopify CLI logged in: ``npm i -g @shopify/cli@latest`` then ``shopify auth login``

That is the whole setup: no app client id or secret. Everything goes through the
CLI, which creates the store (``shopify store create dev``), holds the store's
access token (``shopify store auth``) and runs the product mutations
(``shopify store execute``). Without the org id we stay in dry-run.

Writing products needs the app installed on that store and Shopify has no
install API, so a brand new store costs one browser approval. Later runs against
the same store reuse the stored token silently.

Scope limit: dev stores cannot take real payments, be transferred to a client,
or be converted to a live store (250 per org). A store that actually sells in
the US is a *client transfer store*, which Shopify only lets you create by hand
in the Dev Dashboard — there is no public API for it. So this gets you
"a new store for this brand, named and stocked", not "a live US shop".
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import struct
import subprocess
import sys
from dataclasses import dataclass, field
from html import unescape
from html.parser import HTMLParser
from pathlib import Path
from typing import Any, Callable, Optional
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, parse_qsl, quote, urlencode, urljoin, urlparse, urlsplit, urlunsplit
from urllib.request import Request, urlopen

USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/120.0 Safari/537.36"
)
FETCH_TIMEOUT_S = 20
DEFAULT_LIMIT = 5
# Store creation polls internally, and `store auth` waits on a human click.
CREATE_TIMEOUT_S = 360
_MYSHOPIFY = re.compile(r"[a-z0-9][a-z0-9\-]*\.myshopify\.com", re.I)
# Hostnames that say nothing about the brand, so vendor names win instead.
_GENERIC_HOSTS = {"shop", "store", "mall", "shopify", "www", "smartstore", "brand", "official"}
Opener = Callable[..., Any]
ShopifyRunner = Callable[[list[str]], tuple[int, str, str]]


@dataclass
class Product:
    title: str
    handle: str
    body_html: str = ""
    vendor: str = ""
    price: str = "0.00"
    currency: str = ""
    image_urls: list[str] = field(default_factory=list)
    source_url: str = ""


def origin_of(url: str) -> str:
    parsed = urlparse(url if re.match(r"^https?://", url) else f"https://{url}")
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError("URL must start with http:// or https://")
    return f"{parsed.scheme}://{parsed.hostname}"


def slugify(title: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")
    return slug[:80] or "product"


def english_handle(handle: str, source_title: str, english_title: str) -> str:
    """The handle to publish, once the title has been translated.

    A Korean title slugifies to whatever Latin characters happen to be in it —
    "블러글로이 립틴트 34종" becomes "34", "[1&1] 싱글 섀도우" becomes "1-1" — and that
    ends up in the product's URL. When the name we slugged was Korean, slug the
    English one instead; a handle from a real English title is left alone.
    """
    if not english_title:
        return handle
    if has_cjk(source_title) or handle == "product":
        return slugify(english_title)
    return handle


def _plain_text(html: str) -> str:
    text = re.sub(r"<[^>]+>", " ", html or "")
    text = unescape(text)
    return re.sub(r"\s+", " ", text).strip()


# Hiragana / katakana / CJK ideographs / Hangul.
_CJK = re.compile(r"[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]")


def has_cjk(text: str) -> bool:
    """Whether the copy needs translating before an English store can show it."""
    return bool(_CJK.search(text or ""))


def is_english(text: str) -> bool:
    """Latin copy, long enough to be worth showing as a description."""
    if not text or has_cjk(text):
        return False
    return len(re.findall(r"[A-Za-z]", text)) >= 8


def englishize(values: list[str]) -> list[str]:
    """Every entry in English, translating the ones that are not.

    Kay shops are English, and brands leave part of the catalog untranslated even
    on their own English storefront. One batch for the whole page: fewer calls,
    and the model sees the catalog as a set so wording stays consistent between
    products. Anything that comes back untranslated is left to the caller.
    """
    todo = [i for i, value in enumerate(values) if has_cjk(value)]
    if not todo:
        return values

    from .translate import translate_to_english

    out = list(values)
    for i, text in zip(todo, translate_to_english([values[i] for i in todo])):
        out[i] = text
    missed = sum(1 for i in todo if has_cjk(out[i]))
    if missed:
        print(
            f"no English for {missed}/{len(todo)} strings — is an LLM key set?",
            file=sys.stderr,
        )
    return out


def _fetchable(url: str) -> str:
    """http.client only accepts ASCII. Korean Cafe24 slugs have to be quoted."""
    parts = urlsplit(url)
    path = quote(parts.path, safe="/%")
    query = quote(parts.query, safe="=&%+")
    return urlunsplit((parts.scheme, parts.netloc, path, query, ""))


def _open(url: str, *, opener: Opener, accept: str, timeout: int = FETCH_TIMEOUT_S) -> tuple[int, bytes]:
    request = Request(_fetchable(url), headers={"User-Agent": USER_AGENT, "Accept": accept})
    try:
        with opener(request, timeout=timeout) as response:
            status = int(getattr(response, "status", 200) or 200)
            return status, response.read(2_000_000)
    except HTTPError as exc:
        return int(exc.code), exc.read(2_000_000) if exc.fp else b""
    except (URLError, TimeoutError, OSError) as exc:
        raise RuntimeError(f"fetch failed: {getattr(exc, 'reason', None) or exc}") from exc


def fetch_json(url: str, *, opener: Opener | None = None) -> Optional[Any]:
    opener = opener or urlopen
    status, raw = _open(url, opener=opener, accept="application/json")
    if status >= 400 or not raw:
        return None
    try:
        return json.loads(raw.decode("utf-8", errors="replace"))
    except json.JSONDecodeError:
        return None


# A challenge page answers 200 with a few KB of "prove you are human".
BOT_WALL = re.compile(
    r"just a moment|attention required|checking your browser|access temporarily restricted"
    r"|challenges\.cloudflare\.com/turnstile|/\.well-known/cc-challenge",
    re.I,
)


def _decode_html(raw: bytes) -> str:
    """Honor a declared charset. Makeshop still serves EUC-KR."""
    match = re.search(br"charset=[\"']?([\w-]+)", raw[:4096], re.I)
    encoding = match.group(1).decode("ascii", "ignore") if match else "utf-8"
    try:
        return raw.decode(encoding or "utf-8", errors="replace")
    except LookupError:
        return raw.decode("utf-8", errors="replace")


def fetch_html(url: str, *, opener: Opener | None = None) -> str:
    opener = opener or urlopen
    status, raw = _open(url, opener=opener, accept="text/html")
    if status >= 400:
        raise RuntimeError(f"HTTP {status} fetching {url}")
    return _decode_html(raw)


def products_from_shopify_json(payload: Any, *, limit: int, source_url: str) -> list[Product]:
    rows = payload.get("products") if isinstance(payload, dict) else None
    if not isinstance(rows, list):
        return []
    out: list[Product] = []
    for row in rows[:limit]:
        if not isinstance(row, dict):
            continue
        title = str(row.get("title") or "").strip()
        if not title:
            continue
        variants = row.get("variants") if isinstance(row.get("variants"), list) else []
        price = "0.00"
        if variants and isinstance(variants[0], dict) and variants[0].get("price") is not None:
            price = str(variants[0]["price"])
        images = row.get("images") if isinstance(row.get("images"), list) else []
        image_urls = [
            str(img.get("src"))
            for img in images
            if isinstance(img, dict) and img.get("src")
        ]
        handle = str(row.get("handle") or slugify(title))
        out.append(
            Product(
                title=title,
                handle=handle,
                body_html=str(row.get("body_html") or ""),
                vendor=str(row.get("vendor") or ""),
                price=price,
                image_urls=image_urls[:6],
                source_url=source_url,
            )
        )
    return out


class _JsonLdAndLinks(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.json_ld: list[str] = []
        self.links: list[str] = []
        self._in_ld = False
        self._ld_chunks: list[str] = []

    def handle_starttag(self, tag: str, attrs: list) -> None:
        a = dict(attrs)
        if tag == "script" and a.get("type", "").lower() == "application/ld+json":
            self._in_ld = True
            self._ld_chunks = []
        if tag == "a" and a.get("href"):
            self.links.append(a["href"])

    def handle_endtag(self, tag: str) -> None:
        if tag == "script" and self._in_ld:
            self.json_ld.append("".join(self._ld_chunks))
            self._in_ld = False
            self._ld_chunks = []

    def handle_data(self, data: str) -> None:
        if self._in_ld:
            self._ld_chunks.append(data)


def _walk_jsonld(node: Any) -> list[dict]:
    found: list[dict] = []
    if isinstance(node, list):
        for item in node:
            found.extend(_walk_jsonld(item))
        return found
    if not isinstance(node, dict):
        return found
    names = _type_names(node)
    if "productgroup" in names:
        # Cafe24 lists one product as a group of bundle variants. The group
        # name is the product; each variant is a quantity deal, not its own item.
        collapsed = _product_from_group(node)
        if collapsed:
            found.append(collapsed)
        else:
            found.extend(_walk_jsonld(node.get("hasVariant")))
    elif "product" in names:
        found.append(node)
    for key in ("@graph", "itemListElement", "mainEntity"):
        if key in node:
            found.extend(_walk_jsonld(node[key]))
    return found


def _type_names(node: dict) -> list[str]:
    types = node.get("@type")
    type_list = types if isinstance(types, list) else [types]
    return [str(t).lower() for t in type_list if t]


def _product_from_group(node: dict) -> Optional[dict]:
    """One product from a ProductGroup, priced at the group's low offer."""
    name = str(node.get("name") or "").strip()
    if not name:
        return None
    variants = node.get("hasVariant")
    variant = next((v for v in variants if isinstance(v, dict)), None) if isinstance(variants, list) else None
    offers = node.get("offers") if isinstance(node.get("offers"), dict) else {}
    price = offers.get("lowPrice")
    if price is None:
        price = offers.get("price")
    currency = offers.get("priceCurrency")
    if price is None and isinstance(variant, dict):
        variant_offers = variant.get("offers")
        if isinstance(variant_offers, list) and variant_offers:
            variant_offers = variant_offers[0]
        if isinstance(variant_offers, dict) and variant_offers.get("price") is not None:
            price = variant_offers.get("price")
            currency = currency or variant_offers.get("priceCurrency")
    if price is None:
        return None
    return {
        "@type": "Product",
        "name": name,
        "description": node.get("description") or (variant or {}).get("description") or "",
        "image": node.get("image") or (variant or {}).get("image"),
        "brand": node.get("brand") or (variant or {}).get("brand"),
        "offers": {"@type": "Offer", "price": price, "priceCurrency": currency or ""},
    }


def _image_urls(image: Any) -> list[str]:
    if isinstance(image, str) and image.startswith("http"):
        return [image]
    if isinstance(image, dict):
        url = str(image.get("url") or image.get("src") or "")
        return [url] if url.startswith("http") else []
    if isinstance(image, list):
        out: list[str] = []
        for item in image:
            out.extend(_image_urls(item))
        return out[:6]
    return []


def products_from_jsonld(html: str, *, limit: int, page_url: str) -> list[Product]:
    parser = _JsonLdAndLinks()
    try:
        parser.feed(html)
        parser.close()
    except Exception:  # noqa: BLE001 - malformed HTML is common
        return []
    nodes: list[dict] = []
    for blob in parser.json_ld:
        try:
            parsed = json.loads(blob)
        except json.JSONDecodeError:
            continue
        nodes.extend(_walk_jsonld(parsed))
    out: list[Product] = []
    seen: set[str] = set()
    for node in nodes:
        title = str(node.get("name") or "").strip()
        if not title:
            continue
        handle = slugify(title)
        # A Korean title slugs to "product", so every item on a Cafe24 shop would
        # collapse into the first one. The product number keeps them apart.
        if handle == "product":
            product_no = _cafe24_product_no(page_url)
            if product_no:
                handle = f"product-{product_no}"
        if handle in seen:
            continue
        seen.add(handle)
        offers = node.get("offers")
        if isinstance(offers, list) and offers:
            offers = offers[0]
        price = "0.00"
        currency = ""
        if isinstance(offers, dict):
            if offers.get("price") is not None:
                price = str(offers["price"])
            currency = str(offers.get("priceCurrency") or "").strip().lower()
        image_urls = _image_urls(node.get("image"))
        desc = str(node.get("description") or "")
        brand = node.get("brand")
        if isinstance(brand, dict):
            vendor = str(brand.get("name") or "")
        else:
            vendor = str(brand or "")
        out.append(
            Product(
                title=title,
                handle=handle,
                body_html=f"<p>{desc}</p>" if desc else "",
                vendor=vendor,
                price=price,
                currency=currency,
                image_urls=image_urls[:6],
                source_url=page_url,
            )
        )
        if len(out) >= limit:
            break
    return out


# Cafe24 pretty product URL, optionally under a language shop prefix:
# /product/<slug>/<no>/... or /shop2/product/<slug>/<no>/...
_CAFE24_PRODUCT_PATH = re.compile(r"^(?:/[^/]+)?/product/[^/]+/(\d+)(?:/|$)")
# Older Cafe24 skins link the product as /product/detail.html?product_no=<no>
# instead of the pretty path. The pretty URL still exists; the menu does not use it.
_CAFE24_DETAIL_PATH = re.compile(r"^(?:/[^/]+)?/product/detail\.html$")


def _cafe24_product_no(page_url: str) -> str:
    parsed = urlparse(page_url)
    product_no = (parse_qs(parsed.query).get("product_no") or [""])[0]
    if product_no.isdigit():
        return product_no
    match = _CAFE24_PRODUCT_PATH.match((parsed.path or "").lower())
    return match.group(1) if match else ""


# Imweb names every product page the same and puts the product in the query:
# /shop_view/?idx=<no>.
_IMWEB_PRODUCT_PATH = re.compile(r"/shop_view/?$")
# Makeshop: /shop/shopdetail.html?branduid=<no> and newer skins /shop/goodsView/<no>
_MAKESHOP_DETAIL_PATH = re.compile(r"/shop/shopdetail\.html$")
_MAKESHOP_GOODS_VIEW = re.compile(r"/shop/goodsview/(\d+)$")
# Godomall: /goods/goods_view.php?goodsNo=<no>
_GODOMALL_VIEW = re.compile(r"/goods/goods_view\.php$")
# Cart / wishlist / listing endpoints that live under the same prefix.
_NOT_A_PRODUCT = ("add_basket", "basket_option", "recent_view_product", "list.html", "search")
# Cafe24 category pages, pretty (/category/<slug>/<no>/) and raw
# (/product/list.html?cate_no=<no>), plus Shopify collections.
_CATEGORY_PATHS = (
    re.compile(r"^(?:/[^/]+)?/category/[^/]+/(\d+)(?:/|$)"),
    re.compile(r"^(?:/[^/]+)?/product/list\.html$"),
    re.compile(r"^/collections/([^/]+)/?$"),
    re.compile(r"/shop/shopbrand\.html$"),
)


def _ascii_path(path: str) -> str:
    """A path http.client will accept. Already-escaped paths are left as they are."""
    return quote(path, safe="/%")


def product_page_urls(html: str, *, origin: str, limit: int) -> list[str]:
    """Detail-page URLs, for storefronts that only describe products per page.

    Handles Shopify's ``/products/<handle>``, Cafe24's
    ``/product/<slug>/<product_no>/`` and ``/product/detail.html?product_no=``,
    and Imweb's ``/shop_view/?idx=<no>``, deduped by product number so the same
    item linked with different tracking queries is fetched once.
    """
    parser = _JsonLdAndLinks()
    try:
        parser.feed(html)
        parser.close()
    except Exception:  # noqa: BLE001
        return []
    urls: list[str] = []
    seen: set[str] = set()
    for href in parser.links:
        absolute = urljoin(origin + "/", href)
        parsed = urlparse(absolute)
        path = parsed.path.lower()
        if any(skip in path for skip in _NOT_A_PRODUCT):
            continue
        cafe24 = _CAFE24_PRODUCT_PATH.match(path)
        if cafe24:
            key = f"cafe24:{cafe24.group(1)}"
            # Korean slugs are common on Cafe24; http.client only accepts ASCII.
            absolute = f"{parsed.scheme}://{parsed.netloc}{_ascii_path(parsed.path)}"
        elif _CAFE24_DETAIL_PATH.match(path):
            product_no = (parse_qs(parsed.query).get("product_no") or [""])[0]
            if not product_no.isdigit():
                continue
            key = f"cafe24:{product_no}"
            absolute = (
                f"{parsed.scheme}://{parsed.netloc}{_ascii_path(parsed.path)}?product_no={product_no}"
            )
        elif _MAKESHOP_GOODS_VIEW.search(path):
            key = f"makeshop:{_MAKESHOP_GOODS_VIEW.search(path).group(1)}"
            absolute = f"{parsed.scheme}://{parsed.netloc}{_ascii_path(parsed.path)}"
        elif _GODOMALL_VIEW.search(path):
            goods_no = (parse_qs(parsed.query).get("goodsNo") or parse_qs(parsed.query).get("goodsno") or [""])[0]
            if not goods_no.isdigit():
                continue
            key = f"godomall:{goods_no}"
            absolute = f"{parsed.scheme}://{parsed.netloc}{_ascii_path(parsed.path)}?goodsNo={goods_no}"
        elif _MAKESHOP_DETAIL_PATH.search(path):
            branduid = (parse_qs(parsed.query).get("branduid") or [""])[0]
            if not branduid.isdigit():
                continue
            key = f"makeshop:{branduid}"
            absolute = (
                f"{parsed.scheme}://{parsed.netloc}{_ascii_path(parsed.path)}?branduid={branduid}"
            )
        elif _IMWEB_PRODUCT_PATH.search(path):
            idx = (parse_qs(parsed.query).get("idx") or [""])[0]
            if not idx:
                continue
            key = f"imweb:{idx}"
        elif "/products/" in path and not path.rstrip("/").endswith("/products"):
            key = path
        else:
            continue
        if key in seen:
            continue
        seen.add(key)
        urls.append(absolute)
        if len(urls) >= limit:
            break
    return urls


def category_page_urls(html: str, *, origin: str, limit: int = 4) -> list[str]:
    """Listing pages worth opening, when a home page links no product at all.

    Plenty of shops keep the front page editorial and put every product one
    click away, behind a category. Pretty category URLs come first because a
    shop writes those for the menu a shopper uses; the raw ``list.html`` links
    are usually leftovers, including non-product pages like "about".
    """
    parser = _JsonLdAndLinks()
    try:
        parser.feed(html)
        parser.close()
    except Exception:  # noqa: BLE001
        return []
    ranked: list[tuple[int, str]] = []
    seen: set[str] = set()
    for href in parser.links:
        absolute = urljoin(origin + "/", href)
        parsed = urlparse(absolute)
        if (urlparse(origin).hostname or "") != (parsed.hostname or ""):
            continue
        for rank, pattern in enumerate(_CATEGORY_PATHS):
            if not pattern.match(parsed.path.lower()):
                continue
            key = f"{parsed.path}?{parsed.query}"
            if key in seen:
                break
            seen.add(key)
            ascii_url = f"{parsed.scheme}://{parsed.netloc}{_ascii_path(parsed.path)}"
            if parsed.query:
                ascii_url += f"?{parsed.query}"
            ranked.append((rank, ascii_url))
            break
    ranked.sort(key=lambda pair: pair[0])
    return [url for _, url in ranked[:limit]]


# Cafe24 serves each photo at several sizes under /web/product/{big,medium,small}/.
# `small` is a ~220px list thumbnail — too soft to fill a product tile, and it
# duplicates a photo we already have at `big`.
_HOSTED_PRODUCT_IMAGE = re.compile(
    r"(?:https?:)?//[^\s\"'<>]+/web/product/(?:big|medium)/[^\s\"'<>]+"
    r"\.(?:jpg|jpeg|png|gif|webp)",
    re.I,
)


def hosted_image_urls(html: str, *, limit: int = 6) -> list[str]:
    """Every product photo the page hosts, largest size first."""
    found = [
        url if url.startswith("http") else f"https:{url}"
        for url in _HOSTED_PRODUCT_IMAGE.findall(html)
    ]
    ordered = sorted(dict.fromkeys(found), key=lambda u: 0 if "/big/" in u else 1)
    return ordered[:limit]


def _meta(html: str, prop: str) -> str:
    patterns = (
        rf'<meta[^>]+(?:property|name)=["\']{prop}["\'][^>]+content=["\']([^"\']*)["\']',
        rf'<meta[^>]+content=["\']([^"\']*)["\'][^>]+(?:property|name)=["\']{prop}["\']',
    )
    for pattern in patterns:
        match = re.search(pattern, html, re.I)
        if match:
            text = unescape(match.group(1)).strip()
            if text:
                return text
    return ""


def product_from_signals(html: str, page_url: str) -> Optional[Product]:
    """A product from tags a shop prints when it has no JSON-LD.

    Makeshop skins put the price in ``product:price:amount``. Godomall puts the
    selling price in a hidden ``set_goods_price``.
    """
    price = _meta(html, "product:price:amount")
    if not _positive_price(price):
        match = re.search(r'name=["\']set_goods_price["\'][^>]*value=["\']([0-9.]+)', html, re.I)
        if not match:
            match = re.search(r"regularPrice:\s*([0-9.]+)", html)
        price = match.group(1) if match else ""
    if not _positive_price(price):
        return None
    title = _meta(html, "og:title") or _meta(html, "title")
    if not title:
        return None
    image = _meta(html, "og:image")
    handle = slugify(title)
    if handle == "product":
        ident = re.search(r"(\d{3,})", page_url)
        handle = f"product-{ident.group(1)}" if ident else "product"
    return Product(
        title=title.split("|")[0].strip()[:120],
        handle=handle,
        price=price.replace(",", ""),
        currency=_meta(html, "product:price:currency").lower(),
        image_urls=[image] if image.startswith("http") else [],
        source_url=page_url,
    )


def _positive_price(price: str | None) -> bool:
    digits = re.sub(r"[^0-9.]", "", (price or "").replace(",", ""))
    try:
        return float(digits) > 0 if digits else False
    except ValueError:
        return False


def _cafe24_cate_nos(urls: list[str]) -> list[str]:
    found: list[str] = []
    for url in urls:
        parsed = urlparse(url)
        match = re.search(r"/category/[^/]+/(\d+)", parsed.path, re.I)
        if not match:
            match = re.search(r"(?:^|[?&])cate_no=(\d+)", parsed.query)
        if match and match.group(1) not in found:
            found.append(match.group(1))
    return found


def _cafe24_api_rows(origin: str, cate_nos: list[str], *, limit: int, opener: Opener) -> list[dict]:
    """Rows from Cafe24's category API, when the category HTML is a shell."""
    rows: list[dict] = []
    for cate in cate_nos[:4]:
        payload = fetch_json(
            f"{origin}/exec/front/Product/ApiProductNormal?cate_no={cate}&page=1&count={max(limit, 8)}",
            opener=opener,
        )
        found = ((payload or {}).get("rtn_data") or {}).get("data") if isinstance(payload, dict) else None
        if not isinstance(found, list):
            continue
        rows.extend(row for row in found if isinstance(row, dict))
        if len(rows) >= limit * 2:
            break
    return rows


def _cafe24_product_urls(rows: list[dict], origin: str, *, limit: int) -> list[str]:
    urls: list[str] = []
    seen: set[str] = set()
    for row in rows:
        link = str(row.get("link_product_detail") or row.get("seo_url") or "").strip()
        if not link:
            continue
        absolute = urljoin(origin + "/", link)
        if absolute in seen:
            continue
        seen.add(absolute)
        urls.append(absolute)
        if len(urls) >= limit * 2:
            break
    return urls


def products_from_cafe24_api(rows: list[dict], origin: str, *, limit: int) -> list[Product]:
    """Products straight off the category API.

    The API already names the product, its price and its photo, so a shop whose
    detail pages sit behind a bot challenge is still readable.
    """
    out: list[Product] = []
    seen: set[str] = set()
    for row in rows:
        title = _plain_text(str(row.get("product_name_striptag") or row.get("product_name") or ""))
        price = str(row.get("product_price") or "").strip()
        if not title or not _positive_price(price):
            continue
        product_no = str(row.get("product_no") or "").strip()
        handle = slugify(title)
        if handle == "product" and product_no:
            handle = f"product-{product_no}"
        if handle in seen:
            continue
        seen.add(handle)
        image = str(row.get("image_big") or row.get("image_medium") or "").strip()
        if image.startswith("//"):
            image = f"https:{image}"
        elif image.startswith("/"):
            image = urljoin(origin + "/", image)
        detail = str(row.get("seo_url") or row.get("link_product_detail") or "").strip()
        out.append(
            Product(
                title=title[:120],
                handle=handle,
                price=price.replace(",", ""),
                image_urls=[image] if image.startswith("http") else [],
                source_url=urljoin(origin + "/", detail) if detail else origin,
            )
        )
        if len(out) >= limit:
            break
    return out


def scrape(url: str, *, limit: int = DEFAULT_LIMIT, opener: Opener | None = None) -> tuple[str, list[Product]]:
    """Return ``(source, products)``. ``source`` is shopify_json | jsonld | product_pages."""
    opener = opener or urlopen
    if limit < 1:
        raise ValueError("limit must be >= 1")
    origin = origin_of(url)
    # The first rows are often $0 samples or swatches. Read a wider page and keep
    # the ones that actually have a price.
    wide = min(max(limit * 20, 40), 250)
    payload = fetch_json(f"{origin}/products.json?limit={wide}", opener=opener)
    products = products_from_shopify_json(payload, limit=wide, source_url=origin) if payload else []
    priced = [p for p in products if _positive_price(p.price)]
    if priced:
        return "shopify_json", priced[:limit]

    html = fetch_html(url if re.match(r"^https?://", url) else origin, opener=opener)
    products = [p for p in products_from_jsonld(html, limit=limit, page_url=url) if _positive_price(p.price)]
    if products:
        return "jsonld", products

    pages = product_page_urls(html, origin=origin, limit=limit * 2)
    if not pages:
        # A front page that links only categories still sells things; look behind
        # the first category that names products.
        for category in category_page_urls(html, origin=origin):
            try:
                listing = fetch_html(category, opener=opener)
            except RuntimeError:
                continue
            pages = product_page_urls(listing, origin=origin, limit=limit * 2)
            if pages:
                break
    api_rows: list[dict] = []
    if not pages:
        categories = category_page_urls(html, origin=origin)
        api_rows = _cafe24_api_rows(origin, _cafe24_cate_nos(categories), limit=limit, opener=opener)
        pages = _cafe24_product_urls(api_rows, origin, limit=limit)
    collected: list[Product] = []
    seen: set[str] = set()
    walled = False
    for page in pages:
        try:
            page_html = fetch_html(page, opener=opener)
        except RuntimeError:
            continue
        if BOT_WALL.search(page_html[:6000]):
            walled = True
            continue
        found = products_from_jsonld(page_html, limit=1, page_url=page)
        if not any(_positive_price(product.price) for product in found):
            alt = product_from_signals(page_html, page)
            if alt and found:
                found[0].price = alt.price
                if not found[0].currency:
                    found[0].currency = alt.currency
                if not found[0].image_urls:
                    found[0].image_urls = alt.image_urls
            elif alt:
                found = [alt]
        for product in found:
            if not _positive_price(product.price) or product.handle in seen:
                continue
            seen.add(product.handle)
            # JSON-LD usually names one photo; take the rest off the page.
            extras = hosted_image_urls(page_html)
            product.image_urls = list(dict.fromkeys([*product.image_urls, *extras]))[:6]
            collected.append(product)
        if len(collected) >= limit:
            break
    if collected:
        return "product_pages", collected[:limit]
    # Detail pages can sit behind a bot challenge; the category API still answers.
    if not api_rows:
        api_rows = _cafe24_api_rows(
            origin, _cafe24_cate_nos(category_page_urls(html, origin=origin)), limit=limit, opener=opener
        )
    from_api = products_from_cafe24_api(api_rows, origin, limit=limit)
    if from_api:
        return "cafe24_api", from_api
    if walled:
        # The shop is real; its product pages are behind a bot challenge.
        raise RuntimeError(f"HTTP 403 bot challenge on {origin} product pages")
    raise RuntimeError(
        "no products found "
        f"(tried {origin}/products.json, JSON-LD on the page, product detail links, "
        "and the categories the page links)"
    )


def scrape_brand(
    url: str, *, limit: int = DEFAULT_LIMIT, opener: Opener | None = None
) -> tuple[str, bool, str, list[Product]]:
    """``(entry, switched, source, products)`` for the URL an operator pasted.

    A declared English storefront is not always a stocked one — brands leave
    empty language shops up for years, and boksoon.com points at one. When the
    English shop has nothing to sell, come back to the site we were given and
    translate it instead of calling the brand unsellable.
    """
    entry, switched = english_storefront(url, opener=opener)
    if switched:
        try:
            source, products = scrape(entry, limit=limit, opener=opener)
            return entry, True, source, products
        except RuntimeError:
            pass
    source, products = scrape(url, limit=limit, opener=opener)
    return url, False, source, products


# Looking the product up by handle makes a re-run update instead of duplicate.
PRODUCT_SET_MUTATION = (
    "mutation Set($input: ProductSetInput!, $identifier: ProductSetIdentifiers) { "
    "productSet(synchronous: true, identifier: $identifier, input: $input) { "
    "product { id handle status } userErrors { field message } } }"
)
# Products made through the API are not on any sales channel until published,
# so an ACTIVE product is still invisible on the storefront without this.
PUBLICATIONS_QUERY = "{ publications(first: 20) { nodes { id catalog { title } } } }"
PUBLISH_MUTATION = (
    "mutation Publish($id: ID!, $input: [PublicationInput!]!) { "
    "publishablePublish(id: $id, input: $input) { userErrors { field message } } }"
)
ONLINE_STORE = "online store"
SCOPES = "write_products,read_products,write_publications,read_publications"

_DEFAULT_OPTION = "Default Title"


def product_set_input(product: Product) -> dict[str, Any]:
    """``ProductSetInput``: title, price and images in one mutation.

    A price lives on a variant, and a variant needs an option value, so a
    single-variant product still has to spell out the default option.
    """
    payload: dict[str, Any] = {
        "title": product.title,
        "handle": product.handle,
        "descriptionHtml": product.body_html or "",
        "status": "ACTIVE",
        "productOptions": [{"name": "Title", "values": [{"name": _DEFAULT_OPTION}]}],
        "variants": [
            {"optionValues": [{"optionName": "Title", "name": _DEFAULT_OPTION}]},
        ],
    }
    if product.vendor:
        payload["vendor"] = product.vendor
    if product.price:
        payload["variants"][0]["price"] = product.price
    files = [
        {"originalSource": src, "contentType": "IMAGE"}
        for src in product.image_urls
        if src.startswith("http")
    ]
    if files:
        payload["files"] = files
    return payload


def _clean_shop(shop: str) -> str:
    return shop.replace("https://", "").replace("http://", "").rstrip("/")


def _execute(
    shop: str,
    query: str,
    variables: Optional[dict[str, Any]] = None,
    *,
    mutation: bool = False,
    runner: ShopifyRunner,
) -> tuple[int, str, str]:
    """Run one Admin GraphQL operation through ``shopify store execute``."""
    argv = ["store", "execute", "--store", shop, "--query", query]
    if variables is not None:
        argv += ["--variables", json.dumps(variables)]
    if mutation:
        argv.append("--allow-mutations")
    argv.append("--json")
    return runner(argv)


def _parse_json(stdout: str) -> Optional[dict[str, Any]]:
    try:
        payload = json.loads(stdout or "")
    except json.JSONDecodeError:
        return None
    return payload if isinstance(payload, dict) else None


def push_products(
    products: list[Product],
    *,
    shop: str,
    runner: ShopifyRunner | None = None,
) -> list[dict[str, Any]]:
    """Create each product through ``shopify store execute``.

    The CLI holds the store's access token (see :func:`authorize_store`), so
    there is no token to pass around here.
    """
    runner = runner or _run_shopify
    shop = _clean_shop(shop)
    results: list[dict[str, Any]] = []
    for product in products:
        code, stdout, stderr = _execute(
            shop,
            PRODUCT_SET_MUTATION,
            {"input": product_set_input(product), "identifier": {"handle": product.handle}},
            mutation=True,
            runner=runner,
        )
        results.append(product_set_result(product, code, stdout, stderr))
    return results


def online_store_publication_id(shop: str, *, runner: ShopifyRunner | None = None) -> Optional[str]:
    """The Online Store channel's publication id, or ``None`` if not found."""
    runner = runner or _run_shopify
    code, stdout, _ = _execute(_clean_shop(shop), PUBLICATIONS_QUERY, runner=runner)
    payload = _parse_json(stdout) if code == 0 else None
    nodes = ((payload or {}).get("publications") or {}).get("nodes") or []
    for node in nodes:
        if not isinstance(node, dict):
            continue
        # Live shops report "Channel Catalog <n> for Online Store", not "Online Store".
        title = str((node.get("catalog") or {}).get("title") or "").lower()
        if ONLINE_STORE in title and node.get("id"):
            return str(node["id"])
    return None


def publish_products(
    results: list[dict[str, Any]],
    *,
    shop: str,
    runner: ShopifyRunner | None = None,
) -> list[dict[str, Any]]:
    """Put every created product on the Online Store channel.

    Mutates each ``ok`` result in place, adding ``published`` (bool) and, on
    failure, ``publish_error``. Returns the same list for convenience.
    """
    runner = runner or _run_shopify
    shop = _clean_shop(shop)
    created = [r for r in results if r.get("ok") and r.get("id")]
    if not created:
        return results
    publication = online_store_publication_id(shop, runner=runner)
    if not publication:
        for result in created:
            result["published"] = False
            result["publish_error"] = "Online Store publication not found"
        return results
    for result in created:
        code, stdout, stderr = _execute(
            shop,
            PUBLISH_MUTATION,
            {"id": result["id"], "input": [{"publicationId": publication}]},
            mutation=True,
            runner=runner,
        )
        payload = _parse_json(stdout) if code == 0 else None
        data = (payload or {}).get("publishablePublish")
        if not isinstance(data, dict):
            result["published"] = False
            result["publish_error"] = (stderr or stdout or "").strip()[:300] or f"exit {code}"
            continue
        errors = data.get("userErrors") or []
        if errors:
            result["published"] = False
            result["publish_error"] = errors
        else:
            result["published"] = True
    return results


def product_set_result(product: Product, code: int, stdout: str, stderr: str) -> dict[str, Any]:
    payload = _parse_json(stdout)
    data = payload.get("productSet") if payload else None
    if code != 0 or not isinstance(data, dict):
        detail = (stderr or stdout or "").strip()[:300] or f"exit {code}"
        return {"handle": product.handle, "ok": False, "error": detail}
    errors = data.get("userErrors") or []
    if errors:
        return {"handle": product.handle, "ok": False, "error": errors}
    created = data.get("product") or {}
    return {
        "handle": created.get("handle") or product.handle,
        "ok": True,
        "id": created.get("id"),
        "status": created.get("status"),
    }


def brand_name(url: str, products: list[Product]) -> str:
    """Brand behind ``url``, for naming the store.

    The hostname comes first because on a brand's own site it *is* the brand
    (``anua.kr`` -> Anua). Product vendors are only a fallback: storefronts
    carry third-party add-ons ("Free Returns Coverage" by ``re:do``), so the
    first vendor is often not the brand.
    """
    host = (urlparse(url if re.match(r"^https?://", url) else f"https://{url}").hostname or "").replace(
        "www.", "", 1
    )
    base = host.split(".")[0] if host else ""
    vendors = [p.vendor.strip() for p in products if p.vendor.strip()]
    if base and base not in _GENERIC_HOSTS:
        # The brand writes its own name better than a hostname does ("BorD", not "Bord").
        same = next((v for v in vendors if v.lower() == base.lower()), None)
        return same or base[:1].upper() + base[1:]
    if vendors:
        return max(set(vendors), key=vendors.count)
    return base[:1].upper() + base[1:] if base else "New Brand"


_LINK_TAG = re.compile(r"<link\b[^>]*>", re.I)
_TAG_ATTR = re.compile(r"([a-zA-Z-]+)\s*=\s*[\"']([^\"']*)[\"']")


def english_storefront(url: str, *, opener: Opener | None = None) -> tuple[str, bool]:
    """The brand's own English shop, via ``rel=alternate hreflang=en``.

    Kay shops are English. A brand that publishes an English storefront already
    wrote English copy and set prices for that market, which beats translating
    its Korean copy or inventing an exchange rate. Returns ``(url, switched)``
    and falls back to the URL we were given.
    """
    try:
        html = fetch_html(url, opener=opener)
    except RuntimeError:
        return url, False
    for tag in _LINK_TAG.findall(html):
        attrs = {k.lower(): v for k, v in _TAG_ATTR.findall(tag)}
        if attrs.get("rel", "").lower() != "alternate":
            continue
        if not attrs.get("hreflang", "").lower().startswith("en"):
            continue
        href = attrs.get("href", "").strip()
        if not href:
            continue
        candidate = urljoin(url, href)
        if candidate.rstrip("/") != url.rstrip("/"):
            return candidate, True
    return url, False


def site_tagline(url: str, *, opener: Opener | None = None) -> str:
    """The one-liner the brand wrote about itself, for the shop's hero copy."""
    try:
        html = fetch_html(url, opener=opener)
    except RuntimeError:
        return ""
    return tagline_from_html(html)


def tagline_from_html(html: str) -> str:
    patterns = (
        r'<meta[^>]+property=["\']og:description["\'][^>]+content=["\']([^"\']*)["\']',
        r'<meta[^>]+content=["\']([^"\']*)["\'][^>]+property=["\']og:description["\']',
        r'<meta[^>]+name=["\']description["\'][^>]+content=["\']([^"\']*)["\']',
    )
    for pattern in patterns:
        match = re.search(pattern, html, re.I)
        if match:
            text = unescape(match.group(1)).strip()
            if text:
                return text[:200]
    return ""


_META_IMAGE = (
    r'<meta[^>]+property=["\']og:image["\'][^>]+content=["\']([^"\']+)["\']',
    r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+property=["\']og:image["\']',
    r'<meta[^>]+name=["\']twitter:image["\'][^>]+content=["\']([^"\']+)["\']',
)
_PAGE_IMAGE = (
    r'<img[^>]+src=["\']([^"\']+\.(?:jpe?g|png|webp))["\']',
    r'url\((?:&quot;|["\'])?([^)"\'&]+\.(?:jpe?g|png|webp))',
)


def _image_size(url: str, *, opener: Opener | None = None) -> Optional[tuple[int, int]]:
    """(width, height) from the file header, without downloading the whole image."""
    opener = opener or urlopen
    try:
        with opener(Request(url, headers={"User-Agent": USER_AGENT}), timeout=20) as resp:  # type: ignore[misc]
            head = resp.read(65536)
    except Exception:
        return None
    if head[:8] == b"\x89PNG\r\n\x1a\n" and len(head) >= 24:
        width, height = struct.unpack(">II", head[16:24])
        return int(width), int(height)
    if head[:6] in (b"GIF87a", b"GIF89a") and len(head) >= 10:
        width, height = struct.unpack("<HH", head[6:10])
        return int(width), int(height)
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP" and len(head) >= 30:
        # An animated or lossless WEBP is not a smaller picture than a still one,
        # so all three chunk layouts are read. VP8X (animation / alpha) keeps the
        # canvas as 24-bit little-endian minus one.
        chunk = head[12:16]
        if chunk == b"VP8X":
            width = 1 + int.from_bytes(head[24:27], "little")
            height = 1 + int.from_bytes(head[27:30], "little")
            return width, height
        if chunk == b"VP8 ":  # lossy: 14-bit sizes after the 3-byte start code
            width = int.from_bytes(head[26:28], "little") & 0x3FFF
            height = int.from_bytes(head[28:30], "little") & 0x3FFF
            if width and height:
                return width, height
        if chunk == b"VP8L":  # lossless: 14-bit sizes packed in 4 bytes, minus one
            bits = int.from_bytes(head[21:25], "little")
            return (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
    if head[:2] == b"\xff\xd8":  # JPEG: walk segments to the frame header
        i = 2
        while i < len(head) - 9:
            if head[i] != 0xFF:
                i += 1
                continue
            marker = head[i + 1]
            if marker in (0xC0, 0xC1, 0xC2):
                height, width = struct.unpack(">HH", head[i + 5 : i + 9])
                return int(width), int(height)
            if marker in (0xD8, 0xD9) or 0xD0 <= marker <= 0xD7:
                i += 2
                continue
            i += 2 + struct.unpack(">H", head[i + 2 : i + 4])[0]
    return None


@dataclass
class Banner:
    """A brand banner and its real size, so a page can show it uncropped."""

    url: str
    width: int
    height: int


def brand_banners(
    html: str,
    *,
    base_url: str,
    limit: int = 3,
    candidates: int = 12,
    opener: Opener | None = None,
) -> list[Banner]:
    """Banner-shaped images on this page, in the order the page uses them.

    Product cutouts make a catalog page. What makes a storefront read as the
    brand's own site is the banner the brand shot for itself, so a landing page
    opens with one of these. Only wide, large images qualify — a square is a
    product photo and a small one is a logo or a UI icon — and the sizes come
    from the image headers because markup rarely states them.

    Images in the page come before `og:image`: the page's own banner sits in the
    slot the brand designed to open with, while a share image is a card made for
    other people's timelines.
    """
    found: list[str] = []
    for pattern in (*_PAGE_IMAGE, *_META_IMAGE):
        for raw in re.findall(pattern, html, re.I):
            url = urljoin(base_url, unescape(raw.strip()))
            if url.startswith("http") and url not in found:
                found.append(url)

    picked: list[Banner] = []
    for url in found[:candidates]:
        size = _image_size(url, opener=opener)
        if not size:
            continue
        width, height = size
        if width >= 1000 and height >= 300 and 1.4 <= width / height <= 4.0:
            picked.append(Banner(url=url, width=width, height=height))
            if len(picked) >= limit:
                break
    return picked


_IMAGE_URL = re.compile(
    r'(?:https?:)?//[^\s"\'<>]+?\.(?:jpe?g|png|webp)(?:\?[^\s"\'<>]*)?',
    re.I,
)
_RESIZE_PARAMS = {"width", "height", "crop"}


def _canonical_image(url: str) -> str:
    """Drop CDN resize params so the header size is the file, not a thumbnail."""
    parts = urlsplit(url)
    query = urlencode(
        [(key, value) for key, value in parse_qsl(parts.query) if key not in _RESIZE_PARAMS]
    )
    return urlunsplit((parts.scheme, parts.netloc, parts.path, query, ""))


def _page_image_urls(html: str, base_url: str) -> list[str]:
    """Images on the page, including protocol-relative srcset URLs.

    Shopify themes put the real files in `srcset` as `//host/file.webp?width=300`,
    so an `<img src>` that ends in the extension misses almost all of them.
    One URL per file, without the resize query.
    """
    found: list[str] = []
    seen: set[str] = set()
    text = unescape(html)
    for raw in _IMAGE_URL.findall(text):
        absolute = raw if raw.startswith("http") else "https:" + raw
        url = _canonical_image(urljoin(base_url, absolute))
        key = url.split("?")[0]
        if url.startswith("http") and key not in seen:
            seen.add(key)
            found.append(url)
    for pattern in _META_IMAGE:
        for raw in re.findall(pattern, html, re.I):
            url = _canonical_image(urljoin(base_url, unescape(raw.strip())))
            key = url.split("?")[0]
            if url.startswith("http") and key not in seen:
                seen.add(key)
                found.append(url)
    return found


_SOCIAL_KINDS = (
    ("instagram.com", "instagram"),
    ("tiktok.com", "tiktok"),
    ("youtube.com", "youtube"),
    ("youtu.be", "youtube"),
    ("facebook.com", "facebook"),
)
_SHARE_PATH = re.compile(r"/(share|intent|sharer)(/|$)", re.I)


def social_links(html: str) -> list[dict[str, str]]:
    """One profile link per network. Share buttons are not the brand's account."""
    found: list[dict[str, str]] = []
    seen: set[str] = set()
    for raw in re.findall(r"https?://[^\s\"'<>]+", html, re.I):
        url = unescape(raw).rstrip(").,")
        host = (urlparse(url).hostname or "").lower().removeprefix("www.")
        kind = next((name for domain, name in _SOCIAL_KINDS if host == domain or host.endswith("." + domain)), "")
        if not kind or kind in seen:
            continue
        path = urlparse(url).path or ""
        if path in ("", "/") or _SHARE_PATH.search(path):
            continue
        seen.add(kind)
        found.append({"kind": kind, "url": url.split("?")[0].rstrip("/")})
    return found


def brand_logo(html: str, *, base_url: str, opener: Opener | None = None) -> Optional[str]:
    """The mark in the header, not a banner. JSON-LD first, then a file named logo."""
    for block in re.findall(
        r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>',
        html,
        re.I | re.S,
    ):
        try:
            data = json.loads(block)
        except json.JSONDecodeError:
            continue
        nodes = data if isinstance(data, list) else [data]
        for node in nodes:
            if not isinstance(node, dict):
                continue
            types = node.get("@type")
            types = types if isinstance(types, list) else [types]
            if "Organization" not in types and "Brand" not in types:
                continue
            logo = node.get("logo")
            if isinstance(logo, dict):
                logo = logo.get("url")
            if isinstance(logo, str) and logo.startswith("http"):
                return urljoin(base_url, logo)
    named = [
        url
        for url in _page_image_urls(html, base_url)
        if "logo" in urlparse(url).path.lower() and "white" not in urlparse(url).path.lower()
    ]
    for url in named:
        size = _image_size(url, opener=opener)
        if size and size[0] >= 1000 and size[1] >= 300 and 1.4 <= size[0] / size[1] <= 4.0:
            continue
        return url
    return named[0] if named else None


_FRAME_VARIANT = re.compile(r"_\d+x(?=\.\w+$)")


def _image_name(url: str) -> str:
    """The file name alone, which is what two CDNs serving one file agree on."""
    return _FRAME_VARIANT.sub("", urlparse(url).path.rsplit("/", 1)[-1].lower())


def brand_scenes(
    html: str,
    *,
    base_url: str,
    exclude: list[str],
    limit: int = 6,
    opener: Opener | None = None,
) -> list[dict[str, Any]]:
    """Large images that are neither a banner nor a product photo.

    A brand's own photography is what the page is made of: the model shot, the
    still the brand pulled from its film, the animated bottle. Video posters
    count — on a site whose hero is a film, the poster *is* the picture, and the
    same frame is served at several widths, so one per frame.

    Order is the page's own, which is the order the brand chose. Collection
    covers come last: they are the brand's own crops, but they are crops of
    products, and a column that already lists the products gains more from a
    photograph than from a bottle.

    A catalog photo is recognised by file name, not by URL. The same file is
    served from the shop's own domain in the page and from `cdn.shopify.com` in
    `products.json`, so comparing URLs lets every product cutout back in.
    """
    excluded = {_image_name(url) for url in exclude}
    candidates: list[tuple[bool, str]] = []
    seen: set[str] = set()
    for url in _page_image_urls(html, base_url):
        bare = url.split("?")[0]
        path = urlparse(url).path.lower()
        if _image_name(url) in excluded or "logo" in path or "favicon" in path or path.endswith(".svg"):
            continue
        # A film poster under preview_images is a zoomed frame, not a still.
        if "/preview_images/" in path or ".thumbnail." in path:
            continue
        key = _FRAME_VARIANT.sub("", bare)
        if key in seen:
            continue
        seen.add(key)
        candidates.append(("/collections/" in path, url))

    scenes: list[dict[str, Any]] = []
    for is_collection, url in sorted(candidates, key=lambda row: row[0]):
        size = _image_size(url, opener=opener)
        if not size:
            continue
        width, height = size
        # A scene fills the column, so both sides have to carry that width.
        # Smaller files on these pages are section cards and UI art.
        if width < 700 or height < 700:
            continue
        if width >= 1000 and height >= 300 and 1.4 <= width / height <= 4.0:
            continue
        scenes.append({"url": url, "width": width, "height": height})
        if len(scenes) >= limit:
            break
    return scenes


def collect_brand_assets(url: str) -> dict[str, Any]:
    """Logo, socials and scene images from one brand page. No catalog rewrite."""
    html = fetch_html(url)
    origin = origin_of(url)
    payload = fetch_json(f"{origin}/products.json?limit=50")
    products = products_from_shopify_json(payload, limit=50, source_url=origin) if payload else []
    banners = brand_banners(html, base_url=url)
    exclude = [u for p in products for u in p.image_urls] + [b.url for b in banners]
    return {
        "logo": brand_logo(html, base_url=url),
        "socials": social_links(html),
        "scenes": brand_scenes(html, base_url=url, exclude=exclude),
    }


def store_name(brand: str, *, add_region: bool = True) -> str:
    """``Anua`` -> ``Anua US``. Shopify turns this into the myshopify subdomain.

    A shop that prices in its own currency keeps its bare brand name — "BorD US"
    would be a lie about a Korean store selling in won.
    """
    cleaned = re.sub(r"[^A-Za-z0-9 \-]+", " ", brand)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" -")
    if not cleaned:
        cleaned = "New Brand"
    if not add_region or re.search(r"\bUS\b", cleaned, re.I):
        return cleaned
    return f"{cleaned} US"


@dataclass
class LaunchConfig:
    """Org-level settings. Not a store — the store is created per brand."""

    organization_id: Optional[str] = None
    plan: str = "basic"

    @property
    def ready(self) -> bool:
        """Which org to create the store in. Tokens come from the CLI."""
        return bool(self.organization_id)

    def missing(self) -> list[str]:
        pairs = (("SHOPIFY_ORGANIZATION_ID", self.organization_id),)
        return [name for name, value in pairs if not value]


def _repo_env_file() -> Optional[Path]:
    for parent in Path(__file__).resolve().parents:
        candidate = parent / ".env.local"
        if candidate.is_file():
            return candidate
    return None


def _env(name: str, dotenv: dict[str, str]) -> Optional[str]:
    # Real environment wins so `SHOPIFY_ORGANIZATION_ID=... python -m ...` works.
    return (os.environ.get(name) or dotenv.get(name) or "").strip() or None


def read_dotenv(path: Optional[Path] = None) -> dict[str, str]:
    path = path or _repo_env_file()
    if not path or not path.is_file():
        return {}
    values: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, raw = line.partition("=")
        values[key.strip()] = raw.strip().strip('"').strip("'")
    return values


def launch_config(dotenv: Optional[dict[str, str]] = None) -> LaunchConfig:
    values = dotenv if dotenv is not None else read_dotenv()
    return LaunchConfig(
        organization_id=_env("SHOPIFY_ORGANIZATION_ID", values),
        plan=_env("SHOPIFY_STORE_PLAN", values) or "basic",
    )


def _run_shopify(argv: list[str]) -> tuple[int, str, str]:
    binary = shutil.which("shopify")
    if not binary:
        raise RuntimeError(
            "shopify CLI not found — install it with `npm i -g @shopify/cli@latest` "
            "and run `shopify auth login`"
        )
    completed = subprocess.run(  # noqa: S603 - fixed binary, args built here
        [binary, *argv],
        capture_output=True,
        text=True,
        timeout=CREATE_TIMEOUT_S,
    )
    return completed.returncode, completed.stdout, completed.stderr


def shop_domain_from_output(stdout: str, stderr: str) -> Optional[str]:
    """Pull ``x.myshopify.com`` out of the CLI's JSON, or its human output."""
    try:
        payload = json.loads(stdout)
    except json.JSONDecodeError:
        payload = None
    if isinstance(payload, dict):
        for key in ("storeFqdn", "shopDomain", "domain", "url", "store", "name"):
            match = _MYSHOPIFY.search(str(payload.get(key) or ""))
            if match:
                return match.group(0).lower()
    match = _MYSHOPIFY.search(f"{stdout}\n{stderr}")
    return match.group(0).lower() if match else None


def create_dev_store(
    name: str,
    *,
    config: LaunchConfig,
    country: str = "US",
    runner: ShopifyRunner | None = None,
) -> str:
    """Create a brand-new dev store in the org and return its myshopify domain.

    Shopify has no public "open a store" API; the CLI's ``store create dev``
    (4.8+) is the supported automation path, and it polls until the store
    exists. Dev stores cannot take real payments — see the module docstring.
    """
    runner = runner or _run_shopify
    if not config.organization_id:
        raise RuntimeError("SHOPIFY_ORGANIZATION_ID is required to create a store")
    argv = [
        "store",
        "create",
        "dev",
        "--name",
        name,
        "--country",
        country,
        "--plan",
        config.plan,
        "--organization-id",
        config.organization_id,
        "--json",
    ]
    code, stdout, stderr = runner(argv)
    shop = shop_domain_from_output(stdout, stderr)
    if code != 0 or not shop:
        detail = (stderr or stdout or "").strip()[:500] or f"exit {code}"
        raise RuntimeError(f"store create failed: {detail}")
    return shop


def authorize_store(
    shop: str,
    *,
    scopes: str = SCOPES,
    runner: ShopifyRunner | None = None,
) -> None:
    """Let the CLI hold an access token for ``shop``.

    Writing products needs the app installed on that store, and Shopify has no
    install API — so the first run against a new store opens a browser for a
    one-time approval. Later runs reuse the stored token silently. The token
    itself is never printed, which is why the pushes go through the CLI too.
    """
    runner = runner or _run_shopify
    code, stdout, stderr = runner(["store", "auth", "--store", shop, "--scopes", scopes, "--json"])
    if code != 0:
        detail = (stderr or stdout or "").strip()[:500] or f"exit {code}"
        raise RuntimeError(f"store auth failed: {detail}")


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Brand URL in, a new Shopify store for that brand out (products live on the storefront)."
    )
    parser.add_argument("url", help="Brand / storefront URL")
    parser.add_argument("--limit", type=int, default=DEFAULT_LIMIT, help=f"Max products (default {DEFAULT_LIMIT})")
    parser.add_argument("--dry-run", action="store_true", help="Scrape only: no store is created")
    parser.add_argument("--store-name", help="Override the new store's name (default: '<Brand> US')")
    parser.add_argument("--country", default="US", help="Store country, ISO 3166-1 alpha-2 (default US)")
    parser.add_argument(
        "--into-shop",
        metavar="SHOP",
        help="Push into an existing myshopify.com store instead of creating one (re-runs)",
    )
    parser.add_argument(
        "--ndjson",
        action="store_true",
        help="Stream one JSON event per line so a UI can follow along",
    )
    parser.add_argument(
        "--assets-only",
        action="store_true",
        help="Read logo, social links and scene images. Do not touch the catalog.",
    )
    args = parser.parse_args(argv)

    if args.assets_only:
        print(json.dumps(collect_brand_assets(args.url), ensure_ascii=False))
        return 0

    def emit(event: str, **fields: object) -> None:
        if args.ndjson:
            print(json.dumps({"event": event, **fields}, ensure_ascii=False), flush=True)

    def finish(payload: dict[str, object]) -> None:
        if args.ndjson:
            emit("done", **payload)
        else:
            print(json.dumps(payload, ensure_ascii=False, indent=2))

    emit("scraping", url=args.url)
    entry, switched, source, products = scrape_brand(args.url, limit=args.limit)
    if switched:
        print(f"using the brand's English storefront: {entry}", file=sys.stderr)
        emit("english_storefront", url=entry)
    print(f"source={source} count={len(products)}", file=sys.stderr)
    emit(
        "extracted",
        source=source,
        count=len(products),
        images=sum(len(p.image_urls) for p in products),
    )

    # Name from the URL the operator typed — a language shop lives on a host like
    # `bordglobal.cafe24.com`, which says nothing about the brand.
    brand = brand_name(args.url, products)

    # One fetch of the entry page for both the brand copy and the brand imagery.
    try:
        entry_html = fetch_html(entry)
    except RuntimeError:
        entry_html = ""
    # Trusted without a second opinion: an English shop's own art is in English.
    key_visuals = brand_banners(entry_html, base_url=entry) if entry_html else []

    # The brand's main site is where the hero banner lives — a language shop is
    # often a stripped-down copy without it. Its banners need vetting though: the
    # same slot holds theme sample art and copy with Korean text burned in.
    pool = list(key_visuals)
    if switched:
        try:
            home_html = fetch_html(args.url)
        except RuntimeError:
            home_html = ""
        home = brand_banners(home_html, base_url=args.url) if home_html else []
        seen = {b.url for b in home}
        pool = [*home, *(b for b in key_visuals if b.url not in seen)]
    if pool:
        from .vision import pick_hero_images

        # A vision call takes seconds; say so before making it.
        emit("vetting", pool=len(pool))
        by_url = {b.url: b for b in pool}
        vetted = pick_hero_images([b.url for b in pool], brand=brand)
        if vetted:
            key_visuals = [by_url[url] for url in vetted]
    if key_visuals:
        print(f"brand key visuals: {len(key_visuals)}", file=sys.stderr)
    emit("banners", pool=len(pool), picked=len(key_visuals))

    # The store is English, so translate in one batch: tagline, then every title,
    # then every description.
    source_copy = [
        tagline_from_html(entry_html),
        *(p.title for p in products),
        *(_plain_text(p.body_html) for p in products),
    ]
    emit("translating", count=sum(1 for value in source_copy if has_cjk(value)))
    copy = englishize(source_copy)
    # Say when copy came back untranslated: the build otherwise reports the
    # translation as done and the Korean titles surprise whoever opens the shop.
    emit("translated", missed=sum(1 for value in copy if has_cjk(value)))
    tagline = copy[0]
    titles = copy[1 : 1 + len(products)]
    descriptions = copy[1 + len(products) :]

    preview = [
        {
            # An untranslatable title still names the product; an empty one doesn't.
            "title": title if title else p.title,
            "handle": english_handle(p.handle, p.title, title),
            # The handle before translation renamed it — the probe reports this
            # same value, so a product picked from a probe can be found here.
            "sourceHandle": p.handle,
            "price": p.price,
            "currency": p.currency or None,
            "images": len(p.image_urls),
            # First image URL so a headless storefront can render without Shopify.
            "image": p.image_urls[0] if p.image_urls else None,
            # Every photo we found, so a headless storefront can build a gallery.
            "imageUrls": p.image_urls,
            "description": description if is_english(description) else None,
            "vendor": p.vendor or None,
        }
        for p, title, description in zip(products, titles, descriptions)
    ]
    currency = next((p.currency for p in products if p.currency), "")
    name = args.store_name or store_name(
        brand,
        # A brand with a separate English shop is not a US brand.
        add_region=not switched and currency in ("", "usd"),
    )
    config = launch_config()
    emit(
        "scraped",
        source=source,
        count=len(products),
        products=preview,
        store_name=name,
        store_description=tagline if is_english(tagline) else None,
        store_images=[
            {"url": b.url, "width": b.width, "height": b.height} for b in key_visuals
        ],
        store_logo=brand_logo(entry_html, base_url=entry) if entry_html else None,
        store_socials=social_links(entry_html) if entry_html else [],
        store_scenes=brand_scenes(
            entry_html,
            base_url=entry,
            exclude=[url for p in products for url in p.image_urls] + [b.url for b in key_visuals],
        )
        if entry_html
        else [],
        currency=currency or None,
    )

    if args.dry_run or not (config.ready or args.into_shop):
        missing = config.missing()
        if not args.dry_run:
            print(f"missing {', '.join(missing)} — dry-run", file=sys.stderr)
        finish(
            {
                "dry_run": True,
                "would_create_store": name,
                "products": preview,
                "missing": missing if not args.dry_run else [],
            }
        )
        return 0

    try:
        if args.into_shop:
            shop = args.into_shop.replace("https://", "").replace("http://", "").rstrip("/")
            created = False
        else:
            print(f"creating store {name!r} in org {config.organization_id}…", file=sys.stderr)
            emit("creating_store", store_name=name, organization_id=config.organization_id)
            shop = create_dev_store(name, config=config, country=args.country)
            created = True
            print(f"store created: {shop}", file=sys.stderr)
        emit("store_ready", shop=shop, store_created=created)
        print("authorizing the app on the store — approve it in the browser", file=sys.stderr)
        emit("authorizing", shop=shop)
        authorize_store(shop)
    except RuntimeError as exc:
        print(f"error: {exc}", file=sys.stderr)
        emit("error", message=str(exc))
        return 1
    emit("pushing", shop=shop, count=len(products))
    results = push_products(products, shop=shop)
    ok = sum(1 for r in results if r.get("ok"))
    emit("publishing", shop=shop, count=ok)
    publish_products(results, shop=shop)
    published = sum(1 for r in results if r.get("published"))
    finish(
        {
            "shop": shop,
            "store_created": created,
            "store_name": name if created else None,
            "storefront_url": f"https://{shop}",
            "admin_url": f"https://admin.shopify.com/store/{shop.split('.')[0]}/products",
            "pushed": ok,
            "published": published,
            "results": results,
        }
    )
    return 0 if ok == len(products) and published == ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
