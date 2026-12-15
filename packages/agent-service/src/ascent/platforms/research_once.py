"""One market brief on stdout.

The web app calls this when ``ASCENT_SERVICE_URL`` is set but nothing is
listening there. It is the same one-shot the HTTP route runs, without booting
the agent process.
"""

from __future__ import annotations

import asyncio
import json
import sys

from ascent.platforms.research_http import _default_store, _load_research, _make_llm


async def main() -> int:
    raw = sys.stdin.read()
    try:
        body = json.loads(raw) if raw.strip() else {}
    except json.JSONDecodeError:
        body = {}
    if not isinstance(body, dict):
        body = {}

    url = str(body.get("url") or "").strip()
    if not url:
        json.dump({"error": "url is required"}, sys.stdout, ensure_ascii=False)
        return 1

    MarketResearchInput, ResearchError, run_market_research = _load_research()
    requested = str(body.get("mode") or "").strip().lower()
    mode = requested if requested in ("live", "mock") else None
    llm = None
    if mode != "mock":
        try:
            llm = _make_llm()
        except Exception as exc:  # noqa: BLE001 - missing model is a result, not a crash
            json.dump({"error": "llm_not_configured", "reason": str(exc)}, sys.stdout, ensure_ascii=False)
            return 1

    try:
        result = await run_market_research(
            MarketResearchInput(url=url, notes=str(body.get("notes") or "")),
            llm,
            store=_default_store(),
            mode=mode,
        )
    except ResearchError as exc:
        json.dump(
            {"error": exc.code.lower(), "reason": str(exc), "problems": exc.problems},
            sys.stdout,
            ensure_ascii=False,
        )
        return 1

    json.dump(
        {
            "brief": result.brief.model_dump(mode="json"),
            "briefId": result.brief_id,
            "mode": result.mode,
            "saved": result.saved,
            "problems": result.problems,
        },
        sys.stdout,
        ensure_ascii=False,
    )
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
