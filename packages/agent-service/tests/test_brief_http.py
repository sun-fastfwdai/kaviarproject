"""PATCH /v1/creator-campaign/brief — the screen saving a brief field.

The route's whole job is to reach ``campaign_brief_update`` without a model
turn, so what is worth pinning is the handover: that the campaign and the edit
arrive as the handler's own arguments, that the context it is given is the one
``_select_store`` recognises as Postgres (otherwise the edit lands in a file
nobody reads), and that a refusal comes back as a status the form can act on.
"""

from __future__ import annotations

import json
from typing import Any

import pytest
from aiohttp.test_utils import TestClient, TestServer

from ascent.platforms import brief_http
from ascent.platforms.http import HttpAdapter

CAMPAIGN = "11111111-1111-1111-1111-111111111111"


async def _client() -> TestClient:
    client = TestClient(TestServer(HttpAdapter(port=0).build_app()))
    await client.start_server()
    return client


@pytest.fixture
def handler(monkeypatch):
    """Stand in for the plugin handler and record what the route handed it."""
    seen: dict[str, Any] = {}
    reply: dict[str, Any] = {"campaign_id": CAMPAIGN, "changed": ["budget"]}

    async def fake(args, **kw):
        seen["args"] = args
        seen["kw"] = kw
        return json.dumps(reply)

    monkeypatch.setattr(brief_http, "_load_handler", lambda: fake)
    monkeypatch.setattr(brief_http, "_brief_pool", _fake_pool)
    seen["reply"] = reply
    return seen


async def _fake_pool() -> Any:
    return object()


async def test_an_edit_reaches_the_plugin_handler(handler) -> None:
    client = await _client()
    try:
        resp = await client.patch(
            "/v1/creator-campaign/brief",
            json={"campaignId": CAMPAIGN, "fields": {"budget": "$2,000"}},
            headers={"x-user-id": "u1"},
        )
        body = await resp.json()
    finally:
        await client.close()

    assert resp.status == 200
    assert body["changed"] == ["budget"]
    assert handler["args"]["fields"] == {"budget": "$2,000"}
    # The bound campaign has to come through `kw`, not the body the model would
    # have written: `_resolve_campaign_id` prefers it over anything in `args`.
    assert handler["kw"]["campaign_id"] == CAMPAIGN


async def test_the_context_is_one_the_plugin_stores_in_postgres(handler) -> None:
    """A ctx the plugin does not recognise silently writes to the file store."""
    client = await _client()
    try:
        await client.patch(
            "/v1/creator-campaign/brief",
            json={"campaignId": CAMPAIGN, "fields": {"budget": "$2,000"}},
            headers={"x-user-id": "u1"},
        )
    finally:
        await client.close()

    ctx = handler["kw"]["ctx"]
    assert ctx.campaign_id == CAMPAIGN
    assert ctx.store.pool is not None

    # Asked of the plugin itself rather than restated here: this is the branch
    # that decides Postgres over a local file, and it is the plugin's to change.
    plugin = brief_http._load_plugin()
    assert isinstance(
        plugin._select_store(CAMPAIGN, {"ctx": ctx}), plugin.store_mod.PostgresBriefStore
    )


async def test_a_refused_edit_is_422_not_200(handler, monkeypatch) -> None:
    """A brief that would break a play's rule is something the form shows."""

    async def refusing(args, **kw):
        return json.dumps({"reasons": {"compensation": "paid play needs a rate"}})

    monkeypatch.setattr(brief_http, "_load_handler", lambda: refusing)
    client = await _client()
    try:
        resp = await client.patch(
            "/v1/creator-campaign/brief",
            json={"campaignId": CAMPAIGN, "fields": {"compensation": ""}},
            headers={"x-user-id": "u1"},
        )
        body = await resp.json()
    finally:
        await client.close()

    assert resp.status == 422
    assert body["reasons"]["compensation"]


async def test_a_campaign_with_no_brief_is_404_not_422(handler, monkeypatch) -> None:
    """Nothing to edit yet is a different problem from an edit we rejected."""

    async def missing(args, **kw):
        return json.dumps({"error": "no_brief", "campaign_id": CAMPAIGN})

    monkeypatch.setattr(brief_http, "_load_handler", lambda: missing)
    client = await _client()
    try:
        resp = await client.patch(
            "/v1/creator-campaign/brief",
            json={"campaignId": CAMPAIGN, "fields": {"budget": "$1"}},
            headers={"x-user-id": "u1"},
        )
    finally:
        await client.close()

    assert resp.status == 404


async def test_a_partial_save_is_not_reported_as_a_rejection(handler, monkeypatch) -> None:
    """`refused` rides along with a save that happened — losing it would make
    the form throw away text the brief already holds."""

    async def partial(args, **kw):
        return json.dumps({"changed": ["budget"], "refused": ["objective"]})

    monkeypatch.setattr(brief_http, "_load_handler", lambda: partial)
    client = await _client()
    try:
        resp = await client.patch(
            "/v1/creator-campaign/brief",
            json={"campaignId": CAMPAIGN, "fields": {"budget": "$1"}, "unset": ["objective"]},
            headers={"x-user-id": "u1"},
        )
        body = await resp.json()
    finally:
        await client.close()

    assert resp.status == 200
    assert body["refused"] == ["objective"]


async def test_an_anonymous_edit_is_refused(handler) -> None:
    client = await _client()
    try:
        resp = await client.patch(
            "/v1/creator-campaign/brief",
            json={"campaignId": CAMPAIGN, "fields": {"budget": "$1"}},
        )
    finally:
        await client.close()

    assert resp.status == 401
    assert "args" not in handler


async def test_an_edit_without_a_campaign_is_refused(handler) -> None:
    client = await _client()
    try:
        resp = await client.patch(
            "/v1/creator-campaign/brief",
            json={"fields": {"budget": "$1"}},
            headers={"x-user-id": "u1"},
        )
    finally:
        await client.close()

    assert resp.status == 400
    assert "args" not in handler


async def test_an_empty_edit_is_refused_before_the_database(handler) -> None:
    client = await _client()
    try:
        resp = await client.patch(
            "/v1/creator-campaign/brief",
            json={"campaignId": CAMPAIGN},
            headers={"x-user-id": "u1"},
        )
    finally:
        await client.close()

    assert resp.status == 400
    assert "args" not in handler
