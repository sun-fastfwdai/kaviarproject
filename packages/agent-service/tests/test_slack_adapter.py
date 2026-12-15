"""Slack adapter wiring: Socket Mode handler must survive set_message_handler."""

from __future__ import annotations

import os

import pytest

from ascent.platforms.slack import SlackAdapter, _async_app


@pytest.mark.asyncio
async def test_socket_handler_survives_message_handler_bind() -> None:
    adapter = SlackAdapter(bot_token="xoxb-test", app_token="xapp-test")

    async def on_message(event) -> None:  # noqa: ANN001
        return None

    adapter.set_message_handler(on_message)
    assert adapter._handler is on_message
    assert hasattr(adapter._socket, "start_async")
    await adapter.disconnect()


def test_async_app_ignores_oauth_env(monkeypatch) -> None:
    monkeypatch.setenv("SLACK_CLIENT_ID", "cid")
    monkeypatch.setenv("SLACK_CLIENT_SECRET", "secret")
    app = _async_app("xoxb-test")
    assert os.environ["SLACK_CLIENT_ID"] == "cid"
    assert os.environ["SLACK_CLIENT_SECRET"] == "secret"
    assert app._async_oauth_flow is None
    assert app.client.token == "xoxb-test"
