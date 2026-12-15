"""In-memory fakes for agent-loop tests (no Postgres / no network / no real LLM)."""

from __future__ import annotations

import importlib.util
import sys
from functools import lru_cache
from pathlib import Path

from ascent.profiles import Profile, ProfileRegistry, load_profiles
from ascent.session_store import SessionRecord, TranscriptMessage


def load_plugin_module(name: str, directory: Path):
    """Load a plugin ``__init__.py`` as a package so relative imports work.

    ``spec_from_file_location`` without ``submodule_search_locations`` makes a
    flat module, and ``from .kit import`` / ``from .research import`` then
    fail. The production loader uses the same package trick.

    A previous load under *name* is dropped first, so a test that wants a
    fresh store cache can call this every time.
    """
    prefix = name + "."
    for key in list(sys.modules):
        if key == name or key.startswith(prefix):
            del sys.modules[key]
    spec = importlib.util.spec_from_file_location(
        name,
        directory / "__init__.py",
        submodule_search_locations=[str(directory)],
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


@lru_cache(maxsize=1)
def profiles() -> ProfileRegistry:
    """The repo's real profiles — read once per test session."""
    return load_profiles()


def profile(name: str = "creator-campaign") -> Profile:
    loaded = profiles().get(name)
    assert loaded is not None, f"no profile named {name!r} under profiles/"
    return loaded


def toolset(name: str = "creator-campaign") -> list[str]:
    """A profile's own allowlist: its toolsets resolved plus the tools it names.

    Not the tools it would also take from ``plugins: all`` — those depend on
    which plugins a test loaded.
    """
    return profile(name).enabled_tools([])


class FakeStore:
    """Duck-typed stand-in for SessionStore used by the loop + tools."""

    def __init__(self) -> None:
        self.sessions: dict[str, SessionRecord] = {}
        self.messages: dict[str, list[TranscriptMessage]] = {}
        self.memory: dict[tuple[str, str, str], str] = {}
        #: Campaigns that exist. ``None`` means every id does, which is what
        #: most tests want; set it to pin what a missing campaign does.
        self.campaigns: set[str] | None = None

    def add_session(self, record: SessionRecord) -> None:
        self.sessions[record.session_key] = record

    async def get_or_create(self, source) -> SessionRecord:  # type: ignore[no-untyped-def]
        # Tests pre-seed sessions; return the first (single-session tests).
        return next(iter(self.sessions.values()))

    async def load_history(self, session_id: str, limit: int) -> list[TranscriptMessage]:
        return list(self.messages.get(session_id, []))[-limit:]

    async def append_message(self, session_id: str, role: str, content: str, ts=None) -> None:  # type: ignore[no-untyped-def]
        self.messages.setdefault(session_id, []).append(TranscriptMessage(role=role, content=content))

    async def bind_campaign(self, session_key: str, campaign_id: str) -> bool:
        if self.campaigns is not None and campaign_id not in self.campaigns:
            return False
        rec = self.sessions[session_key]
        self.sessions[session_key] = SessionRecord(
            session_key=rec.session_key,
            session_id=rec.session_id,
            campaign_id=campaign_id,
            chat_type=rec.chat_type,
            chat_id=rec.chat_id,
            thread_id=rec.thread_id,
            user_id=rec.user_id,
        )
        return True

    async def rotate_session(self, session_key: str) -> str:
        return "new-session-id"

    async def search_messages(self, session_key: str, query: str, limit: int = 10) -> list[dict]:
        out = []
        for msgs in self.messages.values():
            for m in msgs:
                if query.lower() in m.content.lower():
                    out.append({"role": m.role, "content": m.content, "created_at": "now"})
        return out[:limit]

    async def memory_set(self, session_key: str, namespace: str, key: str, value: str) -> None:
        self.memory[(session_key, namespace, key)] = value

    async def memory_get(self, session_key: str, namespace: str, key: str) -> str | None:
        return self.memory.get((session_key, namespace, key))

    async def memory_list(self, session_key: str, namespace: str) -> list[dict]:
        return [
            {"key": k[2], "value": v, "updated_at": "now"}
            for k, v in self.memory.items()
            if k[0] == session_key and k[1] == namespace
        ]

    async def memory_delete(self, session_key: str, namespace: str, key: str) -> bool:
        return self.memory.pop((session_key, namespace, key), None) is not None


def make_session(campaign_id: str | None = None) -> SessionRecord:
    return SessionRecord(
        session_key="ascent:cm:slack:dm:U1",
        session_id="sess-1",
        campaign_id=campaign_id,
        chat_type="dm",
        chat_id="D1",
        thread_id=None,
        user_id="U1",
    )
