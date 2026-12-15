"""Session routing keys.

Ported (trimmed) from hermes-agent `gateway/session.py::build_session_key`.
A session key is the STABLE per-chat routing identifier — always build it via
`build_session_key(...)`, never by hand. Format:

    "ascent:cm:{platform}:{chat_type}:{chat_id}[:{thread_id}]"

- DM:       ascent:cm:slack:dm:U123
- channel:  ascent:cm:slack:channel:C123
- thread:   ascent:cm:slack:channel:C123:169.. (Slack thread_ts)
- campaign: ascent:cm:http:user:u1:camp-1
- store:    ascent:cm:http:store:u1:acme
- research: ascent:cm:http:research:u1:melixir-3f2a1b

``chat_type`` is where the profile shows up in the key: it is the value from the
bot's ``profile.yaml``, so its sessions are its own. The ``ascent:cm`` namespace
is historical and stays — it is written into every stored row.

Threads share one session by default (matching upstream
`thread_sessions_per_user=False`).
"""

from __future__ import annotations

from dataclasses import dataclass

NAMESPACE = "ascent:cm"
PLATFORM = "slack"


@dataclass(frozen=True)
class SessionSource:
    """Normalized origin of an inbound message (the routing inputs)."""

    platform: str
    #: Slack's own ("dm" / "channel") or a profile's ("user" / "store" / "research").
    chat_type: str
    chat_id: str
    thread_id: str | None = None
    user_id: str | None = None
    #: ``human`` or ``agent``. Another agent asking for work gets facts back and
    #: no conversation. It is not part of the session key: the GM and the person
    #: looking at the same store should share one thread, not two.
    caller: str = "human"


def build_session_key(source: SessionSource) -> str:
    if not source.chat_id:
        raise ValueError("chat_id is required to build a session key")
    parts = [NAMESPACE, source.platform, source.chat_type, source.chat_id]
    if source.thread_id:
        parts.append(source.thread_id)
    return ":".join(parts)
