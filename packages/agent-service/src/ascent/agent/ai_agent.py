"""AIAgent facade + per-session cache — ported from hermes-agent ``run_agent.py``.

Upstream ``AIAgent`` is a 7k-line object owning provider clients, context engine,
credential pools, streaming, memory, and the conversation loop. The MVP keeps the
role it plays for the gateway: a cached-per-session handle that runs one User Turn
via :func:`ascent.agent.conversation.run_conversation`, reused across turns for
prompt-cache friendliness and invalidated on ``/new`` or a config-signature change.

``AgentManager`` is the gateway-facing entry: ``run_turn(...)`` looks up the
session's profile, builds its system prompt and tool context, sets turn-scoped
env, runs the loop, and returns the reply. ``interrupt(session_key)`` wires
Ascent ``/stop`` to the running turn.

Which bot a turn is comes from the session's ``chat_type`` and a
:class:`~ascent.profiles.Profile` — see ``profiles/``. Nothing here names one.
"""

from __future__ import annotations

import logging
import inspect
from dataclasses import dataclass
from typing import Any, Callable, Optional

from ..config import Config
from ..plugins.loader import plugin_tool_names
from ..profiles import Profile, ProfileRegistry, load_profiles
from ..profiles.model import UNATTENDED_DISABLED_TOOLS
from ..session_store import SessionRecord, SessionStore, TranscriptMessage
from ..tools import ToolContext, registry
from .conversation import Interruptible, run_conversation
from .llm import LLMClient, make_llm
from .profile_env import build_env
from .session_env import turn_env
from .system_prompt import build_system_prompt
from .turn_handlers import get_turn_handler, result_of

logger = logging.getLogger("ascent.agent")


@dataclass
class TurnResult:
    reply: str
    delegated_run_ids: list[str]
    exit_reason: str


class AIAgent:
    """A cached per-session handle around the conversation loop."""

    def __init__(self, llm: LLMClient, tools: list[dict[str, Any]], max_iterations: int, signature: str) -> None:
        self.llm = llm
        self.tools = tools
        self.max_iterations = max_iterations
        self.signature = signature
        self.interrupt = Interruptible()


