"""Assembling one profile's system prompt.

Same structure for every bot — identity, then what it can reach, then where it
is standing:

    # Identity & Playbook     the profile's SOUL.md
    # Available skills        when the profile has the skill library
    # Plugins                 when the profile takes plugin tools
    # Environment             the caller's env block (campaign, shop, brief)
    # Caller                  when another agent is asking, not a person

Nothing here knows which profile it is building for. A profile that wants no
skills and no plugins gets a short prompt because its ``profile.yaml`` says so,
not because of a branch in this file.

``disabled_tools`` (ASCENT_CREATOR_CAMPAIGN_TOOLS_DISABLED) drops any guideline
bullet that names a tool the allowlist no longer exposes, so the model isn't
told to call something it doesn't have.
"""

from __future__ import annotations

from pathlib import Path

from ..plugins.loader import loaded_plugins, plugin_tool_names
from ..profiles import Profile
from ..skill_meta import skill_summary

_SKILLS_HEADER = (
    "Load a skill's full instructions with `skill_view(name=...)` before you act on its area. "
    "A skill may bundle files (scripts/references/guidelines) shown in its `files` list — read one "
    "with `skill_view(name=..., file=...)`:"
)

_PLUGINS_HEADER = (
    "Loaded plugins and the tools they add. A plugin's skill (same name, if listed above) "
    "describes the workflow; the tools enforce it. For any request a plugin covers, its "
    "tools take precedence over guessing and "
    "`clarify` — start with the plugin's read/update tool, and ask the user only the "
    "`questions` it returns:"
)

#: Nobody is reading this turn as it happens. It runs on a schedule or on an
#: event, and the person finds its results later: drafts and reminders on the
#: board, one summary line in the chat. A question asked here is never
#: answered, so `clarify` is not available.
_SCHEDULER_CALLER = (
    "This turn came from the scheduler, not a person. Nobody will answer a question: "
    "`clarify` is unavailable and any decision that needs the user is left on their "
    "side of the board, untouched. Do the work the profile's unattended rules name, "
    "using only tools that draft, record or schedule — never anything that sends, "
    "pays, selects, approves or ships. End with exactly one plain-text line that says "
    "what you did and what now waits on the user."
)

#: Another agent asking for work gets facts, not conversation. True for any
#: profile: the GM cannot read an offer to help further.
_AGENT_CALLER = (
    "This turn came from another agent, not a person. Answer with facts only: no "
    "greeting, no offer to help further, no questions back. If something is missing, "
    "say what is missing and stop."
)


def available_skills(skills_dir: str, exclude: set[str] | None = None) -> list[tuple[str, str]]:
    """(name, summary) for each skill dir with a SKILL.md.

    Summary = frontmatter ``description`` (Hermes/agentskills style) or the first
    heading for legacy skills — see :func:`ascent.skill_meta.skill_summary`.
    """
    root = Path(skills_dir)
    if not root.is_dir():
        return []
    skip = exclude or set()
    out: list[tuple[str, str]] = []
    for p in sorted(root.iterdir()):
        if not p.is_dir() or p.name in skip:
            continue
        skill_md = p / "SKILL.md"
        if not skill_md.is_file():
            continue
        try:
            text = skill_md.read_text(encoding="utf-8")
        except OSError:
            text = ""
        out.append((p.name, skill_summary(text)))
    return out


def _plugin_lines(enabled: set[str] | None = None) -> list[str]:
    """One line per loaded plugin: description + the tool names it contributed.

    With ``enabled`` given, a plugin is described only through the tools this
    profile can actually call — a bot that took one plugin's toolset whole is
    told about that plugin, and never about the store bot's.
    """
    out: list[str] = []
    for plugin in loaded_plugins():
        tools_here = [t for t in plugin.tools if enabled is None or t in enabled]
        if not tools_here:
            continue
        tools = ", ".join(f"`{t}`" for t in tools_here)
        desc = " ".join((plugin.manifest.description or "").split())
        out.append(f"- `{plugin.key}` — {desc + ' ' if desc else ''}Tools: {tools}")
    return out


def _without_disabled(soul: str, disabled_tools: set[str]) -> str:
    """Drop bullets that tell the model to call a tool it no longer has."""
    if not disabled_tools:
        return soul
    kept = [
        line
        for line in soul.splitlines()
        if not (
            line.lstrip().startswith(("-", "*"))
            and any(f"`{name}`" in line for name in disabled_tools)
        )
    ]
    return "\n".join(kept)


def build_system_prompt(
    profile: Profile,
    *,
    skills_dir: str = "",
    env: str = "",
    disabled_tools: list[str] | None = None,
    caller: str = "human",
) -> str:
    """Assemble one profile's system prompt for one turn."""
    parts: list[str] = [
        "# Identity & Playbook",
        _without_disabled(profile.soul, set(disabled_tools or [])),
    ]

    if profile.skills and skills_dir:
        skills = available_skills(skills_dir)
        if skills:
            parts += ["", "# Available skills", _SKILLS_HEADER]
            parts += [
                f"- `{name}` — {summary}" if summary else f"- `{name}`"
                for name, summary in skills
            ]

    # A plugin earns a line when this profile can call any of its tools —
    # through `plugins: all`, or by naming the plugin's toolset. Either way the
    # line lists only the tools the profile has, so an excluded set is never
    # advertised.
    enabled = set(profile.enabled_tools(plugin_tool_names(), disabled_tools))
    plugin_lines = _plugin_lines(enabled)
    if plugin_lines:
        parts += ["", "# Plugins", _PLUGINS_HEADER, *plugin_lines]

    if env:
        parts += ["", "# Environment", env]

    if caller == "agent":
        parts += ["", "# Caller", _AGENT_CALLER]
    elif caller == "scheduler":
        parts += ["", "# Caller", _SCHEDULER_CALLER]
        if profile.tick:
            parts += ["", profile.tick]

    return "\n".join(parts).strip()
