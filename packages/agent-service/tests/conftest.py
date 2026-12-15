"""Load every plugin once per test session — same as `python -m ascent`.

Domain tools register through plugins, not `ascent.tools`. Tests that talk to
the real registry (chat surfaces, allowlists) need them present.
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(_ROOT / "src"))
sys.path.insert(0, str(_ROOT / "tests"))
# Plugin libraries, so tests can `import research` / `import kit` / `import lib`.
sys.path.insert(0, str(_ROOT / "plugins" / "market-research"))
sys.path.insert(0, str(_ROOT / "plugins" / "marketing"))

from ascent.plugins import load_plugins, unload_plugins  # noqa: E402

_PLUGINS_DIR = _ROOT / "plugins"
load_plugins([_PLUGINS_DIR])


def reload_session_plugins() -> None:
    """Re-register every plugin after a test that called ``unload_plugins``."""
    load_plugins([_PLUGINS_DIR])


@pytest.fixture(scope="session", autouse=True)
def _plugins_lifecycle() -> None:
    yield
    unload_plugins()
