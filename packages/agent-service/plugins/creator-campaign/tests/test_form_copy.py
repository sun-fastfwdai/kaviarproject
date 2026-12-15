"""signup_form_write refuses copy a creator should not see."""

from __future__ import annotations

import importlib.util
from pathlib import Path

_PATH = Path(__file__).resolve().parents[1] / "form_copy.py"
_spec = importlib.util.spec_from_file_location("form_copy", _PATH)
form_copy = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(form_copy)

GOOD = {
    "title": "Royal Dessert Seeding",
    "memo": [
        "You receive one handmade confection set.",
        "Post one TikTok on your account.",
        "The form takes about two minutes.",
    ],
    "notes": [{"heading": "About the brand", "body": "A dessert house in Seoul."}],
    "brand": "Saenggwabang",
    "product": "One handmade confection set.",
}


def test_accepts_a_short_english_memo():
    assert form_copy.validate_signup_copy(GOOD, brief_text="one set", pays=False) is None


def test_refuses_an_empty_title():
    assert form_copy.validate_signup_copy({**GOOD, "title": "  "}) == "empty_title"


def test_refuses_a_fifth_memo_line():
    memo = GOOD["memo"] + ["And one more line.", "And another."]
    assert form_copy.validate_signup_copy({**GOOD, "memo": memo}) == "memo_too_long"


def test_refuses_hangul():
    assert form_copy.validate_signup_copy({**GOOD, "product": "수제약과"}) == "hangul"


def test_refuses_internal_planning():
    assert form_copy.validate_signup_copy({**GOOD, "brand": "Budget is $500"}) == "internal"


def test_refuses_payment_talk_when_the_offer_is_product_only():
    copy = {**GOOD, "memo": ["PayPal details are in the form."]}
    assert form_copy.validate_signup_copy(copy, pays=False) == "payment_without_money"


def test_allows_payment_talk_when_there_is_money():
    copy = {**GOOD, "memo": ["The $150 is sent by PayPal."]}
    brief = "compensation $150 PayPal"
    assert form_copy.validate_signup_copy(copy, brief_text=brief, pays=True) is None


def test_refuses_a_url_that_is_not_the_product():
    copy = {**GOOD, "notes": [{"heading": "Link", "body": "See https://example.com/other"}]}
    assert (
        form_copy.validate_signup_copy(copy, product_url="https://brand.com/item", brief_text="")
        == "url"
    )


def test_refuses_a_product_that_is_only_a_website():
    url = "https://brand.com"
    assert form_copy.validate_signup_copy({**GOOD, "product": url}, product_url=url) == "product_unnamed"
    assert form_copy.validate_signup_copy({**GOOD, "product": "  "}) == "product_unnamed"


def test_allows_the_product_url():
    url = "https://brand.com/item"
    copy = {**GOOD, "notes": [{"heading": "Link", "body": f"The product is {url}"}]}
    assert form_copy.validate_signup_copy(copy, product_url=url, brief_text=url) is None


def test_okay_and_ok_both_count_as_approval():
    text = (Path(__file__).resolve().parents[1] / "controller.py").read_text()
    assert '"오케이"' in text
    assert '"ok"' in text
    assert '"approve"' in text


def test_refuses_an_amount_the_brief_does_not_state():
    copy = {**GOOD, "product": "You receive $400."}
    assert form_copy.validate_signup_copy(copy, brief_text="product only", pays=False) == "amount_not_in_brief"


# The agreement under this copy says free product, no payment. The copy above
# it cannot say the opposite, so both read the rule from plays.py.
def test_refuses_paid_partnership_wording_on_a_gifted_campaign():
    copy = {**GOOD, "memo": ["This is a paid partnership with the brand."]}
    assert form_copy.validate_signup_copy(copy, gifted=True) == "paid_on_gifted"
    assert form_copy.validate_signup_copy(copy, gifted=False, pays=True) is None


def test_allows_the_copy_to_explain_the_platforms_own_label():
    copy = {
        **GOOD,
        "notes": [
            {
                "heading": "Disclosure",
                "body": 'TikTok labels the branded-content setting "Paid partnership".',
            }
        ],
    }
    assert form_copy.validate_signup_copy(copy, gifted=True) is None
