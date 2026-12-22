"""Headers for Kay's internal HTTP API.

The web app rejects a missing or wrong ``KAY_INTERNAL_TOKEN``. Preview
deployments also sit behind Vercel Authentication, so a Railway process
must send the automation bypass or every tool call comes back as a login
page.
"""

from __future__ import annotations

import os


def kay_headers(extra: dict[str, str] | None = None) -> dict[str, str]:
    out = dict(extra or {})
    token = (os.environ.get("KAY_INTERNAL_TOKEN") or "").strip()
    if token:
        out["x-kay-internal-token"] = token
    bypass = (os.environ.get("VERCEL_AUTOMATION_BYPASS_SECRET") or "").strip()
    if bypass:
        out["x-vercel-protection-bypass"] = bypass
    return out
