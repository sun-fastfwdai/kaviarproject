"""Compatibility shims so plugins written for hermes-agent import unchanged.

Hermes plugins commonly do ``from hermes_constants import get_hermes_home`` to
find their state directory. When the real hermes-agent package is not
importable we register a minimal stand-in module providing that function.

The home directory is resolved on every call (so tests can point
``HERMES_HOME`` at a tmp dir):

1. ``HERMES_HOME`` if set
2. ``ASCENT_HOME`` if set
3. ``~/.ascent``
"""

from __future__ import annotations

import importlib
import os
import sys
import types
from pathlib import Path

DEFAULT_HOME = Path.home() / ".ascent"
_SHIM_MARKER = "__ascent_shim__"


def get_hermes_home() -> Path:
    for var in ("HERMES_HOME", "ASCENT_HOME"):
        value = (os.environ.get(var) or "").strip()
        if value:
            return Path(value).expanduser()
    return DEFAULT_HOME


def install_hermes_compat() -> bool:
    """Ensure ``hermes_constants`` is importable. Returns True if the shim was installed."""
    if "hermes_constants" in sys.modules:
        return getattr(sys.modules["hermes_constants"], _SHIM_MARKER, False)
    try:
        importlib.import_module("hermes_constants")
        return False
    except ImportError:
        pass
    module = types.ModuleType("hermes_constants")
    module.__doc__ = "Ascent stand-in for hermes-agent's hermes_constants (see ascent.plugins.compat)."
    module.get_hermes_home = get_hermes_home  # type: ignore[attr-defined]
    setattr(module, _SHIM_MARKER, True)
    sys.modules["hermes_constants"] = module
    return True
