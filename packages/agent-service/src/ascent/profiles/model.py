"""What a bot is, as data.

A profile is one directory under ``profiles/``: a ``profile.yaml`` saying which
tools it may call and how its prompt is assembled, and a ``SOUL.md`` holding the
identity and operating guidelines. Adding a bot is adding a directory — there is
no ``if chat_type == ...`` left in the agent code for a new one to need.

What it may call is normally a ``toolsets`` line, not a tool-by-tool list: a
toolset is the unit a plugin registers under, so a bot that took a plugin's job
took all of it, and a copy of the plugin's tool names in the profile would only
go stale the next time the plugin gained one. ``tools`` names the leftovers —
chat plumbing, and the odd tool borrowed from another bot's set — and
``exclude`` drops the members this bot must not have.

The fields are deliberately few. Anything a profile cannot express (how the
campaign snapshot is loaded, what the store slug means) stays in code and is
selected by name through ``env``, because those need a database and a schema and
a YAML file has neither.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

MANIFEST_NAMES = ("profile.yaml", "profile.yml")
SOUL_NAME = "SOUL.md"
KICKOFF_NAME = "KICKOFF.md"
TICK_NAME = "TICK.md"

#: The tools an unattended turn never gets, whatever the profile allows. A
#: scheduler cannot answer a question, so a bot that asks one has wasted the
#: turn and left the person a dangling prompt they never saw asked.
UNATTENDED_DISABLED_TOOLS: tuple[str, ...] = ("clarify",)

#: How ``thread_id`` on a session of this profile is meant to be read. Only
#: ``campaign`` is bound to the session row by the runner; the others are the
#: profile's own identifier for what the chat is about (a store slug, a research
#: brief id, a brand id).
THREAD_ROLES = ("campaign", "slug", "brief", "brand")

#: Which environment block the prompt gets. The builders live in
#: ``ascent.agent.profile_env`` because they need the store and the schema.
ENV_KINDS = (
    "campaign_macro",
    "campaign_context",
    "store_slug",
    "research_brief",
    "marketing_kit",
    "logistics_brand",
    "ads_brand",
    "none",
)


class ProfileError(ValueError):
    """A profile.yaml that cannot be trusted to run a chat."""


def _registered_toolset(name: str) -> list[str]:
    """Tool names the shared registry holds under *name*.

    Imported inside the call, not at module load: ``ascent.tools`` reaches back
    into the agent package, which reaches here — the same lazy lookup the plugin
    loader does for the same reason.
    """
    from ..tools.registry import registry

    return registry.names_in_toolset(name)


@dataclass(frozen=True)
class Profile:
    name: str
    #: ``chat_type`` of the sessions this profile serves. Stored on the session
    #: row, so it is fixed once chats exist — ``cm`` is served by ``user``.
    chat_type: str
    #: Tools named one by one: chat plumbing, and tools borrowed from a set this
    #: bot does not own. A bot's own job is a ``toolsets`` entry instead.
    tools: tuple[str, ...] = ()
    #: Toolsets taken whole — whatever the registry holds under each name.
    toolsets: tuple[str, ...] = ()
    #: Members of those sets this bot must not have. Applied last, so it also
    #: reaches tools that arrived through ``plugins: all``.
    exclude: tuple[str, ...] = ()
    thread_role: str = "campaign"
    env: str = "none"
    #: Name of a registered turn handler that runs this bot's turn as code
    #: instead of an LLM loop (see ``ascent.agent.turn_handlers``). Empty means
    #: the normal loop. An unregistered name falls back to the loop with a
    #: warning, so a profile cannot be bricked by a plugin that failed to load.
    turn_handler: str = ""
    description: str = ""
    #: Advertise the skill library in the prompt (and expect the skill tools in
    #: ``tools``). A single-job profile leaves it off: a long prompt about other
    #: work only invites the model to attempt it.
    skills: bool = False
    #: Let every loaded plugin's tools join this profile's allowlist, and list
    #: them in the prompt. Off means only the tools named here, even if a plugin
    #: contributed them.
    plugins: bool = False
    #: LLM<->tool iterations allowed in one turn. ``None`` takes the config default.
    max_iterations: int | None = None
    soul: str = ""
    #: Opening user-turn the HTTP adapter substitutes when the body is
    #: ``{"kickoff": ...}`` with no ``message``. Empty means this bot has none —
    #: a kickoff request then 400s. Lives in ``KICKOFF.md`` next to ``SOUL.md``.
    kickoff: str = ""
    #: Rules for an unattended turn (``caller == "scheduler"``): what to do,
    #: what never to do, how to end. Appended to the prompt as ``# Caller``.
    #: Empty means this bot has no unattended mode — a tick request then 400s.
    #: Lives in ``TICK.md`` next to ``SOUL.md``.
    tick: str = ""
    path: Path | None = None
    raw: dict[str, Any] = field(default_factory=dict)

    @property
    def route(self) -> str:
        """URL segment of the profile's chat endpoint (``/v1/{route}/chat/stream``)."""
        return self.name

    def enabled_tools(
        self,
        plugin_tools: list[str],
        disabled: list[str] | None = None,
        resolve_toolset: Callable[[str], list[str]] | None = None,
    ) -> list[str]:
        """The allowlist for one turn.

        The bot's own sets first, then the tools it names one by one, then every
        plugin tool when it says ``plugins: all`` — minus its own ``exclude`` and
        the deployment's ``disabled``. MCP-prefixed names never join: those stay
        with the specialist nests that own them.
        """
        expand = resolve_toolset or _registered_toolset
        enabled: list[str] = []
        for toolset in self.toolsets:
            enabled.extend(n for n in expand(toolset) if n not in enabled)
        enabled.extend(n for n in self.tools if n not in enabled)
        if self.plugins:
            enabled.extend(
                n for n in plugin_tools if n not in enabled and not n.startswith("mcp__")
            )
        off = set(self.exclude) | set(disabled or [])
        expand_off = set()
        for name in off:
            expand_off.update(expand(name))
        off |= expand_off
        if off:
            enabled = [n for n in enabled if n not in off]
        return enabled


