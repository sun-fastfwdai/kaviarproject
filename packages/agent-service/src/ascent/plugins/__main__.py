"""``python -m ascent.plugins [list|tools]`` — inspect plugins without booting the gateway.

Uses the same env as the gateway (``ASCENT_PLUGINS_DIR``, ``ASCENT_PLUGINS_ENABLED``,
``ASCENT_PLUGINS_DISABLED``) but does not need DATABASE_URL or an LLM key.
"""

from __future__ import annotations

import json
import logging
import sys

from ..config import plugins_settings_from_env
from .loader import default_loader
from .manifest import discover_plugins


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    command = args[0] if args else "list"
    logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(name)s %(message)s")

    roots, enabled, disabled = plugins_settings_from_env()

    if command == "list":
        loaded = default_loader.load(roots, enabled=enabled, disabled=disabled)
        loaded_keys = {p.key for p in loaded}
        rows = []
        for manifest in discover_plugins(roots):
            entry = default_loader.loaded.get(manifest.key)
            rows.append(
                {
                    "key": manifest.key,
                    "name": manifest.name,
                    "version": manifest.version,
                    "path": str(manifest.path),
                    "loaded": manifest.key in loaded_keys,
                    "tools": entry.tools if entry else [],
                    "skipped_tools": entry.skipped_tools if entry else [],
                    "description": manifest.description,
                }
            )
        print(json.dumps({"roots": [str(r) for r in roots], "plugins": rows}, ensure_ascii=False, indent=2))
        return 0

    if command == "tools":
        default_loader.load(roots, enabled=enabled, disabled=disabled)
        defs = default_loader.registry.get_definitions(default_loader.tool_names())
        print(json.dumps([d["function"] for d in defs], ensure_ascii=False, indent=2))
        return 0

    print("usage: python -m ascent.plugins [list|tools]", file=sys.stderr)
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
