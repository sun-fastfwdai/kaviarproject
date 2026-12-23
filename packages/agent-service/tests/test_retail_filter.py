"""Beauty-first Foursquare filters, chain drop, and domain grouping."""

from __future__ import annotations

from ascent.retail.crawl import seed_urls
from ascent.retail.extract import extract_from_html
from ascent.retail.filter import (
    domain_of,
    group_by_domain,
    is_chain,
    keep_maternity_place,
    keep_place,
    public_host,
    rank_maternity_places,
    rank_places,
    registrable_domain,
)
from ascent.retail.robots import allowed_by_robots, parse_robots


def _place(**kwargs):
    row = {
        "name": "Glow Cosmetics",
        "country": "US",
        "date_closed": None,
        "website": "https://glow.example",
        "fsq_category_ids": ["4bf58dd8d48988d10c951735"],
        "fsq_category_labels": ["Retail > Cosmetics Store"],
        "date_refreshed": "2026-01-01",
    }
    row.update(kwargs)
    return row


def test_keeps_cosmetics_and_drops_plain_salons():
    assert keep_place(_place())
    assert not keep_place(_place(
        name="Cut & Color",
        fsq_category_ids=["4bf58dd8d48988d110951735"],
        fsq_category_labels=["Hair Salon"],
    ))
    assert keep_place(_place(
        name="K-Beauty Supply Salon",
        fsq_category_ids=["4bf58dd8d48988d110951735"],
        fsq_category_labels=["Hair Salon"],
    ))


def test_keeps_asian_grocer_by_name_and_drops_plain_supermarket():
    grocery = {
        "fsq_category_ids": ["52f2ab2ebcbc57f1066b8b46"],
        "fsq_category_labels": ["Supermarket"],
    }
    assert keep_place(_place(name="H Mart", **grocery))
    assert not keep_place(_place(name="Neighborhood Market", **grocery))


def test_drops_national_chains_and_closed_or_non_us():
    assert is_chain("Sephora Union Square")
    assert not keep_place(_place(name="Ulta Beauty"))
    assert not keep_place(_place(country="CA"))
    assert not keep_place(_place(date_closed="2024-01-01"))


def test_rank_prefers_priority_then_website_and_caps():
    rows = [
        _place(name="Gift Shop", fsq_category_ids=["4bf58dd8d48988d128951735"], fsq_category_labels=["Gift Store"], website=None),
        _place(name="Indie Cosmetics", website="https://indie.example"),
        _place(name="No Site Cosmetics", website=None),
    ]
    ranked = rank_places(rows, cap=2)
    assert [row["name"] for row in ranked] == ["Indie Cosmetics", "No Site Cosmetics"]
    assert ranked[0]["priority"] == 1
    assert ranked[0]["has_website"] is True


def test_domain_grouping_and_registrable_domain():
    assert registrable_domain("www.shop.brand.co.uk") == "brand.co.uk"
    assert domain_of("https://www.GlowExample.com/about") == "glowexample.com"
    groups = group_by_domain([
        {"name": "A", "website": "https://www.hmart.com/la", "domain": "hmart.com"},
        {"name": "B", "website": "https://hmart.com/nyc", "domain": "hmart.com"},
        {"name": "C", "website": None, "domain": None},
    ])
    assert list(groups) == ["hmart.com"]
    assert len(groups["hmart.com"]) == 2


def test_extracts_public_email_and_instagram():
    html = """
    <html><body>
      <a href="mailto:Buyer@GlowShop.com">Email the buyer</a>
      <a href="https://instagram.com/glowshop">IG</a>
      <p>We carry Anua and Torriden. Serum $24. Wholesale inquiries welcome.</p>
      <p>Ignore nospam@example.com</p>
    </body></html>
    """
    got = extract_from_html(html, "https://glowshop.com")
    assert "buyer@glowshop.com" in got["emails"]
    assert "nospam@example.com" not in got["emails"]
    assert got["instagram"] == "glowshop"
    assert "Anua" in got["brands"]
    assert got["price_min"] == 24
    assert got["carries_kbeauty"] is True
    assert got["accepts_new_brands"] is True


def test_seed_urls_starts_at_homepage():
    assert seed_urls("https://www.glow.example/about")[0] == "https://glow.example/"
    assert "https://glow.example/contact" in seed_urls("glow.example")


def test_keeps_maternity_stores_and_clinics_and_drops_chains():
    baby = _place(name="Little Bean Baby", fsq_category_ids=["52f2ab2ebcbc57f1066b8b32"], fsq_category_labels=["Baby Store"])
    clinic = _place(name="Downtown Maternity", fsq_category_ids=["56aa371be4b08b9a8d5734ff"], fsq_category_labels=["Maternity Clinic"])
    named = _place(name="Motherhood Maternity", fsq_category_ids=["4bf58dd8d48988d108951735"], fsq_category_labels=["Women's Store"])
    chain = _place(name="Buy Buy Baby", fsq_category_ids=["52f2ab2ebcbc57f1066b8b32"], fsq_category_labels=["Baby Store"])
    salon = _place(name="Cut & Color", fsq_category_ids=["4bf58dd8d48988d110951735"], fsq_category_labels=["Hair Salon"])
    assert keep_maternity_place(baby)
    assert keep_maternity_place(clinic)
    assert keep_maternity_place(named)
    assert not keep_maternity_place(chain)
    assert not keep_maternity_place(salon)
    ranked = rank_maternity_places([baby, clinic], cap=10)
    assert ranked[0]["segment"] == "maternity"
    assert ranked[0]["name"] == "Downtown Maternity"


def test_robots_skip_and_ssrf_host_reject():
    robots = "User-agent: *\nDisallow: /vendors\n"
    assert parse_robots(robots, "https://shop.example/")
    assert not parse_robots(robots, "https://shop.example/vendors")
    assert allowed_by_robots(None, "https://shop.example/")
    assert public_host("https://glow.example") == "glow.example"
    assert public_host("localhost") is None
    assert public_host("127.0.0.1") is None
    assert public_host("shop.local") is None
    assert public_host("192.168.1.9") is None
