"""AscentRunner — the thin message loop.

Wires Slack -> session -> agent loop -> Slack:

  auth -> slash? -> busy? -> load session+history -> agent turn -> reply
       -> persist -> release -> drain queue

The LLM+tool loop runs locally in-process via :class:`AgentManager`.
Concurrency is one in-flight turn per session_key with a FIFO queue and
best-effort ``/stop`` (which interrupts the running turn).
"""

from __future__ import annotations

import logging

from .agent.ai_agent import AgentManager
from .concurrency import TurnManager
from .config import Config
from .platforms.base import BasePlatformAdapter, MessageEvent
from .session_keys import build_session_key
from .session_store import SessionRecord, SessionStore
from .slash import SLASH_HELP, parse_slash

logger = logging.getLogger("ascent.runner")


class AscentRunner:
    def __init__(
        self,
        config: Config,
        adapter: BasePlatformAdapter,
        store: SessionStore,
        manager: AgentManager,
        require_allowlist: bool = True,
    ) -> None:
        self._config = config
        self._adapter = adapter
        self._store = store
        self._manager = manager
        # HTTP turns are already authenticated by the api-gateway (JWT), so that
        # runner opts out of the Slack user allowlist.
        self._require_allowlist = require_allowlist
        self._turns: TurnManager[MessageEvent] = TurnManager()
        adapter.set_message_handler(self.handle)

    def request_stop(self, session_key: str) -> bool:
        """Best-effort stop of the in-flight turn for a session (HTTP `/stop`)."""
        was_active = self._turns.request_stop(session_key)
        self._manager.interrupt(session_key)
        return was_active

    async def handle(self, event: MessageEvent) -> None:
        text = (event.text or "").strip()
        if not text:
            return

        if self._require_allowlist and not self._config.user_allowed(event.source.user_id):
            logger.info("ignoring message from unauthorized user %s", event.source.user_id)
            return

        session = await self._store.get_or_create(event.source)
        session_key = session.session_key

        # HTTP sessions carry the bound campaign in the session source (thread_id).
        # Bind it once so the tool context sees it (Slack uses /campaign instead).
        # Only for a profile whose thread_id *is* a campaign: a store threads on
        # its slug and a research chat on its brief id.
        if (
            event.source.platform == "http"
            and self._manager.profile_for(session).thread_role == "campaign"
            and event.source.thread_id
            and session.campaign_id != event.source.thread_id
        ):
            if not await self._store.bind_campaign(session_key, event.source.thread_id):
                # Running the turn unbound would let the agent start a brief
                # that is written nowhere, so a screen on a campaign that no
                # longer exists is told to go back rather than answered.
                logger.warning(
                    "session %s asked for unknown campaign %s",
                    session_key,
                    event.source.thread_id,
                )
                await self._adapter.send(
                    event.source,
                    "이 캠페인을 찾을 수 없습니다. 캠페인 목록에서 다시 열어 주세요.",
                )
                return
            self._manager.invalidate(session_key)
            session = await self._store.get_or_create(event.source)

        # Slash commands bypass the busy guard (so /stop works mid-turn).
        command = parse_slash(text)
        if command is not None:
            await self._handle_slash(event, session, command)
            return

        # One in-flight turn per session; queue the rest.
        if not self._turns.try_acquire(session_key):
            if self._config.busy_mode == "interrupt":
                self._turns.request_stop(session_key)
                self._manager.interrupt(session_key)
            depth = self._turns.enqueue(session_key, event)
            logger.info("session %s busy; queued message (depth=%d)", session_key, depth)
            return

        await self._run_turn_and_drain(event, session)

    async def _run_turn_and_drain(self, event: MessageEvent, session: SessionRecord) -> None:
        session_key = session.session_key
        current_event: MessageEvent | None = event
        current_session = session
        try:
            while current_event is not None:
                await self._process_turn(current_event, current_session)
                nxt = self._turns.pop_next(session_key)
                if nxt is None:
                    break
                current_event = nxt
                # Re-read the session (campaign binding may have changed between turns).
                current_session = await self._store.get_or_create(current_event.source)
        finally:
            self._turns.release(session_key)

    async def _process_turn(self, event: MessageEvent, session: SessionRecord) -> None:
        await self._adapter.typing(event.source, True)
        try:
            history = await self._store.load_history(session.session_id, self._config.history_limit)
            await self._store.append_message(session.session_id, "user", event.text, event.message_id)

            logger.info(
                "turn session=%s campaign=%s user=%s",
                session.session_key,
                session.campaign_id or "-",
                (event.text or "").replace("\n", " ")[:240],
            )
            source = event.source

            def on_event(progress: dict) -> None:
                self._adapter.progress(source, progress)

            result = await self._manager.run_turn(
                session=session,
                user_message=event.text,
                history=history,
                slack_channel=event.source.chat_id,
                on_event=on_event,
                caller=getattr(event.source, "caller", "human"),
            )

            text = result.reply or "(no response)"
            for run_id in result.delegated_run_ids:
                if str(run_id).startswith("discovery-"):
                    text = f"{text}\n\n_(Discovery Specialist `{run_id}`)_"
                else:
                    text = f"{text}\n\n_(started outreach run `{run_id}` — drafts still need approval)_"

            await self._store.append_message(session.session_id, "assistant", text)
            await self._adapter.send(event.source, text)
        except Exception as exc:  # noqa: BLE001 - surface failures to the chat
            logger.exception("turn failed for session %s", session.session_key)
            await self._adapter.send(event.source, f"Sorry — something went wrong handling that. ({exc})")
        finally:
            await self._adapter.typing(event.source, False)

    async def _handle_slash(self, event: MessageEvent, session: SessionRecord, command) -> None:  # type: ignore[no-untyped-def]
        source = event.source
        if command.name == "help":
            await self._adapter.send(source, SLASH_HELP)
            return

        if command.name == "campaign":
            if not command.arg:
                await self._adapter.send(source, "Usage: /campaign <campaign-uuid>")
                return
            if not await self._store.bind_campaign(session.session_key, command.arg):
                await self._adapter.send(source, f"No campaign `{command.arg}`. Nothing was bound.")
                return
            self._manager.invalidate(session.session_key)  # rebuild prompt with new binding
            await self._adapter.send(source, f"Bound this chat to campaign `{command.arg}`.")
            return

        if command.name == "new":
            self._turns.clear_queue(session.session_key)
            await self._store.rotate_session(session.session_key)
            self._manager.invalidate(session.session_key)
            await self._adapter.send(source, "Started a fresh conversation. Previous history is cleared.")
            return

        if command.name == "stop":
            was_active = self._turns.request_stop(session.session_key)
            self._manager.interrupt(session.session_key)
            await self._adapter.send(source, "Stopped." if was_active else "Nothing was running.")
            return

        if command.name == "status":
            # Route a synthesized status question through the normal turn path.
            status_event = MessageEvent(
                text="Give me a quick funnel status for the bound campaign.",
                source=source,
                message_id=event.message_id,
            )
            if not self._turns.try_acquire(session.session_key):
                self._turns.enqueue(session.session_key, status_event)
                return
            await self._run_turn_and_drain(status_event, session)
            return

    def build_session_key(self, event: MessageEvent) -> str:
        return build_session_key(event.source)
