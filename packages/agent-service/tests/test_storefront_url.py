"""Store links must follow KAY_WEB_URL on Railway, not a laptop."""

import os

from ascent.context.storefront import public_app_url, store_product_url


def test_kay_web_url_is_the_store_origin_when_app_public_url_is_unset(monkeypatch):
    monkeypatch.delenv("APP_PUBLIC_URL", raising=False)
    monkeypatch.delenv("VERCEL_URL", raising=False)
    monkeypatch.setenv("KAY_WEB_URL", "https://kayandco.io/")
    assert public_app_url() == "https://kayandco.io"
    assert store_product_url("theraume", "core-serum") == (
        "https://kayandco.io/s/theraume/p/core-serum"
    )


def test_localhost_only_when_no_public_host_is_configured(monkeypatch):
    for name in ("APP_PUBLIC_URL", "KAY_WEB_URL", "VERCEL_URL", "GATEWAY_PUBLIC_URL"):
        monkeypatch.delenv(name, raising=False)
    assert public_app_url() == "http://localhost:3000"
    assert os.environ.get("KAY_WEB_URL") is None
