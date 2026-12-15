"""Plugin loader — Hermes-compatible ``register(ctx)`` contract on the Ascent registry.

Mirrors the load-bearing part of hermes-agent ``hermes_cli/plugins.py``:

    discover plugin.yaml → import __init__.py as hermes_plugins.<slug>
    → register(ctx) → ctx.register_tool(name, toolset, schema, handler, ...)

Hermes handlers are *synchronous* ``handler(args: dict, **kwargs) -> str`` and
receive ``task_id`` / ``session_id`` / ``user_task`` as keyword arguments. The
Ascent registry expects ``async handler(args, ctx: ToolContext) -> str``. The
loader wraps each plugin handler so it sees the Hermes calling convention
(kwargs filtered to what its signature accepts; sync handlers run in a worker
thread) and its result is coerced to a string.

Plugin tools are surfaced through :func:`plugin_tool_names` to any profile whose
``profile.yaml`` says ``plugins: all`` (see ``ascent.profiles.Profile.enabled_tools``).

This module deliberately does not import ``ascent.tools`` at module load —
``ascent.agent.ai_agent`` imports it, and ``ascent.tools`` imports the agent
package — so the registry is looked up lazily.
"""

from __future__ import annotations

import asyncio
import importlib.util
import inspect
import json
import logging
import os
import sys
import types
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Any, Callable, Iterable, Optional

from .compat import install_hermes_compat
from .manifest import PluginManifest, discover_plugins

if TYPE_CHECKING:  # pragma: no cover
    from ..tools.registry import ToolContext, ToolRegistry

logger = logging.getLogger("ascent.plugins")

_NAMESPACE = "hermes_plugins"


def _registry() -> "ToolRegistry":
    from ..tools.registry import registry

    return registry


def _ensure_namespace_package() -> None:
    if _NAMESPACE in sys.modules:
        return
    pkg = types.ModuleType(_NAMESPACE)
    pkg.__path__ = []  # type: ignore[attr-defined]
    pkg.__doc__ = "Synthetic parent package for dynamically loaded plugins."
    sys.modules[_NAMESPACE] = pkg


# ---------------------------------------------------------------------------
# Handler adaptation
# ---------------------------------------------------------------------------


def _coerce_result(result: Any) -> str:
    if isinstance(result, str):
        return result
    if result is None:
        return json.dumps({"status": "ok"})
    if isinstance(result, (dict, list)):
        try:
            return json.dumps(result, ensure_ascii=False, default=str)
        except (TypeError, ValueError):
            return str(result)
    return str(result)


def adapt_handler(handler: Callable[..., Any], tool_name: str) -> Callable[..., Any]:
    """Wrap a Hermes-style handler into the Ascent ``async (args, ctx) -> str`` shape."""
    try:
        sig = inspect.signature(handler)
        params = sig.parameters
        accepts_var_kw = any(p.kind is inspect.Parameter.VAR_KEYWORD for p in params.values())
        keyword_names = {
            name
            for name, p in params.items()
            if p.kind in (inspect.Parameter.KEYWORD_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD)
        }
    except (TypeError, ValueError):  # builtins / C callables
        accepts_var_kw = True
        keyword_names = set()
    is_coro = inspect.iscoroutinefunction(handler)

    async def _run(args: dict[str, Any], ctx: "ToolContext") -> str:
        hermes_kwargs: dict[str, Any] = {
            "task_id": getattr(ctx, "session_id", None),
            "session_id": getattr(ctx, "session_id", None),
            "user_task": "",
            # Extra context for Ascent-aware plugins; ignored by Hermes-only handlers.
            "session_key": getattr(ctx, "session_key", None),
            "campaign_id": getattr(ctx, "campaign_id", None),
            "ctx": ctx,
        }
        if not accepts_var_kw:
            hermes_kwargs = {k: v for k, v in hermes_kwargs.items() if k in keyword_names}
        if is_coro:
            result = await handler(args or {}, **hermes_kwargs)
        else:
            result = await asyncio.to_thread(handler, args or {}, **hermes_kwargs)
        return _coerce_result(result)

    _run.__name__ = f"plugin_tool_{tool_name}"
    return _run


# ---------------------------------------------------------------------------
# Context handed to register(ctx)
# ---------------------------------------------------------------------------


