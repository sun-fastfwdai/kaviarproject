#!/usr/bin/env bash
# Local retailer crawl control service. http://127.0.0.1:8793
# Port 8792 is the enrichment board.
# Writes to Kaviar DATABASE_URL (localhost:5432/kaviar).
set -euo pipefail
cd "$(dirname "$0")/../packages/agent-service"
if [ -x .venv/bin/python ]; then
  exec .venv/bin/python -m ascent.retail.http
fi
exec uv run python -m ascent.retail.http
