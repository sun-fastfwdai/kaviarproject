#!/usr/bin/env bash
# Local TikTok crawl control service. http://127.0.0.1:8791
# Writes to Kaviar DATABASE_URL (localhost:5432/kaviar).
set -euo pipefail
cd "$(dirname "$0")/../packages/agent-service"
if [ -x .venv/bin/python ]; then
  exec .venv/bin/python -m ascent.graph.http
fi
exec uv run python -m ascent.graph.http
