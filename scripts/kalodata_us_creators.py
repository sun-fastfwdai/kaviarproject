#!/usr/bin/env python3
"""Load the US Kalodata creator list into Postgres. See the node script."""

from __future__ import annotations

import os
import sys
from pathlib import Path

SCRIPT = Path(__file__).with_suffix(".mjs")


if __name__ == "__main__":
    os.execvp("node", ["node", str(SCRIPT), *sys.argv[1:]])
