"""Pin the Railway agent service to the Python Dockerfile and start command.

The earlier Railpack deploys left a Next.js start command on the service. That
command cannot run in the Python image.
"""
from __future__ import annotations

import json
import subprocess
import sys

START = "sh -c 'mkdir -p \"$MARKET_RESEARCH_DIR\" \"$MARKETING_KITS_DIR\" && ASCENT_HTTP_PORT=${PORT:-8790} python -m ascent'"


def walk(node: object) -> list[tuple[str, dict]]:
    found: list[tuple[str, dict]] = []
    if isinstance(node, dict):
        name = node.get("name") or node.get("serviceName")
        sid = node.get("id") or node.get("serviceId")
        if isinstance(name, str) or isinstance(sid, str):
            found.append((str(sid or name), node))
        for key, value in node.items():
            if key in {"variables", "variable"}:
                continue
            found.extend(walk(value))
            if isinstance(value, dict) and (key == name or True):
                pass
        # Service maps are often keyed by id.
        if all(isinstance(v, dict) for v in node.values()) and node and "services" not in node:
            for key, value in node.items():
                if isinstance(value, dict) and ("deploy" in value or "build" in value or value.get("name")):
                    found.append((str(value.get("id") or key), value))
    elif isinstance(node, list):
        for item in node:
            found.extend(walk(item))
    return found


def main() -> None:
    service, env_name = sys.argv[1], sys.argv[2]
    cfg = json.loads(subprocess.check_output(["railway", "environment", "config", "--json", "-e", env_name], text=True))
    print("config keys", sorted(cfg) if isinstance(cfg, dict) else type(cfg).__name__)
    match = None
    row: dict | None = None
    found = walk(cfg)
    for sid, item in found:
        name = item.get("name") or item.get("serviceName")
        if sid == service or name == service:
            match, row = sid, item
            break
    if (not match or row is None) and len({sid for sid, _ in found}) == 1:
        match, row = found[0]
    if not match or row is None:
        names = sorted({str(item.get("name") or item.get("serviceName") or sid) for sid, item in found})
        raise SystemExit(f"could not find Railway service {service}; saw {names}")
    deploy = row.get("deploy") or {}
    build = row.get("build") or {}
    print(f"service {row.get('name') or match} builder={build.get('builder')} start={deploy.get('startCommand')} health={deploy.get('healthcheckPath')}")
    patch = {"services": {match: {
        "build": {"builder": "DOCKERFILE", "dockerfilePath": "packages/agent-service/Dockerfile"},
        "deploy": {"startCommand": START, "healthcheckPath": "/healthz", "healthcheckTimeout": 30},
    }}}
    subprocess.run(["railway", "environment", "edit", "-e", env_name, "--json"], input=json.dumps(patch), text=True, check=True)


if __name__ == "__main__":
    main()
