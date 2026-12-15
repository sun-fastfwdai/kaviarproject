"""Form plugin: present / get / clear, and projection from a final brief only."""

from __future__ import annotations

import asyncio
import importlib.util
import json
import sys
from pathlib import Path

import pytest

PLUGIN_DIR = Path(__file__).resolve().parent.parent


def _load():
    name = "form_plugin_under_test"
    if name in sys.modules:
        return sys.modules[name]
    spec = importlib.util.spec_from_file_location(name, PLUGIN_DIR / "__init__.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def plugin(tmp_path, monkeypatch):
    monkeypatch.setenv("HERMES_HOME", str(tmp_path / "hermes"))
    return _load()


def _call(handler, args, **kw):
    return json.loads(asyncio.run(handler(args, session_id="sess-form", task_id="t", **kw)))


class _Ctx:
    def __init__(self):
        self.events = []

    def on_event(self, event):
        self.events.append(event)


def _seed_record(plugin):
    """A stored document the raw present tool can attach to."""
    store = plugin._select_store("sess-form", {})
    asyncio.run(
        store.save(
            {
                "campaign_id": "sess-form",
                "status": "final",
                "fields": {"brand": "Melixir", "budget": "$3,000"},
                "sources": {"brand": "site", "budget": "user"},
                "criteria": {},
            }
        )
    )


def test_present_get_clear_bumps_revision_and_emits(plugin):
    _seed_record(plugin)
    ctx = _Ctx()
    groups = [
        {
            "key": "campaign",
            "title": "캠페인",
            "fields": [{"id": "budget", "label": "예산", "value": "$3,000", "source": "user"}],
        }
    ]
    first = _call(plugin.handle_form_present, {"groups": groups}, ctx=ctx)
    assert first["ok"] is True and first["revision"] == 1 and first["mode"] == "readonly"
    second = _call(plugin.handle_form_present, {"title": "Campaign", "groups": groups}, ctx=ctx)
    assert second["revision"] == 2
    got = _call(plugin.handle_form_get, {})
    assert got["exists"] is True
    assert got["form"]["mode"] == "readonly"
    assert got["form"]["groups"][0]["fields"][0]["value"] == "$3,000"
    cleared = _call(plugin.handle_form_clear, {}, ctx=ctx)
    assert cleared["ok"] is True
    assert _call(plugin.handle_form_get, {})["exists"] is False
    kinds = [e["type"] for e in ctx.events]
    assert kinds == ["form.updated", "form.updated", "form.updated"]
    assert ctx.events[0]["revision"] == 1
    assert ctx.events[-1]["revision"] is None


def test_present_refuses_without_a_record(plugin):
    out = _call(plugin.handle_form_present, {"groups": [{"key": "a", "title": "A", "fields": []}]})
    assert out["error"] == "no_record"


def test_present_from_brief_refuses_a_proposal_and_projects_a_final_brief(plugin):
    store = plugin._select_store("camp-1", {})
    asyncio.run(store.save({"campaign_id": "camp-1", "status": "proposal", "proposal_text": "제안"}))
    refused = asyncio.run(plugin.present_from_brief(store, "camp-1"))
    assert refused["error"] == "not_final"

    asyncio.run(
        store.save(
            {
                "campaign_id": "camp-1",
                "status": "final",
                "fields": {
                    "brand": "Melixir",
                    "product": "립버터",
                    "budget": "$3,000",
                    "platforms": ["tiktok"],
                    "deliverables": "영상 1",
                    "timeline": "4주",
                },
                "sources": {"brand": "site", "budget": "user"},
                "criteria": {
                    "market": {"params": {}, "display": "미국", "source": "user"},
                    "gender": {"params": {"none": True}, "display": "제한 없음", "source": "user"},
                },
            }
        )
    )
    ctx = _Ctx()
    out = asyncio.run(plugin.present_from_brief(store, "camp-1", ctx=ctx))
    assert out["ok"] is True and out["revision"] == 1
    form = out["form"]
    assert form["mode"] == "readonly"
    campaign = next(g for g in form["groups"] if g["key"] == "campaign")
    budget = next(f for f in campaign["fields"] if f["id"] == "budget")
    assert budget["value"] == "$3,000" and budget["source"] == "user"
    brand = next(f for f in campaign["fields"] if f["id"] == "brand")
    assert brand["source"] == "site"
    creator = next(g for g in form["groups"] if g["key"] == "creator")
    gender = next(f for f in creator["fields"] if f["id"] == "gender")
    assert gender["none"] is True
    assert ctx.events == [{"type": "form.updated", "campaign_id": "camp-1", "revision": 1, "depth": 0}]


def test_terms_a_play_does_not_have_stay_on_the_form_as_fixed_rows(plugin):
    """Seeding has no revisions and no approval before posting. Saving clears
    them off the brief; the form says so instead of dropping the rows."""
    brief = {
        "campaign_id": "camp-1",
        "status": "final",
        "fields": {
            "brand": "Melixir",
            "budget": "$3,000",
            "campaign_type": "organic_ugc",
            "revision_rounds": None,
            "commission_rate": "10%",
        },
        "sources": {},
        "criteria": {},
    }
    campaign = plugin.project_brief(brief, revision=1)["groups"][0]["fields"]
    rows = {f["id"]: f for f in campaign}
    assert rows["revision_rounds"]["value"] == "None" and rows["revision_rounds"]["fixed"] is True
    assert rows["approval_required"]["value"] == "Not required" and rows["approval_required"]["fixed"] is True
    assert "source" not in rows["revision_rounds"]
    assert "commission_rate" not in rows


def test_paid_plus_affiliate_shows_the_commission_rate(plugin):
    """The stored type is influencer_partnership, which has no commission.
    The offer does, so the rate stays on the card."""
    brief = {
        "campaign_id": "camp-1",
        "status": "final",
        "fields": {
            "brand": "The Raume",
            "budget": "$1,000",
            "campaign_type": "influencer_partnership",
            "offers": ["paid", "affiliate"],
            "compensation": "$100 cash per creator",
            "commission_rate": "15%",
        },
        "sources": {"commission_rate": "user"},
        "criteria": {},
    }
    campaign = plugin.project_brief(brief, revision=1)["groups"][0]["fields"]
    rows = {f["id"]: f for f in campaign}
    assert rows["commission_rate"]["value"] == "15%"
    assert rows["compensation"]["value"] == "$100 cash per creator"

    paid = {**brief, "fields": {**brief["fields"], "campaign_type": "ad_creative", "approval_required": "yes"}}
    paid_rows = {f["id"]: f for f in plugin.project_brief(paid, revision=1)["groups"][0]["fields"]}
    assert paid_rows["approval_required"]["value"] == "yes" and "fixed" not in paid_rows["approval_required"]
    assert "revision_rounds" not in paid_rows


def test_the_brands_own_website_sits_right_under_the_brand(plugin):
    brief = {
        "campaign_id": "camp-1",
        "status": "final",
        "fields": {"brand": "The Raume", "brand_website": "https://theraume.com", "budget": "$3,000"},
        "sources": {"brand_website": "user"},
        "criteria": {},
    }
    ids = [f["id"] for f in plugin.project_brief(brief, revision=1)["groups"][0]["fields"]]
    assert ids[ids.index("brand") + 1] == "brand_website"

    unset = {**brief, "fields": {"brand": "The Raume", "budget": "$3,000"}}
    unset_ids = [f["id"] for f in plugin.project_brief(unset, revision=1)["groups"][0]["fields"]]
    assert "brand_website" not in unset_ids
