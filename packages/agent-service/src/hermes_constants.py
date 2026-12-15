"""Stand-in for hermes-agent's ``hermes_constants`` so Hermes plugins import unchanged.

Plugins under ``plugins/`` (and ``~/.hermes/plugins``) do
``from hermes_constants import get_hermes_home`` to locate their state dir.
This module makes that import work inside the Ascent venv without a
hermes-agent checkout — including when a plugin's own ``tests/`` are run
standalone (``python -m pytest plugins/creator-campaign``), exactly like the
Hermes docs describe.

Resolution order: ``HERMES_HOME`` → ``ASCENT_HOME`` → ``~/.ascent``
(see :mod:`ascent.plugins.compat`).
"""

from __future__ import annotations

from ascent.plugins.compat import DEFAULT_HOME, get_hermes_home

__ascent_shim__ = True

__all__ = ["DEFAULT_HOME", "get_hermes_home"]