def _as_str_list(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, str):
        return [value] if value.strip() else []
    if isinstance(value, (list, tuple)):
        return [str(v).strip() for v in value if str(v).strip()]
    return []


def _as_switch(value: Any, field_name: str, name: str) -> bool:
    """``all``/``none`` (or a bool) for the skills and plugins switches."""
    if isinstance(value, bool):
        return value
    text = str(value or "none").strip().lower()
    if text in {"all", "true", "yes", "on"}:
        return True
    if text in {"none", "false", "no", "off", ""}:
        return False
    raise ProfileError(f"profile {name!r}: {field_name} must be 'all' or 'none', got {value!r}")


def parse_profile(
    data: dict[str, Any],
    *,
    soul: str = "",
    kickoff: str = "",
    tick: str = "",
    path: Path | None = None,
) -> Profile:
    """Validate one parsed ``profile.yaml`` into a :class:`Profile`."""
    if not isinstance(data, dict):
        raise ProfileError("profile.yaml root must be a mapping")

    name = str(data.get("name") or "").strip()
    if not name:
        raise ProfileError("profile.yaml needs a `name`")

    chat_type = str(data.get("chat_type") or "").strip()
    if not chat_type:
        raise ProfileError(f"profile {name!r}: `chat_type` is required (it keys stored sessions)")

    tools = tuple(_as_str_list(data.get("tools")))
    toolsets = tuple(_as_str_list(data.get("toolsets")))
    if not tools and not toolsets:
        raise ProfileError(
            f"profile {name!r}: `tools` and `toolsets` are both empty — the chat could do nothing"
        )

    exclude = tuple(_as_str_list(data.get("exclude")))
    named = set(tools)
    contradicted = [t for t in exclude if t in named]
    if contradicted:
        raise ProfileError(
            f"profile {name!r}: {', '.join(contradicted)} is in both `tools` and `exclude`"
        )

    thread_role = str(data.get("thread_role") or "campaign").strip()
    if thread_role not in THREAD_ROLES:
        raise ProfileError(
            f"profile {name!r}: thread_role must be one of {', '.join(THREAD_ROLES)}"
        )

    env = str(data.get("env") or "none").strip()
    if env not in ENV_KINDS:
        raise ProfileError(f"profile {name!r}: env must be one of {', '.join(ENV_KINDS)}")

    raw_iterations = data.get("max_iterations")
    max_iterations: int | None = None
    if raw_iterations is not None:
        try:
            max_iterations = int(raw_iterations)
        except (TypeError, ValueError) as exc:
            raise ProfileError(f"profile {name!r}: max_iterations must be a number") from exc
        if max_iterations < 1:
            raise ProfileError(f"profile {name!r}: max_iterations must be at least 1")

    return Profile(
        name=name,
        chat_type=chat_type,
        tools=tools,
        toolsets=toolsets,
        exclude=exclude,
        thread_role=thread_role,
        env=env,
        turn_handler=str(data.get("turn_handler") or "").strip(),
        description=str(data.get("description") or "").strip(),
        skills=_as_switch(data.get("skills"), "skills", name),
        plugins=_as_switch(data.get("plugins"), "plugins", name),
        max_iterations=max_iterations,
        soul=soul,
        kickoff=kickoff,
        tick=tick,
        path=path,
        raw=data,
    )