@dataclass
class LoadedPlugin:
    manifest: PluginManifest
    module: Any = None
    tools: list[str] = field(default_factory=list)
    toolsets: list[str] = field(default_factory=list)
    skills: dict[str, Path] = field(default_factory=dict)
    turn_handlers: list[str] = field(default_factory=list)
    skipped_tools: list[tuple[str, str]] = field(default_factory=list)

    @property
    def key(self) -> str:
        return self.manifest.key


class PluginContext:
    """What a plugin's ``register(ctx)`` receives. Same surface as Hermes' ``PluginContext``."""

    def __init__(self, loaded: LoadedPlugin, registry: "ToolRegistry") -> None:
        self._loaded = loaded
        self._registry = registry
        self.manifest = loaded.manifest
        self.plugin_dir = loaded.manifest.path

    # -- Hermes signature (positional order matters: plugins may pass positionally) --
    def register_tool(
        self,
        name: str,
        toolset: str,
        schema: dict[str, Any],
        handler: Callable[..., Any],
        check_fn: Optional[Callable[[], bool]] = None,
        requires_env: Optional[list[str]] = None,
        is_async: bool = False,  # noqa: ARG002 - inferred from the handler instead
        description: str = "",
        emoji: str = "",
        override: bool = False,
    ) -> None:
        key = self.manifest.key
        if not name or not isinstance(schema, dict):
            raise ValueError(f"plugin {key}: register_tool needs a name and a schema dict")

        missing_env = [v for v in (requires_env or []) if not os.environ.get(v)]
        if missing_env:
            self._loaded.skipped_tools.append((name, f"missing env: {', '.join(missing_env)}"))
            logger.info("plugin %s: tool '%s' skipped (missing env %s)", key, name, missing_env)
            return
        if check_fn is not None:
            try:
                ok = bool(check_fn())
            except Exception as exc:  # noqa: BLE001
                ok = False
                logger.warning("plugin %s: check_fn for '%s' raised: %s", key, name, exc)
            if not ok:
                self._loaded.skipped_tools.append((name, "check_fn returned false"))
                return

        if self._registry.has(name) and not override:
            existing = self._registry.get_toolset(name)
            if existing != toolset:
                self._loaded.skipped_tools.append((name, f"already registered in toolset '{existing}'"))
                logger.warning(
                    "plugin %s: tool '%s' collides with existing toolset '%s' — skipping (override=False)",
                    key,
                    name,
                    existing,
                )
                return

        schema = dict(schema)
        schema.setdefault("name", name)
        if description and not schema.get("description"):
            schema["description"] = description
        schema.setdefault("parameters", {"type": "object", "properties": {}})

        self._registry.register(
            name=name,
            toolset=toolset,
            schema=schema,
            handler=adapt_handler(handler, name),
            emoji=emoji,
        )
        self._loaded.tools.append(name)
        if toolset not in self._loaded.toolsets:
            self._loaded.toolsets.append(toolset)

    def register_skill(self, name: str, path: str | Path) -> None:
        """Record a plugin-bundled skill (``<plugin>:<skill>``). Readable via skill_view later."""
        skill_path = Path(path)
        if not skill_path.is_absolute():
            skill_path = self.plugin_dir / skill_path
        self._loaded.skills[f"{self.manifest.name}:{name}"] = skill_path

    def register_turn_handler(self, name: str, handler: Callable[..., Any]) -> None:
        """Claim whole turns for a profile that names *name* as its ``turn_handler``.

        The one extension point beyond tools: a plugin that owns a state
        machine (an intake sequence, say) runs the turn itself instead of
        hoping the model follows a prompt. The core resolves the name, so it
        still does not import this plugin.
        """
        from ..agent.turn_handlers import register_turn_handler as _register

        try:
            _register(name, handler)
        except (TypeError, ValueError) as exc:
            logger.warning("plugin %s: turn handler %r rejected (%s)", self.manifest.key, name, exc)
            return
        self._loaded.turn_handlers.append(name)

    def register_hook(self, *args: Any, **kwargs: Any) -> None:
        """Hermes lifecycle hooks are not modelled in Ascent; accepted and ignored."""
        logger.info("plugin %s: register_hook ignored (hooks not supported)", self.manifest.key)

    def register_cli_command(self, *args: Any, **kwargs: Any) -> None:
        logger.info("plugin %s: register_cli_command ignored", self.manifest.key)


# ---------------------------------------------------------------------------
# Loader
# ---------------------------------------------------------------------------


def _is_enabled(manifest: PluginManifest, enabled: Optional[Iterable[str]], disabled: Iterable[str]) -> bool:
    ids = {manifest.key, manifest.name}
    if ids & set(disabled):
        return False
    if enabled is None:
        return True
    return bool(ids & set(enabled))


