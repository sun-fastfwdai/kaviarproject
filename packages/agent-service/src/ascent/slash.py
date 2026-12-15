"""Slash command parsing for the CM chat.

Semantics follow the upstream gateway (`/stop`, `/new`), trimmed to the CM set:

    /stop            interrupt the in-flight turn (best-effort) + drop queue
    /new             start a fresh conversation (rotate session, clear history)
    /campaign <id>   bind this chat to a campaign
    /status          one-line macro status (routed through the agent)
    /help            list commands

These are typed inline in the chat (leading "/"), not Slack app slash commands,
so they work in DMs without extra Slack app config.
"""

from __future__ import annotations

from dataclasses import dataclass

SLASH_HELP = (
    "Commands:\n"
    "  /campaign <id>  bind this chat to a campaign\n"
    "  /status         quick funnel status for the bound campaign\n"
    "  /new            start a fresh conversation (clears history)\n"
    "  /stop           stop what I'm currently doing\n"
    "  /help           show this message"
)


@dataclass
class SlashCommand:
    name: str  # stop | new | campaign | status | help
    arg: str | None = None


def parse_slash(text: str | None) -> SlashCommand | None:
    if not text:
        return None
    stripped = text.strip()
    if not stripped.startswith("/"):
        return None
    parts = stripped[1:].split(maxsplit=1)
    if not parts:
        return None
    name = parts[0].lower()
    arg = parts[1].strip() if len(parts) > 1 else None
    if name in {"stop", "new", "campaign", "status", "help"}:
        return SlashCommand(name=name, arg=arg)
    return None
