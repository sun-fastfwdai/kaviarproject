"""HTTP platform adapter — one chat endpoint per agent profile.

Exposes the same in-process agent loop as Slack over a tiny aiohttp server,
intended to sit behind the api-gateway (which authenticates the user with JWT and
injects an ``x-user-id`` header). Endpoints:

    POST /v1/{profile}/chat/stream  { message, ... } -> NDJSON progress events, then reply
    POST /v1/creator-campaign/chat                { message, campaignId? }  -> { reply }
    POST /v1/creator-campaign/stop                { campaignId? }           -> { stopped }
    GET  /v1/creator-campaign/market-research/{briefId}        -> saved brief
    GET  /v1/marketing/kit/{briefId}                           -> saved kit
    GET  /v1/marketing/asset/{name}                            -> produced file
    GET  /healthz                                              -> { ok: true }

There is one ``/chat/stream`` per loaded profile — ``/v1/creator-campaign/``,
``/v1/store/``, ``/v1/research/`` — all the same loop and the same event
contract. What differs is the session the request becomes: the profile supplies
the ``chat_type``, and its ``thread_role`` says which body field threads the
chat (``campaignId`` for the campaign chat, ``slug`` for a store, ``briefId``
for research). An unknown profile is a 404 from the router, because only
loaded profiles get a route.

Tools may add event types of their own: ``store.step`` carries a shop build's
log lines, ``research.step`` a market run's.

``kickoff`` (with no ``message``) makes the bot speak first: the adapter
substitutes that profile's ``KICKOFF.md`` as the user turn. A profile with no
kickoff file 400s. If the session already has an assistant reply (page revisit
/ refresh), the stream short-cuts to
``{"type":"reply","reply":<last assistant message>,"resumed":true}`` without
running the LLM — that needs a ``resume_provider`` (wired in ``__main__``).

``/chat/stream`` is what the web Campaign Manager panel uses: one JSON object per
line — ``{"type":"thinking","text":"♪ cueing..."}``,
``{"type":"tool.started",...}``, ``{"type":"tool.completed","line":"┊ 🔎 ..."}`` —
finishing with ``{"type":"reply","reply":"..."}`` (or ``{"type":"error",...}``).
Events come from :meth:`progress`, which the runner calls from inside the agent
loop (see ``BasePlatformAdapter.progress``).

Conversation-first intake is a chat kickoff on the creator-campaign profile
(``kickoff`` + ``KICKOFF.md``), not a separate HTTP contract. Identity comes from the gateway via ``x-user-id``; any user id in the body is
ignored. Each ``(user, campaign)`` pair maps to one durable session.

The runner replies by calling :meth:`send` (mirroring the Slack adapter). This
adapter correlates that reply back to the waiting HTTP request via a per-session
FIFO of futures: one turn per session at a time, follow-ups drain in order.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from collections import defaultdict, deque
from typing import Awaitable, Callable, Optional

from aiohttp import web

from ..agent.session_env import reset_turn_brand, set_turn_brand
from ..profiles import Profile, ProfileRegistry, load_profiles
from ..session_keys import SessionSource, build_session_key
from .base import BasePlatformAdapter, MessageEvent
from .marketing_http import register_marketing_routes
from .research_http import register_research_routes
from .brief_http import register_brief_routes
from .store_http import register_store_routes

logger = logging.getLogger("ascent.http")

# Called with a session_key; returns True if a turn was in flight. Wired to
# AscentRunner.request_stop by the entry point.
StopHandler = Callable[[str], bool]

# Last assistant reply for a session (or None if the chat is fresh). Lets a
# kickoff request on a revisited page replay the greeting without an LLM turn.
ResumeProvider = Callable[[SessionSource], Awaitable[Optional[str]]]


class HttpAdapter(BasePlatformAdapter):
    def __init__(
        self,
        host: str = "0.0.0.0",
        port: int = 8790,
        resume_provider: Optional[ResumeProvider] = None,
        profiles: Optional[ProfileRegistry] = None,
    ) -> None:
        super().__init__()
        self._host = host
        self._port = port
        #: Which bots get a chat endpoint. Shared with the AgentManager so a
        #: request and the turn it starts agree on what the profile is.
        self._profiles = profiles if profiles is not None else load_profiles()
        #: Optional. Without it every kickoff runs a full turn (no resume shortcut).
        self._resume_provider = resume_provider
        self._pending: dict[str, deque[asyncio.Future[str]]] = defaultdict(deque)
        # Progress queues for in-flight /chat/stream requests, FIFO per session
        # like ``_pending``: turns run one at a time per session, so the head
        # queue belongs to the turn currently producing events.
        self._progress: dict[str, deque[asyncio.Queue[dict]]] = defaultdict(deque)
        self._stop_handler: Optional[StopHandler] = None
        self._runner: Optional[web.AppRunner] = None

    def set_stop_handler(self, handler: StopHandler) -> None:
        self._stop_handler = handler

    # -- BasePlatformAdapter lifecycle --

    def build_app(self) -> web.Application:
        """The route table. Separate from :meth:`connect` so tests can serve it."""
        app = web.Application()
        # One chat endpoint per loaded profile: /v1/creator-campaign/,
        # /v1/store/, /v1/research/. A profile that isn't loaded has no route,
        # which is the 404.
        for profile in self._profiles.all():
            app.router.add_post(
                f"/v1/{profile.route}/chat/stream", self._chat_stream_for(profile)
            )
        # The campaign chat's two non-stream endpoints. Only it has them: a
        # store or research turn is watched, not awaited.
        app.router.add_post("/v1/creator-campaign/chat", self._handle_chat)
        app.router.add_post("/v1/creator-campaign/stop", self._handle_stop)
        # The unattended turn: a schedule or an event, not a person. Same
        # session as the person's chat, so what it did is in the transcript.
        app.router.add_post("/v1/creator-campaign/tick", self._handle_tick)
        app.router.add_get("/healthz", self._handle_health)
        app.router.add_get("/", self._handle_health)
        # Probe / scrape / price for Kay when it cannot spawn a local venv (Vercel).
        register_store_routes(app)
        # The brief the research chat just saved. The /research screen reads it
        # back here instead of re-running the pipeline.
        register_research_routes(app)
        # The kit the marketing chat just saved. The board reads it back here
        # after every marketing.kit event. Missing this route is a 404 on
        # GET /api/marketing/kit/{id} even when the file is on disk.
        register_marketing_routes(app)
        # The campaign screen editing the brief without going through Kaya.
        # Same writer as her tool, so the two cannot disagree about `intake`.
        register_brief_routes(app)
        # Reply-time creator score. Loaded on first use; a missing model is a
        # 503 and the draft still goes out.
        from ascent.platforms.score_http import register_score_routes

        register_score_routes(app)
        return app

    async def connect(self) -> None:
        self._runner = web.AppRunner(self.build_app())
        await self._runner.setup()
        site = web.TCPSite(self._runner, self._host, self._port)
        await site.start()
        logger.info("Ascent HTTP listening on http://%s:%d", self._host, self._port)
        try:
            await asyncio.Event().wait()  # block until cancelled
        except asyncio.CancelledError:
            pass

    async def disconnect(self) -> None:
        if self._runner is not None:
            await self._runner.cleanup()
            self._runner = None

    async def send(self, source: SessionSource, text: str) -> None:
        key = build_session_key(source)
        queue = self._pending.get(key)
        if queue:
            fut = queue.popleft()
            if not fut.done():
                fut.set_result(text)
        else:
            logger.warning("HTTP reply with no pending request for %s", key)

    async def typing(self, source: SessionSource, on: bool) -> None:
        return None

    def progress(self, source: SessionSource, event: dict) -> None:
        queues = self._progress.get(build_session_key(source))
        if queues:
            queues[0].put_nowait(event)

    # -- request handlers --

    def _parse_chat_body(
        self, request: web.Request, body: object, profile: Profile
    ) -> tuple[str, str, SessionSource, bool] | web.Response:
        """Shared validation for /chat and /chat/stream.

        Returns ``(user_id, message, source, is_kickoff)``. A body with no
        ``message`` but a truthy ``kickoff`` uses the profile's ``KICKOFF.md``
        as the user turn, so the bot speaks first. A profile with no kickoff
        file treats that body as a missing message.

        The profile supplies the session's ``chat_type`` (which picks the prompt
        and toolset for the turn) and, through ``thread_role``, which body field
        threads the chat.
        """
        user_id = (request.headers.get("x-user-id") or "").strip()
        if not user_id:
            return web.json_response({"error": "missing x-user-id"}, status=401)
        if not isinstance(body, dict):
            return web.json_response({"error": "invalid JSON body"}, status=400)
        message = (body.get("message") or "").strip()
        is_kickoff = False
        if not message and body.get("kickoff") and profile.kickoff:
            message, is_kickoff = profile.kickoff, True
        if not message:
            return web.json_response({"error": "message is required"}, status=400)
        source = SessionSource(
            platform="http",
            chat_type=profile.chat_type,
            chat_id=user_id,
            thread_id=self._thread_id(body, profile),
            user_id=user_id,
            # The GM (or any other agent) says so, and gets answered as one.
            caller="agent" if (body.get("caller") or "").strip() == "agent" else "human",
        )
        return user_id, message, source, is_kickoff

    async def _ndjson_reply(self, request: web.Request, event: dict) -> web.StreamResponse:
        resp = web.StreamResponse(
            headers={
                "content-type": "application/x-ndjson; charset=utf-8",
                "cache-control": "no-cache",
                "x-accel-buffering": "no",
            },
        )
        await resp.prepare(request)
        await resp.write((json.dumps(event, ensure_ascii=False) + "\n").encode("utf-8"))
        await resp.write_eof()
        return resp

    def _chat_stream_for(self, profile: Profile) -> Callable[[web.Request], Awaitable[web.StreamResponse]]:
        """The ``/v1/{profile}/chat/stream`` handler for one profile."""

        async def handler(request: web.Request) -> web.StreamResponse:
            return await self._handle_chat_stream(request, profile)

        return handler

    async def _handle_chat_stream(
        self, request: web.Request, profile: Optional[Profile] = None
    ) -> web.StreamResponse:
        profile = profile or self._profiles.default()
        try:
            body = await request.json()
        except Exception:  # noqa: BLE001 - malformed body
            return web.json_response({"error": "invalid JSON body"}, status=400)
        parsed = self._parse_chat_body(request, body, profile)
        if isinstance(parsed, web.Response):
            return parsed
        _user_id, message, source, is_kickoff = parsed
        key = build_session_key(source)
        resume_only = bool(isinstance(body, dict) and body.get("resumeOnly"))

        # Page revisit: the greeting already happened, replay it without a turn.
        # ``resumeOnly`` is the web panel opening: never start an LLM turn just
        # to say hello — the client already shows a canned greeting.
        if is_kickoff:
            last_reply: Optional[str] = None
            if self._resume_provider is not None:
                try:
                    last_reply = await self._resume_provider(source)
                except Exception:  # noqa: BLE001 - resume is an optimization, not a gate
                    logger.exception("kickoff resume lookup failed for %s", key)
                    last_reply = None
            if last_reply:
                return await self._ndjson_reply(
                    request, {"type": "reply", "reply": last_reply, "resumed": True}
                )
            if resume_only:
                return await self._ndjson_reply(
                    request, {"type": "reply", "reply": "", "resumed": False}
                )

        loop = asyncio.get_running_loop()
        fut: asyncio.Future[str] = loop.create_future()
        self._pending[key].append(fut)
        queue: asyncio.Queue[dict] = asyncio.Queue()
        self._progress[key].append(queue)

        resp = web.StreamResponse(
            headers={
                "content-type": "application/x-ndjson; charset=utf-8",
                "cache-control": "no-cache",
                "x-accel-buffering": "no",
            },
        )
        await resp.prepare(request)

        async def write(event: dict) -> None:
            await resp.write((json.dumps(event, ensure_ascii=False, default=str) + "\n").encode("utf-8"))

        event = MessageEvent(text=message, source=source, message_id=None)
        # Copied into the turn task. The store prompt reads it as the brand
        # `open_store_draft` must be given, so a rebuild cannot clear every shop.
        brand_token = set_turn_brand(self._str_field(body, "brandId") if isinstance(body, dict) else None)
        turn = asyncio.create_task(self._dispatch(event))  # AscentRunner.handle
        getter: asyncio.Future[dict] | None = None
        try:
            while True:
                if getter is None:
                    getter = asyncio.ensure_future(queue.get())
                done, _ = await asyncio.wait({getter, fut, turn}, return_when=asyncio.FIRST_COMPLETED)
                if getter in done:
                    await write(getter.result())
                    getter = None
                    continue
                if fut.done():
                    while not queue.empty():
                        await write(queue.get_nowait())
                    await write({"type": "reply", "reply": fut.result()})
                    break
                if turn.done() and turn.exception() is not None:
                    raise turn.exception()  # type: ignore[misc]
        except (ConnectionResetError, asyncio.CancelledError):
            logger.info("HTTP stream client went away for %s", key)
        except Exception as exc:  # noqa: BLE001 - surface as a stream event
            logger.exception("HTTP stream turn failed for %s", key)
            try:
                await write({"type": "error", "error": str(exc)})
            except Exception:  # noqa: BLE001 - client may be gone
                pass
        finally:
            reset_turn_brand(brand_token)
            if getter is not None:
                getter.cancel()
            if not fut.done():
                fut.cancel()
                try:
                    self._pending[key].remove(fut)
                except ValueError:
                    pass
            try:
                self._progress[key].remove(queue)
            except ValueError:
                pass
            if not turn.done():
                # Let the turn finish server-side; its reply resolves nothing now.
                turn.add_done_callback(lambda t: t.exception() if not t.cancelled() else None)
        try:
            await resp.write_eof()
        except Exception:  # noqa: BLE001 - client may be gone
            pass
        return resp

    def _default_source(self, user_id: str, campaign_id: str | None) -> SessionSource:
        """Session source for the default profile's non-stream endpoints."""
        return SessionSource(
            platform="http",
            chat_type=self._profiles.default().chat_type,
            chat_id=user_id,
            thread_id=campaign_id,
            user_id=user_id,
        )

    #: Which body field threads the chat, per ``Profile.thread_role``.
    _THREAD_FIELDS = {
        "campaign": "campaignId",
        "slug": "slug",
        "brief": "briefId",
        "brand": "brandId",
    }

    @classmethod
    def _thread_id(cls, body: dict, profile: Profile) -> str | None:
        return cls._str_field(body, cls._THREAD_FIELDS.get(profile.thread_role, "campaignId"))

    @staticmethod
    def _str_field(body: dict, key: str) -> str | None:
        value = body.get(key)
        if isinstance(value, str):
            return value.strip() or None
        return None

    @classmethod
    def _campaign_id(cls, body: dict) -> str | None:
        return cls._str_field(body, "campaignId")

    async def _handle_chat(self, request: web.Request) -> web.Response:
        user_id = (request.headers.get("x-user-id") or "").strip()
        if not user_id:
            return web.json_response({"error": "missing x-user-id"}, status=401)
        try:
            body = await request.json()
        except Exception:  # noqa: BLE001 - malformed body
            return web.json_response({"error": "invalid JSON body"}, status=400)
        if not isinstance(body, dict):
            return web.json_response({"error": "invalid JSON body"}, status=400)
        message = (body.get("message") or "").strip()
        if not message:
            return web.json_response({"error": "message is required"}, status=400)

        source = self._default_source(user_id, self._campaign_id(body))
        key = build_session_key(source)

        loop = asyncio.get_running_loop()
        fut: asyncio.Future[str] = loop.create_future()
        self._pending[key].append(fut)

        event = MessageEvent(text=message, source=source, message_id=None)
        try:
            await self._dispatch(event)  # AscentRunner.handle
            reply = await fut
        except Exception as exc:  # noqa: BLE001 - surface as 500
            if not fut.done():
                fut.cancel()
                try:
                    self._pending[key].remove(fut)
                except ValueError:
                    pass
            logger.exception("HTTP turn failed for %s", key)
            return web.json_response({"error": str(exc)}, status=500)
        return web.json_response({"reply": reply})

    #: Triggers a tick may carry. Anything else is a 400, so a typo in a
    #: scheduler config fails loudly instead of running a turn with no rules.
    _TICK_TRIGGERS = ("schedule", "reply", "delivered", "overdue", "form_submitted")
    #: The same campaign + trigger inside this window is one event, not two:
    #: a webhook retried and a schedule that fired twice both land here.
    _TICK_DEDUPE_S = 600.0

    def _tick_seen_recently(self, campaign_id: str, trigger: str) -> bool:
        now = time.monotonic()
        seen: dict[tuple[str, str], float] = self.__dict__.setdefault("_tick_seen", {})
        for key, at in list(seen.items()):
            if now - at > self._TICK_DEDUPE_S:
                del seen[key]
        key = (campaign_id, trigger)
        if key in seen:
            return True
        seen[key] = now
        return False

    async def _handle_tick(self, request: web.Request) -> web.Response:
        """One unattended turn on a campaign's own chat session.

        Body: ``{ campaignId, trigger }``; ``x-user-id`` is the campaign owner,
        looked up by the web app that fires the tick. The turn is recorded as a
        ``[tick:<trigger>]`` user message so the person later sees what Kaya
        did while they were away; the web hides the marker itself.
        """
        user_id = (request.headers.get("x-user-id") or "").strip()
        if not user_id:
            return web.json_response({"error": "missing x-user-id"}, status=401)
        try:
            body = await request.json()
        except Exception:  # noqa: BLE001 - malformed body
            return web.json_response({"error": "invalid JSON body"}, status=400)
        if not isinstance(body, dict):
            return web.json_response({"error": "invalid JSON body"}, status=400)

        campaign_id = self._campaign_id(body)
        if not campaign_id:
            return web.json_response({"error": "campaignId is required"}, status=400)
        trigger = (body.get("trigger") or "schedule").strip()
        if trigger not in self._TICK_TRIGGERS:
            return web.json_response(
                {"error": f"trigger must be one of {', '.join(self._TICK_TRIGGERS)}"}, status=400
            )
        profile = self._profiles.default()
        if not profile.tick:
            return web.json_response({"error": f"profile {profile.name} has no TICK.md"}, status=400)
        if not body.get("force") and self._tick_seen_recently(campaign_id, trigger):
            return web.json_response({"skipped": "dedupe", "campaignId": campaign_id, "trigger": trigger})

        note = self._str_field(body, "note") or ""
        message = f"[tick:{trigger}]" + (f" {note}" if note else "")

        source = SessionSource(
            platform="http",
            chat_type=profile.chat_type,
            chat_id=user_id,
            thread_id=campaign_id,
            user_id=user_id,
            caller="scheduler",
        )
        key = build_session_key(source)

        loop = asyncio.get_running_loop()
        fut: asyncio.Future[str] = loop.create_future()
        self._pending[key].append(fut)

        event = MessageEvent(text=message, source=source, message_id=None)
        try:
            await self._dispatch(event)  # AscentRunner.handle
            reply = await fut
        except Exception as exc:  # noqa: BLE001 - surface as 500
            if not fut.done():
                fut.cancel()
                try:
                    self._pending[key].remove(fut)
                except ValueError:
                    pass
            logger.exception("tick turn failed for %s", key)
            return web.json_response({"error": str(exc)}, status=500)
        return web.json_response({"ok": True, "campaignId": campaign_id, "trigger": trigger, "reply": reply})

    async def _handle_stop(self, request: web.Request) -> web.Response:
        user_id = (request.headers.get("x-user-id") or "").strip()
        if not user_id:
            return web.json_response({"error": "missing x-user-id"}, status=401)
        try:
            body = await request.json()
        except Exception:  # noqa: BLE001 - stop body is optional
            body = {}
        campaign_id = self._campaign_id(body) if isinstance(body, dict) else None
        key = build_session_key(self._default_source(user_id, campaign_id))
        stopped = bool(self._stop_handler(key)) if self._stop_handler else False
        return web.json_response({"stopped": stopped})

    async def _handle_health(self, _request: web.Request) -> web.Response:
        return web.json_response({"ok": True, "service": "ascent"})
