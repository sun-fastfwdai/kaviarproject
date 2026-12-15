"""Where a Kay store's products are reachable from outside.

A mirror of ``packages/shared/src/storefront.ts``: the two runtimes read the
same environment variables and must agree on the URL, because the agent cites
a product link in chat that the form then renders. Kept to the same precedence
rather than simplified — a link that differs between the two is worse than no
link, since nobody can tell which one is wrong.
"""

from __future__ import annotations

import os
from urllib.parse import urlparse

_DEFAULT_TEMPLATE = "http://{slug}.localhost:8000"

#: Medusa product handles are capped at this length when provisioned.
_HANDLE_MAX = 100


def _env(name: str) -> str:
    return (os.getenv(name) or "").strip().rstrip("/")


def is_loopback(value: str) -> bool:
    host = (urlparse(value).hostname or "").lower()
    if host:
        return host in ("localhost", "127.0.0.1", "::1") or host.endswith(".localhost")
    return "localhost" in value.lower() or "127.0.0.1" in value


def public_app_url() -> str:
    explicit = _env("APP_PUBLIC_URL")
    if explicit and not is_loopback(explicit):
        return explicit
    # Railway sets KAY_WEB_URL (kayandco.io / dev.kayandco.io) and not
    # APP_PUBLIC_URL. Skipping it is how a production brief got
    # http://localhost:3000/s/{slug}/p/...
    kay = _env("KAY_WEB_URL")
    if kay and not is_loopback(kay):
        return kay
    vercel = _env("VERCEL_URL")
    if vercel:
        return vercel if vercel.startswith("http") else f"https://{vercel}"
    if explicit:
        return explicit
    if kay:
        return kay
    gateway = _env("GATEWAY_PUBLIC_URL")
    if gateway:
        return gateway
    return "http://localhost:3000"


def storefront_path(slug: str) -> str:
    return f"/s/{slug}"


def storefront_url(slug: str) -> str:
    template = _env("STOREFRONT_URL_TEMPLATE") or _DEFAULT_TEMPLATE
    filled = template.replace("{slug}", slug)
    # A hosted deploy with no shop domain must not hand out a laptop address.
    if not is_loopback(filled):
        return filled
    origin = public_app_url()
    if not is_loopback(origin):
        return f"{origin}{storefront_path(slug)}"
    return filled


def store_product_url(slug: str | None, handle: str | None) -> str | None:
    """The product page a creator can open, or None without enough to build one.

    Provision writes Medusa handles as ``{sourceHandle}-{slug}``, so a hosted
    shop serves the product at ``/us/products/{handle}-{slug}``. A shop this app
    serves itself has no Medusa route and keeps the source handle under
    ``/s/{slug}/p/``.
    """
    s = (slug or "").strip()
    h = (handle or "").strip()
    if not s or not h:
        return None
    base = storefront_url(s)
    app = public_app_url().rstrip("/")
    if is_loopback(base) or urlparse(base).netloc == urlparse(app).netloc:
        return f"{app}{storefront_path(s)}/p/{h}"
    return f"{base.rstrip('/')}/us/products/{f'{h}-{s}'[:_HANDLE_MAX]}"
