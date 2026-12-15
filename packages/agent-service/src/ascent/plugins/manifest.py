"""Plugin manifest (``plugin.yaml``) — Hermes-compatible shape.

A plugin is a directory containing ``plugin.yaml`` (or ``.yml``) and an
``__init__.py`` that exposes ``register(ctx)``. Discovery mirrors Hermes'
``hermes_cli/plugins.py``: flat ``<root>/<slug>/`` or one category level
``<root>/<category>/<slug>/``; the plugin *key* is the path relative to the
plugin root (``creator-campaign`` or ``marketing/creator-campaign``).

``provides_tools`` is informational only — tools actually come from
``register(ctx)`` calls, exactly as upstream.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable

logger = logging.getLogger("ascent.plugins")

MANIFEST_NAMES = ("plugin.yaml", "plugin.yml")


@dataclass
class PluginManifest:
    key: str
    name: str
    path: Path
    version: str = ""
    description: str = ""
    author: str = ""
    kind: str = "standalone"
    provides_tools: list[str] = field(default_factory=list)
    requires_env: list[str] = field(default_factory=list)
    raw: dict[str, Any] = field(default_factory=dict)

    @property
    def module_name(self) -> str:
        """Synthetic import name, same convention as Hermes (``hermes_plugins.<slug>``)."""
        slug = self.key.replace("/", "__").replace("-", "_").replace(".", "_")
        return f"hermes_plugins.{slug}"

    @property
    def init_file(self) -> Path:
        return self.path / "__init__.py"


# ---------------------------------------------------------------------------
# YAML (PyYAML when installed; tiny fallback for the flat manifest shape)
# ---------------------------------------------------------------------------


def _parse_scalar(text: str) -> Any:
    value = text.strip()
    if not value:
        return ""
    if value[0] in "\"'" and value[-1] == value[0] and len(value) >= 2:
        return value[1:-1]
    if value.startswith("[") and value.endswith("]"):
        inner = value[1:-1].strip()
        return [_parse_scalar(p) for p in inner.split(",")] if inner else []
    lowered = value.lower()
    if lowered in {"true", "yes", "on"}:
        return True
    if lowered in {"false", "no", "off"}:
        return False
    if lowered in {"null", "~"}:
        return None
    return value


def _fallback_yaml(text: str) -> dict[str, Any]:
    """Parse ``key: value`` / ``key:`` + ``- item`` blocks. Enough for plugin.yaml."""
    out: dict[str, Any] = {}
    current_list: str | None = None
    for raw in text.splitlines():
        if raw.lstrip().startswith("#"):
            continue
        line = raw.split(" #", 1)[0].rstrip()
        if not line.strip():
            continue
        stripped = line.lstrip()
        if stripped.startswith("- ") and current_list is not None:
            out.setdefault(current_list, []).append(_parse_scalar(stripped[2:]))
            continue
        if line[0] in " \t":
            # Nested mapping we don't model; keep going without failing.
            continue
        if ":" not in line:
            continue
        key, _, rest = line.partition(":")
        key = key.strip()
        if not rest.strip():
            current_list = key
            out.setdefault(key, [])
        else:
            current_list = None
            out[key] = _parse_scalar(rest)
    return out


def parse_manifest_text(text: str) -> dict[str, Any]:
    try:
        import yaml  # type: ignore[import-untyped]

        data = yaml.safe_load(text) or {}
    except ImportError:
        data = _fallback_yaml(text)
    if not isinstance(data, dict):
        raise ValueError("plugin.yaml root must be a mapping")
    return data


def _as_str_list(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, str):
        return [value] if value.strip() else []
    if isinstance(value, (list, tuple)):
        return [str(v).strip() for v in value if str(v).strip()]
    return []


def load_manifest(plugin_dir: Path, root: Path) -> PluginManifest | None:
    """Read ``plugin_dir/plugin.yaml``; None when the dir isn't a plugin."""
    manifest_path = next((plugin_dir / n for n in MANIFEST_NAMES if (plugin_dir / n).is_file()), None)
    if manifest_path is None:
        return None
    if not (plugin_dir / "__init__.py").is_file():
        logger.warning("plugin %s has plugin.yaml but no __init__.py — skipping", plugin_dir)
        return None
    try:
        data = parse_manifest_text(manifest_path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        logger.warning("plugin %s: unreadable manifest (%s) — skipping", plugin_dir, exc)
        return None

    key = plugin_dir.resolve().relative_to(root.resolve()).as_posix()
    return PluginManifest(
        key=key,
        name=str(data.get("name") or plugin_dir.name),
        path=plugin_dir,
        version=str(data.get("version") or ""),
        description=str(data.get("description") or ""),
        author=str(data.get("author") or ""),
        kind=str(data.get("kind") or "standalone"),
        provides_tools=_as_str_list(data.get("provides_tools")),
        requires_env=_as_str_list(data.get("requires_env")),
        raw=data,
    )


def discover_plugins(roots: Iterable[str | Path]) -> list[PluginManifest]:
    """Find plugin dirs (depth ≤ 2) under each root, in stable order.

    Later roots do not override earlier keys: the first plugin seen for a key
    wins, so ``ASCENT_PLUGINS_DIR=repo/plugins:~/.hermes/plugins`` prefers the
    repo copy.
    """
    seen: set[str] = set()
    found: list[PluginManifest] = []
    for root_raw in roots:
        root = Path(root_raw).expanduser()
        if not root.is_dir():
            continue
        for child in sorted(root.iterdir()):
            if not child.is_dir() or child.name.startswith((".", "_")):
                continue
            manifest = load_manifest(child, root)
            if manifest is not None:
                if manifest.key not in seen:
                    seen.add(manifest.key)
                    found.append(manifest)
                continue
            # One category level: <root>/<category>/<slug>/plugin.yaml
            for grandchild in sorted(child.iterdir()):
                if not grandchild.is_dir() or grandchild.name.startswith((".", "_")):
                    continue
                nested = load_manifest(grandchild, root)
                if nested is not None and nested.key not in seen:
                    seen.add(nested.key)
                    found.append(nested)
    return found