class AgentManager:
    """Builds/caches AIAgents and runs one User Turn per gateway message."""

    def __init__(
        self,
        config: Config,
        store: SessionStore,
        llm: Optional[LLMClient] = None,
        profiles: Optional[ProfileRegistry] = None,
    ) -> None:
        self._config = config
        self._store = store
        # Injectable for tests/offline; otherwise built lazily from env on first use.
        self._llm = llm
        self._profiles = profiles if profiles is not None else load_profiles(config.profiles_dir)
        self._cache: dict[str, AIAgent] = {}

    @property
    def profiles(self) -> ProfileRegistry:
        return self._profiles

    def profile_for(self, session: SessionRecord) -> Profile:
        """Which bot this session is.

        Slack's ``dm`` / ``channel`` chat types belong to no profile — they are
        the CM reached another way — so they fall back to the default.
        """
        return self._profiles.for_chat_type(session.chat_type) or self._profiles.default()

    def _get_llm(self) -> LLMClient:
        if self._llm is None:
            self._llm = make_llm(self._config)
        return self._llm

    def _enabled_tools(self, profile: Profile) -> list[str]:
        """The profile's allowlist for this deployment.

        ``ASCENT_CREATOR_CAMPAIGN_TOOLS_DISABLED`` applies to every profile: it
        is how a deployment turns a tool off when a plugin supersedes its flow.
        """
        return profile.enabled_tools(plugin_tool_names(), self._config.creator_campaign_tools_disabled)

    def _signature(self, profile: Profile, campaign_id: str | None) -> str:
        # Config-signature for cache invalidation: profile + toolset + binding.
        return f"{profile.name}:{','.join(self._enabled_tools(profile))}:{campaign_id or '-'}"

    def _get_or_create_agent(
        self, session_key: str, campaign_id: str | None, profile: Optional[Profile] = None
    ) -> AIAgent:
        profile = profile or self._profiles.default()
        signature = self._signature(profile, campaign_id)
        cached = self._cache.get(session_key)
        if cached is not None and cached.signature == signature:
            return cached
        agent = AIAgent(
            llm=self._get_llm(),
            tools=registry.get_definitions(self._enabled_tools(profile)),
            max_iterations=profile.max_iterations or self._config.max_iterations,
            signature=signature,
        )
        self._cache[session_key] = agent
        return agent

    def invalidate(self, session_key: str) -> None:
        """Drop the cached agent (e.g. on ``/new``)."""
        self._cache.pop(session_key, None)

    def interrupt(self, session_key: str) -> bool:
        """Signal the in-flight turn for this session to stop. Returns True if one exists."""
        agent = self._cache.get(session_key)
        if agent is None:
            return False
        agent.interrupt.interrupt()
        return True

    async def run_turn(
        self,
        session: SessionRecord,
        user_message: str,
        history: list[TranscriptMessage],
        slack_channel: str | None = None,
        on_tool: Optional[Callable[[str, dict[str, Any]], None]] = None,
        on_event: Optional[Callable[[dict[str, Any]], None]] = None,
        caller: str = "human",
    ) -> TurnResult:
        profile = self.profile_for(session)
        agent = self._get_or_create_agent(session.session_key, session.campaign_id, profile)
        agent.interrupt.reset()

        # An unattended turn keeps the same session and prompt but loses the
        # tools that only make sense with a person present. The per-session
        # agent is shared with the person's own turns, so the trimmed tool list
        # is built for this turn rather than cached on it.
        disabled = list(self._config.creator_campaign_tools_disabled)
        tools = agent.tools
        if caller == "scheduler":
            disabled = [*disabled, *UNATTENDED_DISABLED_TOOLS]
            allowed = [n for n in self._enabled_tools(profile) if n not in UNATTENDED_DISABLED_TOOLS]
            tools = registry.get_definitions(allowed)

        system_prompt = build_system_prompt(
            profile,
            skills_dir=self._config.skills_dir,
            env=await build_env(profile, session, self._store),
            disabled_tools=disabled,
            caller=caller,
        )
        ctx = ToolContext(
            session_key=session.session_key,
            session_id=session.session_id,
            campaign_id=session.campaign_id,
            store=self._store,
            skills_dir=self._config.skills_dir,
            thread_id=session.thread_id,
            llm=agent.llm,
            max_iterations=agent.max_iterations,
            interrupt=agent.interrupt,
            on_tool=on_tool,
            on_event=on_event,
            nesting_depth=0,
        )
        history_dicts = [{"role": m.role, "content": m.content} for m in history]

        with turn_env(
            session_id=session.session_id,
            session_key=session.session_key,
            campaign_id=session.campaign_id,
            slack_channel=slack_channel,
        ):
            # history lets the intake handler see the budget already given.
            handled = await self._run_turn_handler(profile, ctx, user_message, session, history)
            if handled is not None:
                return handled

            result = await run_conversation(
                llm=agent.llm,
                tools=tools,
                registry=registry,
                system_prompt=system_prompt,
                user_message=user_message,
                conversation_history=history_dicts,
                ctx=ctx,
                max_iterations=agent.max_iterations,
                interrupt=agent.interrupt,
                on_tool=on_tool,
            )

        return TurnResult(
            reply=result["reply"],
            delegated_run_ids=result["delegated_run_ids"],
            exit_reason=result["exit_reason"],
        )

    async def _run_turn_handler(
        self,
        profile: Profile,
        ctx: ToolContext,
        user_message: str,
        session: SessionRecord,
        history: list[TranscriptMessage] | None = None,
    ) -> Optional[TurnResult]:
        """Let a code-owned handler take the turn, or None to run the loop.

        Three ways to end up back on the loop, all of them deliberate: the
        profile names no handler, the named handler is not registered (its
        plugin did not load — warn, do not brick the chat), or the handler
        declines because the work is no longer its own. A handler that *raises*
        is a different matter: it owns this turn's state, so retrying the same
        message through an LLM that does not know about that state would be
        worse than surfacing the failure.
        """
        name = profile.turn_handler
        if not name:
            return None
        handler = get_turn_handler(name)
        if handler is None:
            logger.warning(
                "profile %s names turn handler %r, which is not registered — using the agent loop",
                profile.name,
                name,
            )
            return None

        kwargs: dict[str, Any] = {"profile": profile, "session": session}
        params = inspect.signature(handler).parameters
        if "history" in params or any(p.kind is inspect.Parameter.VAR_KEYWORD for p in params.values()):
            kwargs["history"] = history
        raw = await handler(ctx, user_message, **kwargs)
        outcome = result_of(raw)
        if not outcome.handled:
            return None
        logger.info("turn handled by %r for profile %s", name, profile.name)
        return TurnResult(
            reply=outcome.reply,
            delegated_run_ids=list(ctx.delegated_run_ids),
            exit_reason=f"turn_handler:{name}",
        )
