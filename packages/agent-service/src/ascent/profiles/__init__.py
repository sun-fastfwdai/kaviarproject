"""Agent profiles — one bot per directory under ``profiles/``.

A profile is the whole answer to "which bot is this": its identity (``SOUL.md``),
its tools, whether it can see the skill library, what its ``thread_id`` means,
and which environment block its prompt gets. The agent code reads a profile; it
does not know the names of any of them.
"""

from __future__ import annotations

from .model import ENV_KINDS, THREAD_ROLES, Profile, ProfileError, parse_profile
from .registry import (
    ProfileRegistry,
    default_profiles_dir,
    load_profile,
    load_profiles,
)

__all__ = [
    "ENV_KINDS",
    "THREAD_ROLES",
    "Profile",
    "ProfileError",
    "ProfileRegistry",
    "default_profiles_dir",
    "load_profile",
    "load_profiles",
    "parse_profile",
]
