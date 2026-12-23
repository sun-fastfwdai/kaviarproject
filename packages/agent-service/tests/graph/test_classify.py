"""Bio tagging: the whole crawl's data quality rests on these regexes.

Cases come from the real @sonia.raee dump, so a change that quietly stops
recognising "los angeles" or a 📍-prefixed city shows up here rather than as a
column of NULLs three thousand accounts later.
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))

from ascent.graph.classify import classify, extract_email, is_target, metro_of  # noqa: E402


def test_la_bio_from_dump() -> None:
    tags = classify(
        "RACHEL life | beauty | giggles",
        "giggling about life | serious about beauty\n🏠homebody who still needs a good outfit\n"
        "📍los angeles\n📩 rachel.haynes012@gmail.com",
    )
    assert tags.metro == "la"
    assert tags.city == "los angeles"
    assert tags.is_beauty
    assert not tags.is_ugc
    assert tags.email == "rachel.haynes012@gmail.com"
    assert "fashion" in tags.topics


def test_ugc_from_name_not_only_bio() -> None:
    tags = classify(
        "amanda | ugc & lifestyle ◡̈",
        "27 | san francisco 🌁✨\nhelping you start your ugc journey\n💌 byamandaleee@gmail.com",
    )
    assert tags.is_ugc
    assert tags.metro == "california"
    assert tags.city == "san francisco"


def test_miami_and_nyc() -> None:
    assert metro_of("skincare girlie 📍miami, fl") == ("miami", "miami")
    assert metro_of("nyc based mua") == ("new york", "new_york")
    assert metro_of("brooklyn ✨") == ("new york", "new_york")


def test_a_salon_is_a_beauty_business_and_a_creator_is_not() -> None:
    """A false 'business' drops a creator from the target, so these stay strict."""
    businesses = [
        ("Lash Lounge Dallas", "📍dallas, tx\nbook now on vagaro\nhello@lashlounge.com"),
        ("Glow Studio", "licensed esthetician | accepting new clients | 📍miami"),
        ("Nails by Kim", "nail tech 📍houston\nwalk-ins welcome"),
        ("Brow Bar", "brow salon 📍austin\nby appointment only"),
        ("Suite 4", "hair salon\n1234 main st, dallas tx"),
    ]
    for name, bio in businesses:
        tags = classify(name, bio)
        assert tags.is_beauty_business, f"expected a business: {name!r} / {bio!r}"

    creators = [
        ("RACHEL life | beauty | giggles", "📍los angeles\n📩 rachel.haynes012@gmail.com"),
        ("skincare diaries", "grwm skincare routines 📍austin me@gmail.com"),
        ("mua maya", "makeup artist | beauty content 📍nyc collab: maya@gmail.com"),
        ("fragrance guy", "perfume reviews 📍chicago"),
    ]
    for name, bio in creators:
        tags = classify(name, bio)
        assert not tags.is_beauty_business, f"a creator was flagged as a business: {name!r}"


def test_a_ugc_creator_who_also_takes_bookings_is_still_a_target() -> None:
    tags = classify(
        "jayne | ugc",
        "ugc creator 📍los angeles\nbook now for brand content\njayneugc@gmail.com",
    )
    assert tags.is_ugc and tags.is_beauty_business
    assert is_target(
        is_ugc=tags.is_ugc,
        is_beauty=tags.is_beauty,
        is_beauty_business=tags.is_beauty_business,
        geo="us",
    )


def test_small_city_is_kept_as_other_not_dropped() -> None:
    tags = classify("Dezdyani", "HAIR & BEAUTY | UGC CREATOR\n✉️ Dezdyani@gmail.com\nDALLAS, TX")
    assert tags.metro == "other"
    assert tags.city == "dallas"
    assert tags.is_ugc and tags.is_beauty


def test_non_us_city_is_intl_not_other() -> None:
    """`other` is the fallback pool we seed from, so it has to mean US.

    Toronto and London used to land in `other`, which would send the crawl
    abroad the moment the target metros ran dry.
    """
    assert metro_of("mua based in toronto") == ("toronto", "intl")
    assert metro_of("london beauty creator") == ("london", "intl")
    assert metro_of("chicago ugc creator") == ("chicago", "other")


def test_unknown_location_leaves_both_null() -> None:
    tags = classify("CRISTAL DANIELA", "your beauty BFF 💘⭐️\n💌 bycristaldaniela@gmail.com")
    assert tags.city is None
    assert tags.metro is None
    assert tags.is_beauty


def test_bare_la_needs_a_qualifier() -> None:
    # "la" is a Spanish article; only accept it next to the state, a pin, or "based".
    assert metro_of("la vida es bella")[1] is None
    assert metro_of("la, ca 📍")[1] == "la"
    assert metro_of("based in socal")[1] == "la"
    assert metro_of("ugc creator 📍LA") == ("los angeles", "la")
    assert metro_of("LA 📍 collabs open") == ("los angeles", "la")


def test_pin_and_state_codes_fill_the_gaps() -> None:
    # Real bios the first pass left NULL because the city was abbreviated.
    assert metro_of("📍AZ") == ("arizona", "other")
    assert metro_of("📍CA messy mom") == ("california", "california")
    assert metro_of("Rgv, Tx 📍")[0] == "rio grande valley"
    assert metro_of("📍 Metro Detroit, MI") == ("detroit", "other")
    assert metro_of("UGC Creator |📍St. Aug, FL") == ("st augustine", "other")
    assert metro_of("Filipina based in📍San Antonio, TX") == ("san antonio", "other")
    assert metro_of("NJ📍") == ("new jersey", "other")
    assert metro_of("📍 : Baltimore, MD") == ("baltimore", "other")
    assert metro_of("📍Raleigh,NC") == ("raleigh", "other")
    assert metro_of("📍 MIA") == ("miami", "miami")
    assert metro_of("beverly hills mua") == ("los angeles", "la")
    assert metro_of("📍Brisbane, Australia") == ("brisbane", "intl")


def test_ambiguous_state_codes_need_a_pin() -> None:
    # `or` / `in` / `ok` are English words; without a pin they must not fire.
    assert metro_of("beauty or lifestyle")[1] is None
    assert metro_of("creator, in love with skincare")[1] is None
    assert metro_of("ok ready for collabs")[1] is None
    assert metro_of("📍OR") == ("oregon", "other")
    assert metro_of("📍IN") == ("indiana", "other")


def test_email_prefers_personal_over_role_address() -> None:
    assert extract_email("collabs: info@agency.com or sierra.scali@gmail.com") == "sierra.scali@gmail.com"
    assert extract_email("info@agency.com only") == "info@agency.com"
    assert extract_email("no contact here") is None


def test_email_strips_trailing_punctuation() -> None:
    assert extract_email("dm or email me@example.com.") == "me@example.com"


def test_collab_address_counts_as_ugc() -> None:
    # Three of the 385 dumped creators only signal UGC through the email handle.
    tags = classify("Emma", "60kgs down / lifestyle and yaps 🩵\n💌emmaromajayneugc@gmail.com")
    assert tags.is_ugc


def test_tt_seller_flag_adds_shop_topic() -> None:
    tags = classify("shop girl", "daily hauls", tt_seller=True)
    assert "tiktok_shop" in tags.topics
