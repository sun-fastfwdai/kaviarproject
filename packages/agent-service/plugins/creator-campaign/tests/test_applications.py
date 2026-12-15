"""Signup submissions Kaya reads never include payment ciphertext."""

from __future__ import annotations

import importlib.util
from datetime import datetime, timezone
from pathlib import Path

_PATH = Path(__file__).resolve().parents[1] / "applications.py"
_spec = importlib.util.spec_from_file_location("applications", _PATH)
applications = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(applications)


def test_shapes_a_submission_and_drops_payment_ciphertext():
    row = {
        "id": "sub-1",
        "campaign_influencer_id": "ci-1",
        "full_name": "Mina Park",
        "email": "mina@example.com",
        "phone": "555-0100",
        "handle": "mina",
        "platform": "tiktok",
        "channels": '[{"platform": "tiktok", "handle": "@mina"}]',
        "address": {
            "name": "Mina Park",
            "line1": "1 Main St",
            "city": "Butte",
            "state": "MT",
            "country": "US",
            "postalCode": "59701",
        },
        "future_campaigns": True,
        "has_payment": True,
        "via": "open",
        "submitted_at": datetime(2026, 9, 28, 17, 0, tzinfo=timezone.utc),
        "payment_details": "ciphertext-must-not-leak",
    }
    shaped = applications.application_from_row(row)
    assert shaped["handle"] == "mina"
    assert shaped["channels"] == [{"platform": "tiktok", "handle": "mina"}]
    assert shaped["address"]["postalCode"] == "59701"
    assert shaped["futureCampaigns"] is True
    assert shaped["hasPayment"] is True
    assert shaped["via"] == "open"
    assert shaped["submittedAt"].startswith("2026-09-28")
    assert "payment_details" not in shaped
    assert "ciphertext" not in str(shaped)


def test_separates_an_invited_confirmation_from_an_open_application():
    def shape(via):
        return applications.application_from_row(
            {
                "id": "sub-2",
                "campaign_influencer_id": "ci-2",
                "full_name": None,
                "email": None,
                "phone": None,
                "handle": "mina",
                "platform": "tiktok",
                "channels": None,
                "address": None,
                "future_campaigns": False,
                "has_payment": False,
                "via": via,
                "submitted_at": None,
            }
        )

    assert shape("invite")["via"] == "invite"
    assert shape("open")["via"] == "open"
    # Rows written before the two were told apart, and anything unrecognised,
    # read as the open link — the claim we can always stand behind.
    assert shape(None)["via"] == "open"
    assert shape("something-else")["via"] == "open"