class PluginLoader:
    def __init__(self, registry: Optional["ToolRegistry"] = None) -> None:
        self._registry_override = registry
        self.loaded: dict[str, LoadedPlugin] = {}

    @property
    def registry(self) -> "ToolRegistry":
        return self._registry_override or _registry()

    def load(
        self,
        roots: Iterable[str | Path],
        *,
        enabled: Optional[Iterable[str]] = None,
        disabled: Iterable[str] = (),
    ) -> list[LoadedPlugin]:
        """Discover and load plugins. Already-loaded keys are skipped (idempotent)."""
        install_hermes_compat()
        _ensure_namespace_package()
        enabled_list = list(enabled) if enabled is not None else None
        disabled_list = list(disabled)

        result: list[LoadedPlugin] = []
        for manifest in discover_plugins(roots):
            if manifest.key in self.loaded:
                result.append(self.loaded[manifest.key])
                continue
            if not _is_enabled(manifest, enabled_list, disabled_list):
                logger.info("plugin %s: not enabled — skipping", manifest.key)
                continue
            loaded = self._load_one(manifest)
            if loaded is not None:
                self.loaded[manifest.key] = loaded
                result.append(loaded)
        return result

    def _load_one(self, manifest: PluginManifest) -> Optional[LoadedPlugin]:
        loaded = LoadedPlugin(manifest=manifest)
        module_name = manifest.module_name
        try:
            spec = importlib.util.spec_from_file_location(
                module_name,
                manifest.init_file,
                submodule_search_locations=[str(manifest.path)],
            )
            if spec is None or spec.loader is None:
                raise ImportError(f"cannot build import spec for {manifest.init_file}")
            module = importlib.util.module_from_spec(spec)
            sys.modules[module_name] = module
            spec.loader.exec_module(module)
        except Exception:  # noqa: BLE001 - one bad plugin must not take the gateway down
            sys.modules.pop(module_name, None)
            logger.exception("plugin %s: import failed", manifest.key)
            return None

        register_fn = getattr(module, "register", None)
        if not callable(register_fn):
            logger.warning("plugin %s: no register(ctx) function — skipping", manifest.key)
            sys.modules.pop(module_name, None)
            return None

        loaded.module = module
        ctx = PluginContext(loaded, self.registry)
        try:
            register_fn(ctx)
        except Exception:  # noqa: BLE001
            logger.exception("plugin %s: register(ctx) failed; rolling back its tools", manifest.key)
            self._rollback(loaded)
            sys.modules.pop(module_name, None)
            return None

        logger.info(
            "plugin %s v%s: %d tool(s) %s%s",
            manifest.key,
            manifest.version or "?",
            len(loaded.tools),
            ", ".join(loaded.tools) or "(none)",
            f"; turn handler(s) {', '.join(loaded.turn_handlers)}" if loaded.turn_handlers else "",
        )
        return loaded

    def _rollback(self, loaded: LoadedPlugin) -> None:
        """Undo every registration a partially-loaded plugin made."""
        from ..agent.turn_handlers import unregister_turn_handler

        for name in loaded.tools:
            self.registry.unregister(name)
        for name in loaded.turn_handlers:
            unregister_turn_handler(name)

    def unload_all(self) -> None:
        for loaded in self.loaded.values():
            self._rollback(loaded)
            sys.modules.pop(loaded.manifest.module_name, None)
        self.loaded.clear()

    def tool_names(self) -> list[str]:
        out: list[str] = []
        for loaded in self.loaded.values():
            out.extend(n for n in loaded.tools if n not in out)
        return out

    def skills(self) -> dict[str, Path]:
        merged: dict[str, Path] = {}
        for loaded in self.loaded.values():
            merged.update(loaded.skills)
        return merged


# Process-wide default loader (what the gateway and the CM loop use).
default_loader = PluginLoader()


def load_plugins(
    roots: Iterable[str | Path],
    *,
    enabled: Optional[Iterable[str]] = None,
    disabled: Iterable[str] = (),
) -> list[LoadedPlugin]:
    return default_loader.load(roots, enabled=enabled, disabled=disabled)


def unload_plugins() -> None:
    default_loader.unload_all()


def plugin_tool_names() -> list[str]:
    """Tool names contributed by loaded plugins (appended to the CM allowlist)."""
    return default_loader.tool_names()


def loaded_plugins() -> list[LoadedPlugin]:
    return list(default_loader.loaded.values())
