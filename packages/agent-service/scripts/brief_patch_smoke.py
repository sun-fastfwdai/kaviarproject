"""One real PATCH against the local database, then put it back.

The unit tests stub the plugin handler, so they prove the handover and nothing
about whether a brief actually moves. This drives the route end to end: real
pool, real ``campaign_brief_update``, real ``project_columns``. Run it against
a local database only.

    DATABASE_URL=... uv run python scripts/brief_patch_smoke.py <campaign-id>
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from aiohttp.test_utils import TestClient, TestServer  # noqa: E402

from ascent.platforms import brief_http  # noqa: E402
from ascent.platforms.http import HttpAdapter  # noqa: E402

FIELD = os.environ.get("SMOKE_FIELD", "approval_required")
VALUE = os.environ.get("SMOKE_VALUE", "브랜드 승인 후 게시")
# SMOKE_FIELDS wins when set: `{"disclosure": "...", "tone": "..."}`.
FIELDS = json.loads(os.environ.get("SMOKE_FIELDS") or "{}") or {FIELD: VALUE}


SELECT = (
    "select intake, posting_requirements from campaign_briefs where campaign_id::text = $1"
)


async def main(campaign_id: str) -> int:
    import asyncpg

    from ascent.config import Config

    # A connection of our own: the route's pool belongs to the app and goes
    # away with it, and we want to read the row after that has happened.
    conn = await asyncpg.connect(Config.from_env().database_url)
    before = await conn.fetchrow(SELECT, campaign_id)
    if before is None:
        print(f"no brief for {campaign_id}")
        return 1
    intake = json.loads(before["intake"]) if isinstance(before["intake"], str) else before["intake"]
    print(f"before: {dict((k, (intake.get('fields') or {}).get(k)) for k in FIELDS)}")

    client = TestClient(TestServer(HttpAdapter(port=0).build_app()))
    await client.start_server()
    try:
        resp = await client.patch(
            "/v1/creator-campaign/brief",
            json={"campaignId": campaign_id, "fields": FIELDS},
            headers={"x-user-id": "smoke"},
        )
        body = await resp.json()
    finally:
        await client.close()
    print(f"PATCH -> {resp.status}")
    decision = {
        k: body.get(k)
        for k in ("error", "changed", "cleared", "refused", "reasons", "rules", "invalid_criteria")
        if body.get(k)
    }
    print(json.dumps(decision, ensure_ascii=False, indent=2))

    after = await conn.fetchrow(SELECT, campaign_id)
    intake_after = (
        json.loads(after["intake"]) if isinstance(after["intake"], str) else after["intake"]
    )
    print(f"after:  {dict((k, (intake_after.get('fields') or {}).get(k)) for k in FIELDS)}")
    print(f"posting_requirements={after['posting_requirements']!r}")

    ok = resp.status == 200 and all(
        (intake_after.get("fields") or {}).get(k) == v for k, v in FIELDS.items()
    )

    # Put the row back the way it was, including the derived column.
    await conn.execute(
        "update campaign_briefs set intake = $2::jsonb, posting_requirements = $3 "
        "where campaign_id::text = $1",
        campaign_id,
        before["intake"] if isinstance(before["intake"], str) else json.dumps(intake),
        before["posting_requirements"],
    )
    print("restored")
    await conn.close()
    return 0 if ok else 1


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(__doc__)
        raise SystemExit(2)
    if os.environ.get("CREATOR_TEST_DB"):
        print("unset CREATOR_TEST_DB first — pick the database explicitly")
        raise SystemExit(2)
    raise SystemExit(asyncio.run(main(sys.argv[1])))
