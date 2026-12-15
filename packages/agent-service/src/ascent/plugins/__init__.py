"""Ascent plugins — drop-in host for hermes-agent style plugins.

A plugin is a folder with ``plugin.yaml`` + ``__init__.py`` exposing
``register(ctx)``; ``ctx.register_tool(...)`` puts tools into the shared
:mod:`ascent.tools.registry` so the Campaign Manager loop can call them.

    from ascent.plugins import load_plugins, plugin_tool_names
    load_plugins(config.plugins_dirs, enabled=config.plugins_enabled)

See ``plugins/creator-campaign`` in this package for a reference plugin and
``README.md`` → *Plugins*.
"""

from __future__ import annotations

from .compat import get_hermes_home, install_hermes_compat
from .loader import (
    LoadedPlugin,
    PluginContext,
    PluginLoader,
    default_loader,
    load_plugins,
    loaded_plugins,
    plugin_tool_names,
    unload_plugins,
)
from .manifest import PluginManifest, discover_plugins

__all__ = [
    "LoadedPlugin",
    "PluginContext",
    "PluginLoader",
    "PluginManifest",
    "default_loader",
    "discover_plugins",
    "get_hermes_home",
    "install_hermes_compat",
    "load_plugins",
    "loaded_plugins",
    "plugin_tool_names",
    "unload_plugins",
]
