"""Kay's internal routes need the shared token. Preview also needs the Vercel bypass."""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from ascent.kay_http import kay_headers  # noqa: E402


def test_kay_headers_send_the_internal_token(monkeypatch) -> None:
    monkeypatch.setenv("KAY_INTERNAL_TOKEN", "tok")
    monkeypatch.delenv("VERCEL_AUTOMATION_BYPASS_SECRET", raising=False)
    assert kay_headers() == {"x-kay-internal-token": "tok"}


def test_kay_headers_send_the_preview_bypass(monkeypatch) -> None:
    monkeypatch.setenv("KAY_INTERNAL_TOKEN", "tok")
    monkeypatch.setenv("VERCEL_AUTOMATION_BYPASS_SECRET", "bypass")
    assert kay_headers() == {
        "x-kay-internal-token": "tok",
        "x-vercel-protection-bypass": "bypass",
    }


def test_kay_headers_omit_empty_secrets(monkeypatch) -> None:
    monkeypatch.delenv("KAY_INTERNAL_TOKEN", raising=False)
    monkeypatch.delenv("VERCEL_AUTOMATION_BYPASS_SECRET", raising=False)
    assert kay_headers() == {}
