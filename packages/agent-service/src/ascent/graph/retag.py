"""Backfill the crawl's target counts over accounts and pages already stored.

The crawl started counting a target (a US UGC or beauty creator, with an email
counted as a bonus) only after the columns existed, so everything walked before
that has ``is_beauty_business = false`` and NULL page stats. Seed ranking falls
back to the UGC rate for those pages, which is right for most of them and wrong
for the beauty businesses mixed in.

Two passes, each in short transactions so one of them never holds a connection
open across a full scan of the table:

1. Reclassify every account from the name and bio already stored, writing
   ``is_beauty_business``. The other tags are rewritten too, since the same
   function produced them and a rule may have changed since.
2. Recompute each page's ``target``, ``target_email``, ``us`` and ``new_target``
   from the accounts on it. ``new_target`` uses ``found_via_seed`` and
   ``found_via_page``, which record where an account was seen first.

Run from CI (``.github/workflows/graph-retag.yml``), not from a laptop: the
production database is shared with the live app.
"""

from __future__ import annotations

import logging
from typing import Any

from .classify import classify

__all__ = ["retag"]

logger = logging.getLogger("ascent.graph.retag")

#: Rows per transaction. Small enough that one batch is a few statements and a
#: few seconds, large enough that the round trips do not dominate.
BATCH = 2000

_ACCOUNTS = """
SELECT username, name, bio, region, tt_seller
FROM tiktok_accounts
WHERE username > $1
ORDER BY username
LIMIT $2
"""

_PAGES = """
SELECT seed, page_index FROM tiktok_page_stats
WHERE (seed, page_index) > ($1, $2)
ORDER BY seed, page_index
LIMIT $3
"""

# One page's accounts, joined through the edges that placed them there. An
# account counts as new on the page that first stored it.
_PAGE_COUNTS = """
SELECT
    count(*) FILTER (WHERE target) AS target,
    count(*) FILTER (WHERE target AND email IS NOT NULL) AS target_email,
    count(*) FILTER (WHERE us) AS us,
    count(*) FILTER (
        WHERE target AND found_via_seed = $1 AND found_via_page = $2
    ) AS new_target
FROM (
    SELECT a.email, a.found_via_seed, a.found_via_page,
           (
               (a.is_ugc OR (a.is_beauty AND NOT a.is_beauty_business))
               AND NOT (
                   a.metro = 'intl'
                   OR (a.metro IS NULL AND a.region IS NOT NULL AND a.region <> 'US')
               )
           ) AS target,
           (a.metro = ANY($3) OR (a.metro IS NULL AND a.region = 'US')) AS us
    FROM tiktok_follow_edges e
    JOIN tiktok_accounts a ON a.username = e.followed
    WHERE e.seed = $1 AND e.page_index = $2
) t
"""


async def retag(store: Any, *, log: Any = None) -> dict[str, int]:
    """Reclassify accounts, then recompute page stats. Returns row counts."""
    say = log or (lambda line: logger.info(line))
    accounts = await _retag_accounts(store, say)
    pages = await _retag_pages(store, say)
    return {"accounts": accounts, "pages": pages}


async def _retag_accounts(store: Any, say: Any) -> int:
    done = 0
    last = ""
    while True:
        async with store.pool.acquire() as conn:
            rows = await conn.fetch(_ACCOUNTS, last, BATCH)
            if not rows:
                return done
            params = [_reclassified(r) for r in rows]
            async with conn.transaction():
                await conn.executemany(
                    """
                    UPDATE tiktok_accounts
                    SET is_ugc = $2, is_beauty = $3, is_beauty_business = $4,
                        email = $5, city = $6, metro = $7, topics = $8::jsonb,
                        updated_at = now()
                    WHERE username = $1
                    """,
                    params,
                )
        last = rows[-1]["username"]
        done += len(rows)
        say(f"[retag ] accounts {done}  (through @{last})")


def _reclassified(row: Any) -> tuple[Any, ...]:
    import json

    tags = classify(row["name"], row["bio"], tt_seller=bool(row["tt_seller"]))
    return (
        row["username"],
        tags.is_ugc,
        tags.is_beauty,
        tags.is_beauty_business,
        tags.email,
        tags.city,
        tags.metro,
        json.dumps(tags.topics),
    )


async def _retag_pages(store: Any, say: Any) -> int:
    from .store import US_METROS

    done = 0
    last_seed, last_page = "", -1
    while True:
        async with store.pool.acquire() as conn:
            pages = await conn.fetch(_PAGES, last_seed, last_page, BATCH)
            if not pages:
                return done
            async with conn.transaction():
                for page in pages:
                    counts = await conn.fetchrow(
                        _PAGE_COUNTS, page["seed"], page["page_index"], list(US_METROS)
                    )
                    await conn.execute(
                        """
                        UPDATE tiktok_page_stats
                        SET target = $3, target_email = $4, new_target = $5, us = $6
                        WHERE seed = $1 AND page_index = $2
                        """,
                        page["seed"],
                        page["page_index"],
                        counts["target"],
                        counts["target_email"],
                        counts["new_target"],
                        counts["us"],
                    )
        last_seed, last_page = pages[-1]["seed"], pages[-1]["page_index"]
        done += len(pages)
        say(f"[retag ] pages {done}  (through @{last_seed} p{last_page})")
