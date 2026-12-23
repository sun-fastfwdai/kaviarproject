#!/usr/bin/env bash
# Local enrichment pipeline board. http://127.0.0.1:8792
set -euo pipefail
cd "$(dirname "$0")/.."
exec node --env-file-if-exists=.env.local scripts/enrichment-board.mjs
