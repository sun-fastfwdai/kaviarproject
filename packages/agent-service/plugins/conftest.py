"""Lets each plugin's own ``tests/`` run under the repo pytest unchanged.

Hermes plugins import ``hermes_constants`` for their state dir; outside a
hermes-agent checkout that module doesn't exist, so install the Ascent shim
(honours ``HERMES_HOME`` / ``ASCENT_HOME``) before any plugin module loads.
"""

from __future__ import annotations

import os
import sys

_SRC = os.path.join(os.path.dirname(__file__), "..", "src")
if _SRC not in sys.path:
    sys.path.insert(0, _SRC)

from ascent.plugins.compat import install_hermes_compat  # noqa: E402

install_hermes_compat()
