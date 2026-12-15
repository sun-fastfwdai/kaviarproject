"""A pasted product link → what the creator form shows for it. Network is faked."""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from ascent.link_preview import preview_link  # noqa: E402


class FakeResponse:
    def __init__(self, raw: bytes, status: int = 200):
        self._raw = raw
        self.status = status

    def read(self, _n: int = -1) -> bytes:
        return self._raw

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


def serving(html: str, status: int = 200):
    def opener(request, timeout=0):
        return FakeResponse(html.encode(), status=status)

    return opener


PRODUCT = """
<html><head>
<meta property="og:title" content="Glow C Serum 30ml">
<meta property="og:image" content="//cdn.example/serum.jpg">
<meta property="product:price:amount" content="39,900">
<meta property="product:price:currency" content="krw">
</head></html>
"""


def test_reads_the_card_tags_a_shop_already_prints():
    preview = preview_link("https://kross.test/products/serum", opener=serving(PRODUCT))
    assert preview.as_dict() == {
        "url": "https://kross.test/products/serum",
        "title": "Glow C Serum 30ml",
        # Protocol-relative og:image is the common Cafe24 shape.
        "image": "https://cdn.example/serum.jpg",
        "price": "39900 KRW",
    }


def test_a_page_with_no_card_tags_stays_a_bare_link():
    preview = preview_link("https://kross.test/thing", opener=serving("<html></html>"))
    assert preview.title is None and preview.image is None
    assert preview.url == "https://kross.test/thing"


def test_drops_a_title_that_only_repeats_the_domain():
    html = '<meta property="og:title" content="www.kross.test">'
    assert preview_link("https://kross.test/x", opener=serving(html)).title is None


def test_drops_an_error_page_title():
    html = '<meta property="og:title" content="404 Not Found">'
    assert preview_link("https://kross.test/gone", opener=serving(html)).title is None


def test_drops_a_title_that_is_really_a_description():
    html = f'<meta property="og:title" content="{"long " * 40}">'
    assert preview_link("https://kross.test/x", opener=serving(html)).title is None


def test_a_bot_wall_answering_200_is_not_a_product():
    html = '<title>Just a moment...</title><meta property="og:title" content="Attention Required!">'
    assert preview_link("https://kross.test/x", opener=serving(html)).title is None


def test_a_dead_link_still_comes_back_as_a_link():
    def refusing(request, timeout=0):
        raise OSError("connection refused")

    assert preview_link("https://gone.test/x", opener=refusing).as_dict() == {
        "url": "https://gone.test/x",
        "title": None,
        "image": None,
        "price": None,
    }
    assert preview_link("https://kross.test/x", opener=serving(PRODUCT, status=404)).title is None


def test_ignores_a_price_a_shop_prints_as_zero():
    html = '<meta property="og:title" content="Sample Kit"><meta property="product:price:amount" content="0">'
    preview = preview_link("https://kross.test/kit", opener=serving(html))
    assert preview.title == "Sample Kit"
    assert preview.price is None
