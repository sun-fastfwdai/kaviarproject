"""Bio-link extraction and page location parsing."""

from __future__ import annotations

import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))

from ascent.graph.biolink import (  # noqa: E402
    enrich_bio_link,
    extract_bio_link,
    location_from_page_text,
)


def test_extract_prefers_linktree_over_shop_urls() -> None:
    bio = "collabs open\nhttps://shopmy.us/foo\nhttps://linktr.ee/jane.ugc\namazon.com/shop/x"
    assert extract_bio_link(bio) == "https://linktr.ee/jane.ugc"


def test_extract_accepts_bare_linktree_without_scheme() -> None:
    assert extract_bio_link("linktr.ee/heally_messymom") == "https://linktr.ee/heally_messymom"


def test_explicit_tikhub_link_wins() -> None:
    assert (
        extract_bio_link("no urls here", explicit="https://beacons.ai/tracy")
        == "https://beacons.ai/tracy"
    )


def test_page_text_with_a_city_is_classified() -> None:
    assert location_from_page_text("Creator 📍 Los Angeles | beauty UGC")[1] == "la"
    assert location_from_page_text("based in Miami, FL. Collabs open.")[1] == "miami"
    # Store country pickers must not count as the creator's home.
    assert location_from_page_text(
        "Ship to South Korea (USD $) Spain (EUR €) Sri Lanka (USD $)"
    )[1] is None
    assert location_from_page_text("Cookie Preferences • More from Linktree")[1] is None


@pytest.mark.asyncio
async def test_enrich_reads_location_from_a_fetched_page() -> None:
    async def fake_fetch(url: str) -> str:
        assert "linktr.ee" in url
        return "UGC creator 📍 Miami, FL. Collabs open."

    result = await enrich_bio_link(bio="https://linktr.ee/mia", fetch=fake_fetch)
    assert result.status == "fetched"
    assert result.metro == "miami"
    assert result.city == "miami"


@pytest.mark.asyncio
async def test_enrich_records_cloudflare_blocks_without_raising() -> None:
    async def blocked(_url: str) -> str:
        raise RuntimeError("Client error '403 Forbidden'")

    result = await enrich_bio_link(bio="https://linktr.ee/blocked", fetch=blocked)
    assert result.status == "blocked"
    assert result.url == "https://linktr.ee/blocked"
    assert result.metro is None
