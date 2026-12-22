"""Pin the Railway agent service to the Python Dockerfile and start command.

The earlier Railpack deploys left a Next.js start command on the service. That
command cannot run in the Python image.
"""
from __future__ import annotations

import json
import subprocess
import sys

START = "sh -c 'mkdir -p \"$MARKET_RESEARCH_DIR\" \"$MARKETING_KITS_DIR\" && ASCENT_HTTP_PORT=${PORT:-8790} python -m ascent'"


def main() -> None:
    service, env_name = sys.argv[1], sys.argv[2]
    cfg = json.loads(subprocess.check_output(["railway", "environment", "config", "--json", "-e", env_name], text=True))
    services = cfg.get("services") or cfg
    match = None
    if isinstance(services, dict):
        for sid, row in services.items():
            name = (row or {}).get("name") or (row or {}).get("serviceName")
            if sid == service or name == service:
                match = sid
                deploy = (row or {}).get("deploy") or {}
                build = (row or {}).get("build") or {}
                print(f"service {name or sid} builder={build.get('builder')} start={deploy.get('startCommand')} health={deploy.get('healthcheckPath')}")
                break
    if not match:
        raise SystemExit(f"could not find Railway service {service}")
    patch = {"services": {match: {
        "build": {"builder": "DOCKERFILE", "dockerfilePath": "packages/agent-service/Dockerfile"},
        "deploy": {"startCommand": START, "healthcheckPath": "/healthz", "healthcheckTimeout": 30},
    }}}
    subprocess.check_call(["railway", "environment", "edit", "-e", env_name, "--json"], input=json.dumps(patch), text=True)


if __name__ == "__main__":
    main()
