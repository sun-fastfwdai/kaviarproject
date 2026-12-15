"""Finding profiles on disk and looking them up at runtime.

One pass over ``profiles/`` at boot; after that a turn asks by ``chat_type``
(what the stored session row carries) and an HTTP route asks by ``name`` (the
URL segment). Both are the same object.

The loader is strict on purpose: a profile with a typo in its ``tools`` list
would silently give a bot fewer tools than its author meant, and that is the
kind of bug that only shows up as the model being oddly unhelpful. A malformed
profile raises at boot instead.
"""

from __future__ import annotations

import logging
from pathlib import Path

from ..plugins.manifest import parse_manifest_text as _parse_yaml
from ..skill_meta import parse_frontmatter
from .model import (
    KICKOFF_NAME,
    MANIFEST_NAMES,
    SOUL_NAME,
    TICK_NAME,
    Profile,
    ProfileError,
    parse_profile,
)

logger = logging.getLogger("ascent.profiles")


def default_profiles_dir() -> str:
    """Repo-relative default: ``packages/agent-service/profiles``."""
    # registry.py lives at packages/agent-service/src/ascent/profiles/, so the
    # package root is three parents up.
    here = Path(__file__).resolve()
    return str(here.parents[3] / "profiles")


def load_profile(directory: Path) -> Profile | None:
    """Read one profile directory. ``None`` when it isn't one."""
    manifest = next((directory / n for n in MANIFEST_NAMES if (directory / n).is_file()), None)
    if manifest is None:
        return None

    data = _parse_yaml(manifest.read_text(encoding="utf-8"))

    soul_path = directory / SOUL_NAME
    if not soul_path.is_file():
        raise ProfileError(f"profile {directory.name!r}: {SOUL_NAME} is missing")
    meta, body = parse_frontmatter(soul_path.read_text(encoding="utf-8"))
    soul = body.strip()
    if not soul:
        raise ProfileError(f"profile {directory.name!r}: {SOUL_NAME} is empty")
    if not data.get("description") and isinstance(meta.get("description"), str):
        data = {**data, "description": meta["description"]}

    kickoff = ""
    kickoff_path = directory / KICKOFF_NAME
    if kickoff_path.is_file():
        kickoff = kickoff_path.read_text(encoding="utf-8").strip()

    tick = ""
    tick_path = directory / TICK_NAME
    if tick_path.is_file():
        tick = tick_path.read_text(encoding="utf-8").strip()

    return parse_profile(data, soul=soul, kickoff=kickoff, tick=tick, path=directory)


class ProfileRegistry:
    """The loaded profiles, by name and by chat_type."""

    def __init__(self, profiles: list[Profile]) -> None:
        self._by_name: dict[str, Profile] = {}
        self._by_chat_type: dict[str, Profile] = {}
        for profile in profiles:
            if profile.name in self._by_name:
                raise ProfileError(f"two profiles are named {profile.name!r}")
            if profile.chat_type in self._by_chat_type:
                other = self._by_chat_type[profile.chat_type].name
                raise ProfileError(
                    f"profiles {other!r} and {profile.name!r} both claim "
                    f"chat_type {profile.chat_type!r} — sessions would collide"
                )
            self._by_name[profile.name] = profile
            self._by_chat_type[profile.chat_type] = profile
        if not self._by_name:
            raise ProfileError("no profiles found — the service has no bot to run")

    def names(self) -> list[str]:
        return list(self._by_name)

    def all(self) -> list[Profile]:
        return list(self._by_name.values())

    def get(self, name: str) -> Profile | None:
        return self._by_name.get(name)

    def for_chat_type(self, chat_type: str) -> Profile | None:
        """The profile serving this session, or ``None``.

        Slack's own chat types (``dm``, ``channel``) are not profiles: they are
        the CM reached another way, so the caller falls back to the default.
        """
        return self._by_chat_type.get(chat_type)

    def default(self) -> Profile:
        """The profile a session with an unclaimed chat_type belongs to.

        Slack DMs and channels arrive as ``dm`` / ``channel``, which no profile
        claims — they are the campaign chat. ``creator-campaign`` when present,
        else the first loaded.
        """
        return self._by_name.get("creator-campaign") or next(iter(self._by_name.values()))

    def chat_types(self) -> list[str]:
        return list(self._by_chat_type)


def load_profiles(root: str | Path | None = None) -> ProfileRegistry:
    """Load every profile directory under ``root`` (default: repo ``profiles/``)."""
    directory = Path(root or default_profiles_dir()).expanduser()
    if not directory.is_dir():
        raise ProfileError(f"profiles directory not found: {directory}")

    found: list[Profile] = []
    for child in sorted(directory.iterdir()):
        if not child.is_dir() or child.name.startswith((".", "_")):
            continue
        profile = load_profile(child)
        if profile is None:
            logger.warning("%s has no profile.yaml — skipping", child)
            continue
        found.append(profile)

    registry = ProfileRegistry(found)
    logger.info("loaded %d profiles: %s", len(found), ", ".join(registry.names()))
    return registry
