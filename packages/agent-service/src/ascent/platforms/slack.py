"""Slack adapter (Socket Mode).

Trimmed from hermes-agent `plugins/platforms/slack/adapter.py`: connect via
slack-bolt AsyncApp + Socket Mode, normalize `message` / `app_mention` events
into ``MessageEvent``, and send replies (in-thread when the message was in a
thread). The "typing indicator" is a best-effort reaction on the user's message.
"""

from __future__ import annotations

import logging
import os

from slack_bolt.adapter.socket_mode.async_handler import AsyncSocketModeHandler
from slack_bolt.async_app import AsyncApp

from ..session_keys import SessionSource
from .base import BasePlatformAdapter, MessageEvent

logger = logging.getLogger("ascent.slack")

_THINKING_REACTION = "hourglass_flowing_sand"


def _async_app(bot_token: str) -> AsyncApp:
    """Single-workspace Socket Mode bot.

    Bolt auto-enables a file InstallationStore when ``SLACK_CLIENT_ID`` /
    ``SLACK_CLIENT_SECRET`` are in the environment. Those vars belong to the
    web app's tenant Connect OAuth, not this process — hide them for the
    constructor so ``token=`` is used.
    """
    saved_id = os.environ.pop("SLACK_CLIENT_ID", None)
    saved_secret = os.environ.pop("SLACK_CLIENT_SECRET", None)
    try:
        return AsyncApp(token=bot_token)
    finally:
        if saved_id is not None:
            os.environ["SLACK_CLIENT_ID"] = saved_id
        if saved_secret is not None:
            os.environ["SLACK_CLIENT_SECRET"] = saved_secret


class SlackAdapter(BasePlatformAdapter):
    def __init__(self, bot_token: str, app_token: str, require_mention_in_channels: bool = True) -> None:
        super().__init__()
        self._bot_token = bot_token
        self._app_token = app_token
        self._require_mention_in_channels = require_mention_in_channels
        self._app = _async_app(bot_token)
        self._socket = AsyncSocketModeHandler(self._app, app_token)
        self._bot_user_id: str | None = None
        # Remember each user message ts so we can toggle the thinking reaction.
        self._last_ts: dict[str, str] = {}
        self._register()

    def _register(self) -> None:
        @self._app.event("message")
        async def _on_message(event: dict, body: dict) -> None:  # type: ignore[no-untyped-def]
            await self._on_slack_event(event, mentioned=False)

        @self._app.event("app_mention")
        async def _on_mention(event: dict, body: dict) -> None:  # type: ignore[no-untyped-def]
            await self._on_slack_event(event, mentioned=True)

    async def _on_slack_event(self, event: dict, mentioned: bool) -> None:
        # Ignore bot messages / edits / non-user subtypes to avoid loops.
        if event.get("bot_id") or event.get("subtype"):
            return
        user_id = event.get("user")
        if not user_id or user_id == self._bot_user_id:
            return

        channel = event.get("channel", "")
        channel_type = event.get("channel_type")  # "im" for DMs
        text = self._strip_mention(event.get("text", ""))
        thread_ts = event.get("thread_ts")
        message_ts = event.get("ts")

        is_dm = channel_type == "im"
        chat_type = "dm" if is_dm else "channel"

        # In channels, only respond when mentioned (mention-gating), unless it's
        # a thread the bot is already part of. DMs always respond.
        if not is_dm and self._require_mention_in_channels and not mentioned:
            return

        source = SessionSource(
            platform="slack",
            chat_type=chat_type,
            chat_id=channel,
            thread_id=thread_ts,
            user_id=user_id,
        )
        if message_ts:
            self._last_ts[self._reaction_key(source)] = message_ts

        await self._dispatch(MessageEvent(text=text, source=source, message_id=message_ts, mentioned=mentioned))

    def _strip_mention(self, text: str) -> str:
        if not self._bot_user_id:
            return text
        return text.replace(f"<@{self._bot_user_id}>", "").strip()

    @staticmethod
    def _reaction_key(source: SessionSource) -> str:
        return f"{source.chat_id}:{source.thread_id or ''}"

    async def connect(self) -> None:
        auth = await self._app.client.auth_test()
        self._bot_user_id = auth.get("user_id")
        logger.info("Slack connected as bot user %s", self._bot_user_id)
        await self._socket.start_async()

    async def disconnect(self) -> None:
        try:
            await self._socket.close_async()
        except Exception:  # noqa: BLE001 - best-effort shutdown
            logger.debug("slack handler close failed", exc_info=True)

    async def send(self, source: SessionSource, text: str) -> None:
        kwargs: dict = {"channel": source.chat_id, "text": text}
        if source.thread_id:
            kwargs["thread_ts"] = source.thread_id
        await self._app.client.chat_postMessage(**kwargs)

    async def typing(self, source: SessionSource, on: bool) -> None:
        ts = self._last_ts.get(self._reaction_key(source))
        if not ts:
            return
        try:
            if on:
                await self._app.client.reactions_add(
                    channel=source.chat_id, timestamp=ts, name=_THINKING_REACTION
                )
            else:
                await self._app.client.reactions_remove(
                    channel=source.chat_id, timestamp=ts, name=_THINKING_REACTION
                )
        except Exception:  # noqa: BLE001 - reactions are best-effort
            logger.debug("slack reaction toggle failed", exc_info=True)
