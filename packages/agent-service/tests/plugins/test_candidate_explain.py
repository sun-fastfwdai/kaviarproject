"""``candidate_explain`` names the keyword that found a creator.

A creator the user selected is promoted to a campaign creator row before
outreach. The explanation must still say which keyword found them and where
they are, which live on the sourcing row, not the influencer row.
"""

from __future__ import annotations

import json
import os
import sys
from types import SimpleNamespace

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))

from ascent.plugins.loader import loaded_plugins  # noqa: E402


def _tools():
    return next(p for p in loaded_plugins() if p.key == "creator-ops").module._tools


def _candidate(**over):
    base = {
        "handle": "itzia.i.a",
        "platform": "tiktok",
        "source": "own:ugc",
        "comboLabel": "ugc",
        "followers": 8278,
        "engagementRate": 0.06,
        "tags": ["lifestyle", "travel"],
        "emailStatus": "found",
        "swipe": "liked",
        "metro": None,
        "city": "los angeles",
    }
    base.update(over)
    return base


async def _explain(monkeypatch, body):
    tools = _tools()
    calls = []

    async def fake_call(method, path, payload=None, **_):
        calls.append((method, path))
        return 200, body

    monkeypatch.setattr(tools, "_json_call", fake_call)
    out = await tools._candidate_explain({"handle": "itzia.i.a"}, SimpleNamespace(campaign_id="camp-1"))
    return json.loads(out)["facts"], calls


async def test_a_promoted_creator_still_says_which_keyword_found_them(monkeypatch):
    body = {
        "person": {"kind": "ci", "tier": "nano", "metro": "LA"},
        "email": "itzia@example.com",
        "ci": {"influencer": {"handle": "itzia.i.a"}},
        "candidate": _candidate(),
    }
    facts, calls = await _explain(monkeypatch, body)
    assert calls == [("GET", "/api/internal/campaigns/camp-1/creators/itzia.i.a")]
    assert facts["foundBy"] == "ugc"
    assert facts["metro"] == "LA"
    assert facts["hasEmail"] is True


async def test_own_source_without_a_label_falls_back_to_the_keyword(monkeypatch):
    body = {"person": {"kind": "candidate", "metro": None}, "candidate": _candidate(comboLabel=None)}
    facts, _ = await _explain(monkeypatch, body)
    assert facts["foundBy"] == "ugc"
    assert facts["metro"] == "los angeles"
