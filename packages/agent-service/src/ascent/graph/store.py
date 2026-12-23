"""Postgres store for the creator graph.

The one rule that shapes this module: a following page is committed in a single
transaction together with the seed's next ``page_id``. Accounts, edges, the page
stat row, the seed checkpoint and the run's request counter move as one unit, so
a process killed mid-seed resumes at the next page instead of refetching pages
it already paid for.

Schema lives in the Drizzle migration ``0048_tiktok_ingest``; this module only
reads and writes it via asyncpg, the same arrangement as
:mod:`ascent.session_store`. The crawl uses Kaviar ``DATABASE_URL``.
"""

from __future__ import annotations

import json
import uuid
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Any, Iterable

from ..config import asyncpg_connect_kwargs
from .classify import Tags, classify, is_target
from .tikhub import PAGE_SIZE, RawAccount

__all__ = [
    "AccountRow",
    "BOOST_METROS",
    "US_METROS",
    "account_geo",
    "seed_score",
    "SEEDABLE_SQL",
    "TARGET_VALUE_SQL",
    "ENGAGEMENT_CEILING",
    "FALLBACK_METRO",
    "PRIMARY_METROS",
    "SECONDARY_METROS",
    "PageStat",
    "PgGraphStore",
    "SeedState",
    "campaign_order_by",
    "candidate_view",
    "engagement_metrics",
    "page_stat",
    "tag_accounts",
]


@dataclass
class AccountRow:
    """A person from a following page plus the tags we derived from the bio."""

    raw: RawAccount
    tags: Tags


@dataclass
class PageStat:
    seed: str
    page_index: int
    n: int = 0
    new_unique: int = 0
    ugc: int = 0
    beauty: int = 0
    email: int = 0
    metro: int = 0
    # ``target`` is what the crawl collects: a US (or no-location) UGC or beauty
    # creator. ``target_email`` is the subset with a contact address — a bonus,
    # not a requirement. ``new_target`` counts targets seen for the first time.
    target: int = 0
    target_email: int = 0
    new_target: int = 0
    us: int = 0

    def as_dict(self) -> dict[str, Any]:
        return {
            "page": self.page_index,
            "n": self.n,
            "new": self.new_unique,
            "ugc": self.ugc,
            "beauty": self.beauty,
            "email": self.email,
            "metro": self.metro,
            "target": self.target,
            "target_email": self.target_email,
            "new_target": self.new_target,
            "us": self.us,
        }


@dataclass
class SeedState:
    username: str
    status: str = "in_progress"
    page_id: str | None = None
    pages_done: int = 0
    accounts_seen: int = 0
    accounts_new: int = 0
    note: str | None = None


# Metro keys that count as "target" in the harvest curve. "other" is recorded
# but does not count, so the curve answers "how many big-city people per page".
# Where we want creators, in order. LA and California come first; New York and
# Miami are the second choice; any other US city is the fallback once the target
# metros stop yielding. `intl` gets no tier at all — those accounts are still
# stored and still reachable, they just never float up.
PRIMARY_METROS = ("la", "california")
SECONDARY_METROS = ("new_york", "miami")
FALLBACK_METRO = "other"
BOOST_METROS = PRIMARY_METROS + SECONDARY_METROS
#: Every metro key that is a US place. Crawl seeds target the whole US; the
#: campaign search keeps the tiered order above.
US_METROS = BOOST_METROS + (FALLBACK_METRO,)

# Seed scoring. Measured on 2.5k walked seeds (2026-09): the UGC share of the
# seeds whose lists contained a candidate predicts the candidate's own list —
# under 10% ended under 20% UGC 99% of the time, 45%+ only 20% of the time.
# Accounts with 5k+ followers hid their following list 55-71% of the time,
# smaller ones 21%.
#: A seed's harvest counts once it has walked at least this many accounts.
MIN_RATED_SEED_ACCOUNTS = 15
#: Neighbour rate assumed for a candidate no measured seed has listed yet. It is
#: also blended in once, so one strong neighbour does not outrank five.
SEED_RATE_PRIOR = 0.15
LOCK_RISK_FOLLOWERS = 5000
OPEN_ODDS_SMALL = 0.8
OPEN_ODDS_LARGE = 0.4
#: No place in the bio and no registration country: probably US (most accounts
#: we reach are), but not known to be.
UNKNOWN_GEO_WEIGHT = 0.85


def account_geo(metro: str | None, region: str | None) -> str:
    """``us``, ``intl`` or ``unknown``. A place named in the bio beats the
    registration country, which is where the account was opened, not where the
    person lives now."""
    if metro in US_METROS or (not metro and region == "US"):
        return "us"
    if metro == "intl" or (not metro and region):
        return "intl"
    return "unknown"


def seed_score(*, rate_sum: float, rated: int, followers: int, geo: str) -> float:
    """Expected target value of a candidate's following list, times the odds the
    list is open at all. Same formula as the SQL in ``candidates``.

    ``rate_sum`` is the sum of the target value of the walked seeds that listed
    this account. Target value counts an email-bearing target as 1.5, so a
    neighbourhood that also yields contact addresses outranks one that does not.
    """
    rate = (rate_sum + SEED_RATE_PRIOR) / (rated + 1)
    odds = OPEN_ODDS_LARGE if followers >= LOCK_RISK_FOLLOWERS else OPEN_ODDS_SMALL
    weight = UNKNOWN_GEO_WEIGHT if geo == "unknown" else 1.0
    return rate * odds * weight


#: Who may be expanded. UGC always; a beauty creator yes; a beauty business
#: (salon, shop) no. Shared by the candidate query and the expand gate.
SEEDABLE_SQL = "(a.is_ugc OR (a.is_beauty AND NOT a.is_beauty_business))"

#: What one page was worth, per account seen. An email-bearing target counts as
#: one and a half. Pages walked before target counts existed fall back to their
#: UGC rate, so the crawl keeps ranking while the backfill is unfinished.
TARGET_VALUE_SQL = """
    CASE WHEN sum(target) IS NULL THEN sum(ugc)::float / sum(n)
         ELSE (sum(target) + 0.5 * sum(target_email))::float / sum(n) END"""

#: Display order for the crawl analytics. Keys match ``tiktok_accounts.metro``.
METRO_LABELS: tuple[tuple[str, str], ...] = (
    ("la", "LA"),
    ("california", "캘리포니아"),
    ("new_york", "뉴욕"),
    ("miami", "마이애미"),
    ("other", "기타 미국"),
    ("intl", "해외"),
    ("unknown", "위치 없음"),
)


def fill_harvest_days(rows: Iterable[Any], *, today: date | None = None, days: int = 30) -> list[dict[str, Any]]:
    """One entry per UTC day, oldest first, with zeros where nothing was collected."""
    end = today or datetime.now(timezone.utc).date()
    by_day: dict[date, Any] = {}
    for row in rows:
        day = row["day"]
        if isinstance(day, datetime):
            day = day.date()
        by_day[day] = row
    out: list[dict[str, Any]] = []
    for offset in range(days - 1, -1, -1):
        day = end - timedelta(days=offset)
        row = by_day.get(day)
        out.append(
            {
                "day": day.isoformat(),
                "accounts": int(row["n"]) if row else 0,
                "ugc": int(row["ugc"]) if row else 0,
                "email": int(row["email"]) if row else 0,
            }
        )
    return out

#: Ceiling on the stored engagement figure, which is lifetime average hearts
#: per video as a percentage of followers. Above 100% is ordinary — TikTok
#: shows a video to people who do not follow the account — but the column also
#: holds negatives and values in the tens of thousands. Campaign candidates are
#: ranked by this number, so without a band those artifacts sit at the top of
#: the very list a user is asked to approve.
ENGAGEMENT_CEILING = 1000

#: Fewest posted videos a campaign candidate may have. Below this there is too
#: little content to judge fit, and the engagement figure rests on a handful of
#: posts. Crawl seed picks ignore it: a thin account can still follow good ones.
MIN_CAMPAIGN_VIDEOS = 10


def _gmv_level_sql(expr: str) -> str:
    """Trailing-30-day GMV band. Same cuts as gmvLevel in the web app."""
    return f"""CASE
        WHEN {expr} < 1000 THEN 0
        WHEN {expr} < 5000 THEN 1
        WHEN {expr} < 25000 THEN 2
        WHEN {expr} < 60000 THEN 3
        WHEN {expr} < 150000 THEN 4
        WHEN {expr} < 400000 THEN 5
        WHEN {expr} < 1500000 THEN 6
        ELSE 7
    END"""


def _kalodata_clause(
    params: list[Any],
    *,
    gmv_min: float | None,
    gmv_max: float | None,
    levels: Iterable[int],
) -> str:
    """Keep a person whose highest Kalodata revenue matches the bounds and levels."""
    having: list[str] = []
    if gmv_min is not None:
        params.append(float(gmv_min))
        having.append(f"max(s.revenue) >= ${len(params)}")
    if gmv_max is not None:
        params.append(float(gmv_max))
        having.append(f"max(s.revenue) <= ${len(params)}")
    chosen = sorted({int(level) for level in levels if 0 <= int(level) <= 7})
    if chosen:
        params.append(chosen)
        having.append(f"({_gmv_level_sql('max(s.revenue)')}) = ANY(${len(params)}::int[])")
    having_sql = f" HAVING {' AND '.join(having)}" if having else ""
    return (
        "AND EXISTS (SELECT 1 FROM tiktok_kalodata_stats s "
        "WHERE s.username = a.username AND s.revenue IS NOT NULL AND s.revenue > 0"
        f"{having_sql})"
    )


def campaign_order_by(*, prefer_smallest: bool) -> str:
    """ORDER BY for a campaign search.

    The default ranks a reachable, contactable account ahead of a bigger one.
    With no budget the follower count is the point, so it leads and the rest
    only breaks ties.

    ``followers`` defaults to 0 on an account we have seen in someone's
    following list but not expanded yet, so 0 means "not collected", not "a
    very small creator". Plain ``ASC`` put every one of those at the top of a
    gifting search and the board opened on rows reading 0 팔로워 · 0.0% ER.
    ``NULLIF`` sends them to the end, where an unknown belongs.
    """
    metro = f"""CASE WHEN a.metro = ANY($1) THEN 3
                          WHEN a.metro = ANY($2) THEN 2
                          WHEN a.metro = '{FALLBACK_METRO}' THEN 1
                          ELSE 0 END DESC"""
    contactable = "(a.email IS NOT NULL)::int DESC,\n                     a.engagement_rate DESC NULLS LAST"
    if prefer_smallest:
        return f"NULLIF(a.followers, 0) ASC NULLS LAST,\n                     {metro},\n                     {contactable}"
    return f"{metro},\n                     {contactable},\n                     a.followers DESC"


def engagement_metrics(
    *, hearts: int, videos: int, followers: int
) -> tuple[float | None, float | None]:
    """Lifetime proxies from following-page stats.

    Returns ``(hearts_per_video, engagement_rate_percent)``. Either side is
    NULL when the inputs cannot support it — zero videos or zero followers —
    so "unknown" stays distinct from a real zero.
    """
    if videos <= 0:
        return None, None
    hpv = hearts / videos
    if followers <= 0:
        return hpv, None
    return hpv, 100.0 * hpv / followers


def tag_accounts(users: Iterable[RawAccount]) -> list[AccountRow]:
    return [
        AccountRow(raw=u, tags=classify(u.name, u.bio, tt_seller=u.tt_seller)) for u in users
    ]


def page_stat(
    seed: str, page_index: int, rows: list[AccountRow], new_usernames: set[str]
) -> PageStat:
    """Harvest counts for one page. Shared by every store implementation."""
    targets = [r for r in rows if _is_target_row(r)]
    return PageStat(
        seed=seed,
        page_index=page_index,
        n=len(rows),
        new_unique=sum(1 for r in rows if r.raw.username in new_usernames),
        ugc=sum(1 for r in rows if r.tags.is_ugc),
        beauty=sum(1 for r in rows if r.tags.is_beauty),
        email=sum(1 for r in rows if r.tags.email),
        metro=sum(1 for r in rows if r.tags.metro in BOOST_METROS),
        target=len(targets),
        target_email=sum(1 for r in targets if r.tags.email),
        new_target=sum(1 for r in targets if r.raw.username in new_usernames),
        us=sum(1 for r in rows if _row_geo(r) == "us"),
    )


def _row_geo(row: AccountRow) -> str:
    return account_geo(row.tags.metro, row.raw.region)


def _is_target_row(row: AccountRow) -> bool:
    t = row.tags
    return is_target(
        is_ugc=t.is_ugc,
        is_beauty=t.is_beauty,
        is_beauty_business=t.is_beauty_business,
        geo=_row_geo(row),
    )


_CANDIDATE_SELECT = """
    SELECT a.username, a.name, a.followers, a.following, a.hearts, a.videos,
           a.email, a.is_ugc, a.is_beauty, a.city, a.metro, a.region, a.topics,
           a.found_via_seed, a.sec_uid
    FROM tiktok_accounts a
    LEFT JOIN tiktok_seeds s ON s.username = a.username
    WHERE a.expanded_at IS NULL
      AND s.username IS NULL
      AND a.private = FALSE
      AND (a.following IS NULL OR a.following > 0)
"""

# How accounts with identical tags are broken apart. An unknown following count
# sorts after every known one under `cheapest`: unknown is not the same as cheap,
# and we would rather spend the budget on a cost we can see.
_TIEBREAK_SQL = {
    "quality": "followers DESC",
    "cheapest": "(following IS NULL)::int ASC, following ASC, followers DESC",
}


#: No crawl statement is worth holding a connection longer than this. The web
#: app shares this database through the same pooler, so a read that runs for
#: minutes is not slow — it is an outage for everything else.
STATEMENT_TIMEOUT_MS = 30_000

#: Giving up on a connection, rather than queueing for one forever.
#:
#: ``STATEMENT_TIMEOUT_MS`` only starts counting once a statement runs, so it
#: says nothing about the wait to get a connection at all — and asyncpg's
#: ``acquire()`` waits without limit by default. A seed pick that took three
#: and a half minutes spent most of that queued behind board reads on this
#: same four-connection pool, which no statement cap could have cut short.
ACQUIRE_TIMEOUT_S = 10.0

#: How many accounts may enter the seed ranking.
#:
#: The scoring join reads every follow edge that points at a candidate, so the
#: cost tracks the size of this set rather than the size of the answer. Left
#: unbounded it grew with the table: once the crawl had collected enough, one
#: ``candidates()`` call ran long enough to fill the shared pooler and the web
#: app started answering 500. Cutting to the best N by the cheap tiebreak
#: first bounds the join, at the cost of ranking best-of-N instead of
#: best-of-everything. That trade is deliberate — an unbounded ranking that
#: takes the site down is worth less than a bounded one that returns.
CANDIDATE_POOL_CAP = 5_000


async def _cap_statement_time(conn: Any) -> None:
    await conn.execute(f"SET statement_timeout = {STATEMENT_TIMEOUT_MS}")


class PgGraphStore:
    """asyncpg-backed store. ``connect()`` before use, ``close()`` after."""

    def __init__(self, database_url: str) -> None:
        self._database_url = database_url
        self._pool: Any | None = None
        #: True when the pool was handed in. Closing someone else's pool would
        #: take the whole agent's database down with this store.
        self._borrowed = False

    @classmethod
    def from_pool(cls, pool: Any) -> "PgGraphStore":
        """Read the graph through a pool that is already open.

        The crawler owns its connection; an agent turn does not. It already
        holds a pool to the same database (``ctx.store.pool``), so opening a
        second one per tool call would spend connections to read a few rows.
        """
        store = cls("")
        store._pool = pool
        store._borrowed = True
        return store

    async def connect(self) -> None:
        if self._pool is None:
            import asyncpg

            self._pool = await asyncpg.create_pool(
                self._database_url,
                min_size=1,
                max_size=4,
                init=_cap_statement_time,
                **asyncpg_connect_kwargs(self._database_url),
            )

    async def close(self) -> None:
        if self._pool is not None and not self._borrowed:
            await self._pool.close()
        self._pool = None

    @property
    def pool(self) -> Any:
        if self._pool is None:
            raise RuntimeError("PgGraphStore.connect() must be called before use")
        return self._pool

    # -- runs ---------------------------------------------------------------

    async def create_run(self, goal: str, max_requests: int) -> str:
        run_id = str(uuid.uuid4())
        async with self.pool.acquire() as conn:
            await conn.execute(
                """
                INSERT INTO tiktok_crawl_runs (id, goal, max_requests, status)
                VALUES ($1, $2, $3, 'running')
                """,
                run_id,
                goal,
                max_requests,
            )
        return run_id

    async def finish_run(
        self, run_id: str, *, requests_used: int, seeds_expanded: int, exit_reason: str, note: str
    ) -> None:
        async with self.pool.acquire() as conn:
            await conn.execute(
                """
                UPDATE tiktok_crawl_runs
                SET requests_used = $2, seeds_expanded = $3, status = 'done',
                    exit_reason = $4, note = $5, updated_at = now()
                WHERE id = $1
                """,
                run_id,
                requests_used,
                seeds_expanded,
                exit_reason,
                note[:2000],
            )

    async def close_orphaned_runs(self) -> int:
        """Mark runs left ``running`` by a dead process as stopped.

        The crawl commits each page on its own, so the accounts are already
        saved. The run row is the only thing that would otherwise stay open.
        """
        async with self.pool.acquire() as conn:
            status = await conn.execute(
                """
                UPDATE tiktok_crawl_runs
                SET status = 'done', exit_reason = 'stopped',
                    note = 'service restarted before this run finished',
                    updated_at = now()
                WHERE status = 'running'
                """
            )
        # asyncpg returns "UPDATE <n>".
        try:
            return int(str(status).rsplit(" ", 1)[-1])
        except ValueError:
            return 0

    async def recent_runs(self, limit: int = 8) -> list[dict[str, Any]]:
        async with self.pool.acquire() as conn:
            rows = await conn.fetch(
                """
                SELECT id, goal, max_requests, requests_used, seeds_expanded,
                       status, exit_reason, note, started_at, updated_at
                FROM tiktok_crawl_runs
                ORDER BY started_at DESC
                LIMIT $1
                """,
                limit,
            )
        return [
            {
                "id": r["id"],
                "goal": r["goal"],
                "maxRequests": r["max_requests"],
                "requestsUsed": r["requests_used"],
                "seedsExpanded": r["seeds_expanded"],
                "status": r["status"],
                "exitReason": r["exit_reason"],
                "note": (r["note"] or "")[:240],
                "startedAt": r["started_at"].isoformat() if r["started_at"] else None,
                "updatedAt": r["updated_at"].isoformat() if r["updated_at"] else None,
            }
            for r in rows
        ]

    async def harvest_summary(self) -> dict[str, Any]:
        """How much the crawl added over 1 day, 7 days, 30 days, and a year.

        Accounts are counted by ``first_seen_at``. A later bio edit does not
        move them into a new window. Contactable means UGC with an email.
        Metro is the four target cities. Seeds and TikHub requests use their
        own timestamps.
        """
        metros = list(BOOST_METROS)
        async with self.pool.acquire() as conn:
            accounts = await conn.fetchrow(
                """
                SELECT
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date) AS n_1d,
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date AND is_ugc) AS ugc_1d,
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date AND is_ugc AND coalesce(email, '') <> '') AS contact_1d,
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date AND metro = ANY($1::text[])) AS metro_1d,

                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date - 6) AS n_7d,
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date - 6 AND is_ugc) AS ugc_7d,
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date - 6 AND is_ugc AND coalesce(email, '') <> '') AS contact_7d,
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date - 6 AND metro = ANY($1::text[])) AS metro_7d,

                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date - 29) AS n_30d,
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date - 29 AND is_ugc) AS ugc_30d,
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date - 29 AND is_ugc AND coalesce(email, '') <> '') AS contact_30d,
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date - 29 AND metro = ANY($1::text[])) AS metro_30d,

                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date - 364) AS n_365d,
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date - 364 AND is_ugc) AS ugc_365d,
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date - 364 AND is_ugc AND coalesce(email, '') <> '') AS contact_365d,
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date - 364 AND metro = ANY($1::text[])) AS metro_365d
                FROM tiktok_accounts
                WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date - 364
                """,
                metros,
            )
            seeds = await conn.fetchrow(
                """
                SELECT
                  count(*) FILTER (WHERE status = 'expanded' AND expanded_at >= (now() AT TIME ZONE 'UTC')::date) AS s_1d,
                  count(*) FILTER (WHERE status = 'expanded' AND expanded_at >= (now() AT TIME ZONE 'UTC')::date - 6) AS s_7d,
                  count(*) FILTER (WHERE status = 'expanded' AND expanded_at >= (now() AT TIME ZONE 'UTC')::date - 29) AS s_30d,
                  count(*) FILTER (WHERE status = 'expanded' AND expanded_at >= (now() AT TIME ZONE 'UTC')::date - 364) AS s_365d
                FROM tiktok_seeds
                """
            )
            requests = await conn.fetchrow(
                """
                SELECT
                  coalesce(sum(requests_used) FILTER (WHERE started_at >= (now() AT TIME ZONE 'UTC')::date), 0) AS r_1d,
                  coalesce(sum(requests_used) FILTER (WHERE started_at >= (now() AT TIME ZONE 'UTC')::date - 6), 0) AS r_7d,
                  coalesce(sum(requests_used) FILTER (WHERE started_at >= (now() AT TIME ZONE 'UTC')::date - 29), 0) AS r_30d,
                  coalesce(sum(requests_used) FILTER (WHERE started_at >= (now() AT TIME ZONE 'UTC')::date - 364), 0) AS r_365d
                FROM tiktok_crawl_runs
                """
            )
            daily = await conn.fetch(
                """
                SELECT (first_seen_at AT TIME ZONE 'UTC')::date AS day,
                       count(*) AS n,
                       count(*) FILTER (WHERE is_ugc) AS ugc,
                       count(*) FILTER (WHERE coalesce(email, '') <> '') AS email
                FROM tiktok_accounts
                WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date - 364
                GROUP BY 1
                ORDER BY 1
                """
            )
        now = datetime.now(timezone.utc)
        spans = (("1d", "1일", 1), ("7d", "7일", 7), ("30d", "30일", 30), ("365d", "1년", 365))
        windows = [
            {
                "id": key,
                "label": label,
                "since": (now.date() - timedelta(days=span - 1)).isoformat(),
                "until": now.date().isoformat(),
                "accounts": int(accounts[f"n_{key}"]),
                "ugc": int(accounts[f"ugc_{key}"]),
                "contact": int(accounts[f"contact_{key}"]),
                "metro": int(accounts[f"metro_{key}"]),
                "seeds": int(seeds[f"s_{key}"]),
                "requests": int(requests[f"r_{key}"]),
            }
            for key, label, span in spans
        ]
        metro_rows = await self._harvest_metros()
        other_platforms = await self._campaign_platforms()
        return {
            "windows": windows,
            "days": [
                {
                    "day": (row["day"].date() if isinstance(row["day"], datetime) else row["day"]).isoformat(),
                    "accounts": int(row["n"]),
                    "ugc": int(row["ugc"]),
                    "email": int(row["email"]),
                }
                for row in daily
            ],
            "metros": metro_rows,
            "platforms": other_platforms,
        }

    async def _harvest_metros(self) -> list[dict[str, Any]]:
        async with self.pool.acquire() as conn:
            rows = await conn.fetch(
                """
                SELECT coalesce(nullif(metro, ''), 'unknown') AS metro,
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date) AS n_1d,
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date AND is_ugc) AS ugc_1d,
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date AND is_ugc AND coalesce(email, '') <> '') AS contact_1d,
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date - 6) AS n_7d,
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date - 6 AND is_ugc) AS ugc_7d,
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date - 6 AND is_ugc AND coalesce(email, '') <> '') AS contact_7d,
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date - 29) AS n_30d,
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date - 29 AND is_ugc) AS ugc_30d,
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date - 29 AND is_ugc AND coalesce(email, '') <> '') AS contact_30d,
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date - 364) AS n_365d,
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date - 364 AND is_ugc) AS ugc_365d,
                  count(*) FILTER (WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date - 364 AND is_ugc AND coalesce(email, '') <> '') AS contact_365d
                FROM tiktok_accounts
                WHERE first_seen_at >= (now() AT TIME ZONE 'UTC')::date - 364
                GROUP BY 1
                """
            )
        labels = dict(METRO_LABELS)
        rank = {key: i for i, (key, _) in enumerate(METRO_LABELS)}
        built = []
        for row in rows:
            key = row["metro"]
            built.append(
                {
                    "id": key,
                    "label": labels.get(key, key),
                    "1d": {"accounts": int(row["n_1d"]), "ugc": int(row["ugc_1d"]), "contact": int(row["contact_1d"])},
                    "7d": {"accounts": int(row["n_7d"]), "ugc": int(row["ugc_7d"]), "contact": int(row["contact_7d"])},
                    "30d": {"accounts": int(row["n_30d"]), "ugc": int(row["ugc_30d"]), "contact": int(row["contact_30d"])},
                    "365d": {"accounts": int(row["n_365d"]), "ugc": int(row["ugc_365d"]), "contact": int(row["contact_365d"])},
                }
            )
        built.sort(key=lambda item: (rank.get(item["id"], 50), -item["365d"]["accounts"]))
        return built

    async def _campaign_platforms(self) -> list[dict[str, Any]]:
        """Instagram and YouTube live in the campaign influencer list, not the crawl."""
        async with self.pool.acquire() as conn:
            totals = await conn.fetch(
                """
                SELECT platform,
                  count(*) FILTER (WHERE created_at >= (now() AT TIME ZONE 'UTC')::date) AS n_1d,
                  count(*) FILTER (WHERE created_at >= (now() AT TIME ZONE 'UTC')::date AND coalesce(email, '') <> '') AS email_1d,
                  count(*) FILTER (WHERE created_at >= (now() AT TIME ZONE 'UTC')::date - 6) AS n_7d,
                  count(*) FILTER (WHERE created_at >= (now() AT TIME ZONE 'UTC')::date - 6 AND coalesce(email, '') <> '') AS email_7d,
                  count(*) FILTER (WHERE created_at >= (now() AT TIME ZONE 'UTC')::date - 29) AS n_30d,
                  count(*) FILTER (WHERE created_at >= (now() AT TIME ZONE 'UTC')::date - 29 AND coalesce(email, '') <> '') AS email_30d,
                  count(*) FILTER (WHERE created_at >= (now() AT TIME ZONE 'UTC')::date - 364) AS n_365d,
                  count(*) FILTER (WHERE created_at >= (now() AT TIME ZONE 'UTC')::date - 364 AND coalesce(email, '') <> '') AS email_365d,
                  count(*) AS n_all,
                  count(*) FILTER (WHERE coalesce(email, '') <> '') AS email_all
                FROM influencers
                WHERE platform IN ('instagram', 'youtube')
                GROUP BY platform
                """
            )
            daily = await conn.fetch(
                """
                SELECT platform, (created_at AT TIME ZONE 'UTC')::date AS day,
                       count(*) AS n,
                       count(*) FILTER (WHERE coalesce(email, '') <> '') AS email
                FROM influencers
                WHERE platform IN ('instagram', 'youtube')
                GROUP BY 1, 2
                ORDER BY 2
                """
            )
        by_id = {row["platform"]: row for row in totals}
        days_by: dict[str, list[dict[str, Any]]] = {"instagram": [], "youtube": []}
        for row in daily:
            day = row["day"]
            if isinstance(day, datetime):
                day = day.date()
            days_by.setdefault(row["platform"], []).append(
                {"day": day.isoformat(), "accounts": int(row["n"]), "email": int(row["email"])}
            )
        labels = (("instagram", "Instagram"), ("youtube", "YouTube"))
        platforms = []
        for key, label in labels:
            row = by_id.get(key)
            windows = []
            for span, span_label in (("1d", "1일"), ("7d", "7일"), ("30d", "30일"), ("365d", "1년")):
                windows.append(
                    {
                        "id": span,
                        "label": span_label,
                        "accounts": int(row[f"n_{span}"]) if row else 0,
                        "email": int(row[f"email_{span}"]) if row else 0,
                    }
                )
            platforms.append(
                {
                    "id": key,
                    "label": label,
                    "source": "campaign",
                    "total": int(row["n_all"]) if row else 0,
                    "email": int(row["email_all"]) if row else 0,
                    "windows": windows,
                    "days": days_by.get(key, []),
                }
            )
        return platforms

    # -- reads --------------------------------------------------------------

    async def counts(self) -> dict[str, Any]:
        async with self.pool.acquire() as conn:
            row = await conn.fetchrow(
                """
                SELECT count(*) AS total,
                       count(*) FILTER (WHERE is_ugc) AS ugc,
                       count(*) FILTER (WHERE is_beauty) AS beauty,
                       count(*) FILTER (WHERE email IS NOT NULL) AS with_email,
                       count(*) FILTER (
                           WHERE (metro = ANY($1) OR (metro IS NULL AND region = 'US'))
                       ) AS us
                FROM tiktok_accounts
                """,
                list(US_METROS),
            )
            metros = await conn.fetch(
                """
                SELECT metro, count(*) AS n FROM tiktok_accounts
                WHERE metro IS NOT NULL GROUP BY metro ORDER BY n DESC LIMIT 12
                """
            )
            seeds = await conn.fetchrow(
                """
                SELECT count(*) FILTER (WHERE status = 'expanded') AS expanded,
                       count(*) FILTER (WHERE status = 'locked') AS locked,
                       count(*) FILTER (WHERE status = 'in_progress') AS in_progress
                FROM tiktok_seeds
                """
            )
        return {
            "total": row["total"],
            "ugc": row["ugc"],
            "beauty": row["beauty"],
            "with_email": row["with_email"],
            "us": row["us"],
            "by_metro": {r["metro"]: r["n"] for r in metros},
            "seeds_expanded": seeds["expanded"],
            "seeds_locked": seeds["locked"],
            "seeds_in_progress": seeds["in_progress"],
        }

    async def seed_state(self, username: str) -> SeedState | None:
        async with self.pool.acquire() as conn:
            row = await conn.fetchrow(
                "SELECT * FROM tiktok_seeds WHERE username = $1", username
            )
        return _seed_state(row) if row else None

    async def in_progress_seed(self) -> SeedState | None:
        async with self.pool.acquire() as conn:
            row = await conn.fetchrow(
                "SELECT * FROM tiktok_seeds WHERE status = 'in_progress' ORDER BY started_at LIMIT 1"
            )
        return _seed_state(row) if row else None

    async def sec_uid(self, username: str) -> str | None:
        """The stored TikTok id, or None when a profile call is still needed."""
        async with self.pool.acquire() as conn:
            return await conn.fetchval(
                "SELECT sec_uid FROM tiktok_accounts WHERE username = $1", username
            )

    async def save_profile(
        self,
        username: str,
        *,
        sec_uid: str,
        following: int | None,
        followers: int,
        bio_link: str | None = None,
    ) -> None:
        """Keep what a profile call bought us so no later run pays for it twice.

        A seed can be someone we have never stored (the very first one), in which
        case there is no row to update and the walk just uses the values in hand.
        """
        async with self.pool.acquire() as conn:
            await conn.execute(
                """
                UPDATE tiktok_accounts
                SET sec_uid = coalesce($2, sec_uid),
                    following = coalesce($3, following),
                    followers = CASE WHEN $4 > 0 THEN $4 ELSE followers END,
                    bio_link = coalesce($5, bio_link),
                    updated_at = now()
                WHERE username = $1
                """,
                username,
                sec_uid or None,
                following,
                followers,
                bio_link or None,
            )

    async def apply_location(
        self,
        username: str,
        *,
        city: str | None,
        metro: str,
        bio_link: str | None = None,
    ) -> None:
        """Fill a previously-unknown location, optionally recording its source URL."""
        await self.apply_bio_enrichment(
            username, city=city, metro=metro, topics=None, bio_link=bio_link
        )

    async def apply_bio_enrichment(
        self,
        username: str,
        *,
        city: str | None = None,
        metro: str | None = None,
        topics: list[str] | None = None,
        bio_link: str | None = None,
    ) -> None:
        """Fill unknown location and/or merge topic keywords from LLM enrichment.

        Location is only written when the row still has no metro. Topics are
        unioned with whatever heuristics already stored.
        """
        async with self.pool.acquire() as conn:
            await conn.execute(
                """
                UPDATE tiktok_accounts
                SET city = CASE
                        WHEN coalesce(metro, '') = '' AND $2::text IS NOT NULL THEN $2
                        ELSE city
                    END,
                    metro = CASE
                        WHEN coalesce(metro, '') = '' AND $3::text IS NOT NULL THEN $3
                        ELSE metro
                    END,
                    topics = CASE
                        WHEN $4::jsonb IS NULL THEN topics
                        ELSE (
                            SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x), '[]'::jsonb)
                            FROM (
                                SELECT DISTINCT trim(both '"' from value::text) AS x
                                FROM jsonb_array_elements_text(topics || $4::jsonb)
                            ) s
                            WHERE x <> ''
                        )
                    END,
                    bio_link = coalesce($5, bio_link),
                    bio_enriched_at = coalesce(bio_enriched_at, now()),
                    updated_at = now()
                WHERE username = $1
                """,
                username,
                city,
                metro,
                json.dumps(topics) if topics is not None else None,
                bio_link,
            )

    async def mark_bio_enrich_attempted(self, usernames: list[str]) -> None:
        """Record that the location LLM looked at these bios (including misses)."""
        if not usernames:
            return
        async with self.pool.acquire() as conn:
            await conn.execute(
                """
                UPDATE tiktok_accounts
                SET bio_enriched_at = coalesce(bio_enriched_at, now()),
                    updated_at = now()
                WHERE username = ANY($1::text[])
                """,
                usernames,
            )

    async def pending_bio_enrich(
        self, *, limit: int = 200
    ) -> list[dict[str, Any]]:
        """Accounts heuristics left without a metro, not yet LLM-checked."""
        async with self.pool.acquire() as conn:
            rows = await conn.fetch(
                """
                SELECT username, name, bio
                FROM tiktok_accounts
                WHERE coalesce(metro, '') = ''
                  AND bio_enriched_at IS NULL
                  AND length(coalesce(bio, '')) > 0
                ORDER BY (email IS NOT NULL) DESC,
                         is_ugc DESC,
                         is_beauty DESC,
                         followers DESC
                LIMIT $1
                """,
                limit,
            )
        return [
            {"username": r["username"], "name": r["name"] or "", "bio": r["bio"] or ""}
            for r in rows
        ]

    async def recent_seeds(self, limit: int = 10) -> list[dict[str, Any]]:
        async with self.pool.acquire() as conn:
            rows = await conn.fetch(
                """
                SELECT username, status, pages_done, accounts_seen, accounts_new, note
                FROM tiktok_seeds
                ORDER BY coalesce(expanded_at, started_at) DESC
                LIMIT $1
                """,
                limit,
            )
        return [dict(r) for r in rows]

    async def candidates(
        self,
        *,
        niche: str | None = None,
        limit: int = 20,
        min_followers: int = 0,
        max_followers: int = 0,
        max_following: int = 0,
        sort: str = "quality",
    ) -> list[dict[str, Any]]:
        """Unexpanded accounts worth expanding, the likeliest good harvest first.

        A seed is a UGC account or a beauty creator. Beauty businesses (salons,
        shops) are never seeds — their lists hold clients, not creators.
        ``niche`` narrows inside that: missing/``any`` → everyone seedable,
        ``ugc`` / ``beauty`` → that tag, ``both`` → both.

        Outside the US ranks last. Everyone else is ordered by ``seed_score``:
        the average target value of the walked seeds that listed this account
        (an email-bearing target counts as 1.5), times the odds its own list is
        open (see ``seed_score``).

        ``sort`` only breaks exact score ties: ``quality`` puts the biggest
        first, ``cheapest`` the shortest following list.

        ``max_following`` hides known long lists (still allows ``following IS
        NULL`` — unknown cost is not the same as cheap, but it is not filtered
        out so imported accounts remain reachable).
        """
        filters: list[str] = []
        params: list[Any] = [list(US_METROS)]
        if niche == "both":
            filters.append("AND a.is_ugc AND a.is_beauty AND NOT a.is_beauty_business")
        elif niche == "ugc":
            filters.append("AND a.is_ugc")
        elif niche == "beauty":
            filters.append("AND a.is_beauty AND NOT a.is_beauty_business")
        else:
            filters.append(f"AND {SEEDABLE_SQL}")
        if min_followers:
            params.append(min_followers)
            filters.append(f"AND a.followers >= ${len(params)}")
        if max_followers:
            params.append(max_followers)
            filters.append(f"AND a.followers <= ${len(params)}")
        if max_following:
            params.append(max_following)
            filters.append(f"AND (a.following IS NULL OR a.following <= ${len(params)})")
        params.append(limit)
        tiebreak = _TIEBREAK_SQL[sort if sort in _TIEBREAK_SQL else "quality"]
        sql = f"""
            WITH cand AS (
                {_CANDIDATE_SELECT}
                {" ".join(filters)}
                ORDER BY {tiebreak}
                LIMIT {CANDIDATE_POOL_CAP}
            ),
            seed_rate AS (
                SELECT seed, {TARGET_VALUE_SQL} AS rate
                FROM tiktok_page_stats
                GROUP BY seed
                HAVING sum(n) >= {MIN_RATED_SEED_ACCOUNTS}
            ),
            nb AS (
                SELECT e.followed,
                       count(*) AS indegree,
                       count(sr.rate) AS rated,
                       coalesce(sum(sr.rate), 0) AS rate_sum
                FROM tiktok_follow_edges e
                JOIN cand c ON c.username = e.followed
                LEFT JOIN seed_rate sr ON sr.seed = e.seed
                GROUP BY e.followed
            ),
            scored AS (
                SELECT c.*,
                       coalesce(nb.indegree, 0) AS indegree,
                       coalesce(nb.rated, 0) AS rated,
                       coalesce(nb.rate_sum, 0) AS rate_sum,
                       CASE WHEN c.metro = ANY($1) OR (c.metro IS NULL AND c.region = 'US') THEN 'us'
                            WHEN c.metro = 'intl' OR (c.metro IS NULL AND c.region IS NOT NULL) THEN 'intl'
                            ELSE 'unknown' END AS geo
                FROM cand c
                LEFT JOIN nb ON nb.followed = c.username
            )
            SELECT *,
                   (rate_sum + {SEED_RATE_PRIOR}) / (rated + 1)
                   * CASE WHEN followers >= {LOCK_RISK_FOLLOWERS} THEN {OPEN_ODDS_LARGE}
                          ELSE {OPEN_ODDS_SMALL} END
                   * CASE WHEN geo = 'unknown' THEN {UNKNOWN_GEO_WEIGHT} ELSE 1.0 END
                   AS seed_score
            FROM scored
            ORDER BY (geo = 'intl')::int ASC, seed_score DESC, {tiebreak}
            LIMIT ${len(params)}
        """
        async with self.pool.acquire(timeout=ACQUIRE_TIMEOUT_S) as conn:
            rows = await conn.fetch(sql, *params)
        return [candidate_view(r) for r in rows]

    async def campaign_candidates(
        self,
        *,
        min_followers: int,
        max_followers: int,
        keywords: Iterable[str] = (),
        metros: Iterable[str] = (),
        min_engagement: float = 0.0,
        limit: int = 50,
        exclude: Iterable[str] = (),
        require_ugc: bool = True,
        require_beauty: bool = False,
        require_email: bool = False,
        require_kalodata: bool = False,
        kalodata_gmv_min: float | None = None,
        kalodata_gmv_max: float | None = None,
        kalodata_levels: Iterable[int] = (),
        prefer_smallest: bool = False,
    ) -> list[dict[str, Any]]:
        """Creators a campaign could contact, best first.

        Not :meth:`candidates`. That one picks the next account to *crawl*, so
        it requires ``expanded_at IS NULL`` — the opposite of what a campaign
        wants, where a fully collected account is the better one to approach.

        ``keywords`` match the bio. The collected data is account-level: there
        are no video captions, so a brief's ``content_keywords`` axis cannot be
        searched here and the caller has to say so rather than pretend the
        words were used.

        ``require_email`` drops accounts with no address. The sourcing search
        turns this on: a row we cannot write to does not fill the list.

        ``require_kalodata`` keeps accounts that have a Kalodata GMV figure.
        The figure is each person's highest 30-day revenue. ``kalodata_gmv_min``
        and ``kalodata_gmv_max`` bound that number. ``kalodata_levels`` keeps
        only those GMV bands (0 under $1,000 through 7 at $1,500,000 and above).
        A bound and a level both have to match. That import has no video count
        and no beauty tag, so the video floor and those tags are not applied —
        an account with no email is still dropped when ``require_email`` is on.

        ``require_ugc`` defaults to True. The sourcing auto-relax ladder may
        flip it off as a last resort so a dead keyword/tier combo still returns
        people rather than an empty board.

        ``require_beauty`` keeps the crawl's beauty tag: a beauty product is
        searched only among accounts whose bio was classified beauty.

        ``prefer_smallest`` puts the lowest follower count first. Used when the
        campaign has no budget, so a gifted search does not surface the biggest
        account in the band. Metro and email only break ties.

        ``exclude`` drops usernames the caller already has. There is no cursor
        here, so this is how a second search tops a list up: without it a
        re-run returns the same best-first page and every row is a duplicate.
        """
        params: list[Any] = [list(PRIMARY_METROS), list(SECONDARY_METROS)]
        ugc_clause = "AND a.is_ugc" if require_ugc else ""
        beauty_clause = "AND a.is_beauty" if require_beauty else ""
        email_clause = "AND coalesce(a.email, '') <> ''" if require_email else ""
        video_clause = "" if require_kalodata else f"AND a.videos >= {MIN_CAMPAIGN_VIDEOS}"
        kalodata_clause = (
            _kalodata_clause(
                params,
                gmv_min=kalodata_gmv_min,
                gmv_max=kalodata_gmv_max,
                levels=kalodata_levels,
            )
            if require_kalodata
            else ""
        )
        clauses = [
            f"""
            SELECT a.username, a.name, a.bio, a.followers, a.following, a.hearts,
                   a.videos, a.email, a.engagement_rate, a.is_ugc, a.is_beauty,
                   a.city, a.metro, a.topics, a.avatar_url, a.bio_link
            FROM tiktok_accounts a
            WHERE a.private = FALSE
              {video_clause}
              {kalodata_clause}
              {ugc_clause}
              {beauty_clause}
              {email_clause}
              AND (a.engagement_rate IS NULL
                   OR a.engagement_rate BETWEEN 0 AND {ENGAGEMENT_CEILING})
            """
        ]

        params.append(min_followers)
        clauses.append(f"AND a.followers >= ${len(params)}")
        if max_followers:
            params.append(max_followers)
            clauses.append(f"AND a.followers < ${len(params)}")
        if min_engagement:
            params.append(min_engagement)
            clauses.append(f"AND a.engagement_rate >= ${len(params)}")

        metro_list = [m for m in metros if m]
        if metro_list:
            params.append(metro_list)
            clauses.append(f"AND a.metro = ANY(${len(params)})")

        # Every keyword must appear somewhere in the bio. One combination is one
        # query, so the caller can tell which words found people and which
        # found nobody.
        for word in (w.strip() for w in keywords):
            if not word:
                continue
            params.append(f"%{word}%")
            clauses.append(f"AND a.bio ILIKE ${len(params)}")

        skip = sorted({u for u in exclude if u})
        if skip:
            params.append(skip)
            clauses.append(f"AND a.username <> ALL(${len(params)})")

        params.append(limit)
        clauses.append(
            f"""
            ORDER BY {campaign_order_by(prefer_smallest=prefer_smallest)}
            LIMIT ${len(params)}
            """
        )
        async with self.pool.acquire() as conn:
            rows = await conn.fetch("\n".join(clauses), *params)
        return [dict(r) for r in rows]

    async def account_is_seedable(self, username: str) -> bool | None:
        """Whether this account may be expanded.

        ``None`` when we have never stored it (a first seed, or a resume of one
        we cannot see), so the caller can still walk it. ``False`` for a beauty
        business or anything that is neither UGC nor a beauty creator.
        """
        async with self.pool.acquire() as conn:
            row = await conn.fetchrow(
                f"SELECT {SEEDABLE_SQL} AS seedable FROM tiktok_accounts a WHERE username = $1",
                username,
            )
        if row is None:
            return None
        return bool(row["seedable"])

    async def account_is_ugc(self, username: str) -> bool | None:
        """True/False when the account is stored; None if we have never seen it."""
        async with self.pool.acquire() as conn:
            row = await conn.fetchrow(
                "SELECT is_ugc FROM tiktok_accounts WHERE username = $1", username
            )
        if row is None:
            return None
        return bool(row["is_ugc"])

    async def page_index_rates(self, limit: int = 20) -> list[dict[str, Any]]:
        """Average harvest per following-page index, across every seed so far.

        Page 0 is the bulk import, not a page anyone paged through, so it stays
        out of the curve.
        """
        async with self.pool.acquire() as conn:
            rows = await conn.fetch(
                """
                SELECT page_index,
                       count(*) AS seeds,
                       sum(n) AS n,
                       sum(ugc) AS ugc,
                       sum(beauty) AS beauty,
                       sum(new_unique) AS new_unique
                FROM tiktok_page_stats
                WHERE page_index > 0
                GROUP BY page_index
                ORDER BY page_index
                LIMIT $1
                """,
                limit,
            )
        return [
            {
                "page": r["page_index"],
                "seeds": r["seeds"],
                "ugc_rate": round((r["ugc"] or 0) / r["n"], 3) if r["n"] else 0.0,
                "beauty_rate": round((r["beauty"] or 0) / r["n"], 3) if r["n"] else 0.0,
                "new_rate": round((r["new_unique"] or 0) / r["n"], 3) if r["n"] else 0.0,
            }
            for r in rows
        ]

    # -- writes -------------------------------------------------------------

    async def release_unstarted_seed(self, username: str) -> None:
        """Drop a seed row that never committed a page, so it can be picked again."""
        async with self.pool.acquire() as conn:
            await conn.execute(
                """
                DELETE FROM tiktok_seeds
                WHERE username = $1
                  AND status = 'in_progress'
                  AND pages_done = 0
                  AND page_id IS NULL
                """,
                username,
            )

    async def start_seed(self, username: str, run_id: str | None) -> None:
        async with self.pool.acquire() as conn:
            await conn.execute(
                """
                INSERT INTO tiktok_seeds (username, status, run_id)
                VALUES ($1, 'in_progress', $2)
                ON CONFLICT (username) DO UPDATE
                SET status = 'in_progress', run_id = EXCLUDED.run_id
                """,
                username,
                run_id,
            )

    async def lock_seed(self, username: str, note: str) -> None:
        async with self.pool.acquire() as conn:
            await conn.execute(
                """
                INSERT INTO tiktok_seeds (username, status, note, expanded_at)
                VALUES ($1, 'locked', $2, now())
                ON CONFLICT (username) DO UPDATE
                SET status = 'locked', note = EXCLUDED.note, expanded_at = now()
                """,
                username,
                note,
            )

    async def finish_seed(self, username: str, note: str | None = None) -> None:
        """Mark the seed walked. ``expanded_at`` keeps it out of candidates."""
        async with self.pool.acquire() as conn:
            async with conn.transaction():
                await conn.execute(
                    """
                    UPDATE tiktok_seeds
                    SET status = 'expanded',
                        page_id = NULL,
                        expanded_at = now(),
                        note = COALESCE($2, note)
                    WHERE username = $1
                    """,
                    username,
                    note,
                )
                await conn.execute(
                    "UPDATE tiktok_accounts SET expanded_at = now() WHERE username = $1",
                    username,
                )

    async def commit_page(
        self,
        *,
        seed: str,
        page_index: int,
        rows: list[AccountRow],
        next_page_id: str | None,
        run_id: str | None,
        requests_used: int,
    ) -> PageStat:
        """Persist one following page and the resume point, atomically."""
        usernames = [r.raw.username for r in rows]
        async with self.pool.acquire() as conn:
            async with conn.transaction():
                known = set()
                if usernames:
                    existing = await conn.fetch(
                        "SELECT username FROM tiktok_accounts WHERE username = ANY($1)", usernames
                    )
                    known = {r["username"] for r in existing}
                new_usernames = {u for u in usernames if u not in known}

                # Every await here is a round trip to the database. The crawl runs
                # far from it, so batches beat per-row statements: executemany
                # pipelines its rows, and the bookkeeping below is one statement.
                if rows:
                    await conn.executemany(
                        _UPSERT_ACCOUNT, [_account_params(row, seed, page_index) for row in rows]
                    )
                    await conn.executemany(
                        """
                        INSERT INTO tiktok_follow_edges (seed, followed, page_index)
                        VALUES ($1, $2, $3)
                        ON CONFLICT (seed, followed) DO NOTHING
                        """,
                        [(seed, u, page_index) for u in usernames],
                    )

                stat = page_stat(seed, page_index, rows, new_usernames)
                await conn.execute(
                    _COMMIT_PAGE_BOOKKEEPING,
                    seed,
                    page_index,
                    run_id,
                    stat.n,
                    stat.new_unique,
                    stat.ugc,
                    stat.beauty,
                    stat.email,
                    stat.metro,
                    stat.target,
                    stat.target_email,
                    stat.new_target,
                    stat.us,
                    next_page_id,
                    requests_used,
                )
        return stat

    async def import_accounts(self, seed: str, rows: list[AccountRow]) -> dict[str, int]:
        """One-time bulk load (the sonia.raee dump). Marks the seed expanded."""
        await self.start_seed(seed, None)
        stat = await self.commit_page(
            seed=seed,
            page_index=0,
            rows=rows,
            next_page_id=None,
            run_id=None,
            requests_used=0,
        )
        await self.finish_seed(seed)
        return {"seen": stat.n, "new": stat.new_unique}


# Postgres runs every data-modifying CTE whether or not the outer statement reads
# it. A NULL run_id ($3) matches no crawl run, so that update is a no-op.
_COMMIT_PAGE_BOOKKEEPING = """
WITH page AS (
    INSERT INTO tiktok_page_stats
        (seed, page_index, run_id, n, new_unique, ugc, beauty, email, metro,
         target, target_email, new_target, us)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
    ON CONFLICT (seed, page_index) DO UPDATE
    SET run_id = EXCLUDED.run_id, n = EXCLUDED.n,
        new_unique = EXCLUDED.new_unique, ugc = EXCLUDED.ugc,
        beauty = EXCLUDED.beauty, email = EXCLUDED.email,
        metro = EXCLUDED.metro, target = EXCLUDED.target,
        target_email = EXCLUDED.target_email, new_target = EXCLUDED.new_target,
        us = EXCLUDED.us
), seed_row AS (
    UPDATE tiktok_seeds
    SET page_id = $14, pages_done = $2,
        accounts_seen = accounts_seen + $4,
        accounts_new = accounts_new + $5,
        status = 'in_progress'
    WHERE username = $1
)
UPDATE tiktok_crawl_runs
SET requests_used = $15, updated_at = now()
WHERE id = $3
"""

_UPSERT_ACCOUNT = """
INSERT INTO tiktok_accounts
    (username, name, bio, email, followers, following, hearts, videos, diggs, friends,
     hearts_per_video, engagement_rate, verified, tt_seller, private, sec_uid, avatar_url,
     bio_link, is_ugc, is_beauty, is_beauty_business, city, metro, topics,
     found_via_seed, found_via_page, region)
VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24::jsonb,$25,$26,$27)
ON CONFLICT (username) DO UPDATE SET
    name = EXCLUDED.name,
    bio = EXCLUDED.bio,
    email = coalesce(EXCLUDED.email, tiktok_accounts.email),
    -- Following pages sometimes carry zeros for both counts on accounts with
    -- millions of followers. A zero follower count means "not sent", so it
    -- must not overwrite one we already have, and neither may its following.
    followers = CASE WHEN EXCLUDED.followers > 0 THEN EXCLUDED.followers
                     ELSE tiktok_accounts.followers END,
    following = CASE WHEN EXCLUDED.followers > 0
                     THEN coalesce(EXCLUDED.following, tiktok_accounts.following)
                     ELSE coalesce(tiktok_accounts.following, EXCLUDED.following) END,
    sec_uid = coalesce(EXCLUDED.sec_uid, tiktok_accounts.sec_uid),
    -- Refresh when the new page carried one: these links expire, so a later
    -- sighting is the better copy. A page without one must not blank it.
    avatar_url = coalesce(EXCLUDED.avatar_url, tiktok_accounts.avatar_url),
    bio_link = coalesce(EXCLUDED.bio_link, tiktok_accounts.bio_link),
    hearts = EXCLUDED.hearts,
    videos = EXCLUDED.videos,
    diggs = EXCLUDED.diggs,
    friends = EXCLUDED.friends,
    hearts_per_video = EXCLUDED.hearts_per_video,
    engagement_rate = CASE
        WHEN EXCLUDED.followers > 0 THEN EXCLUDED.engagement_rate
        WHEN tiktok_accounts.followers > 0 AND EXCLUDED.hearts_per_video IS NOT NULL
            THEN 100.0 * EXCLUDED.hearts_per_video / tiktok_accounts.followers
        ELSE NULL END,
    verified = EXCLUDED.verified,
    tt_seller = EXCLUDED.tt_seller,
    private = EXCLUDED.private,
    is_ugc = EXCLUDED.is_ugc,
    is_beauty = EXCLUDED.is_beauty,
    is_beauty_business = EXCLUDED.is_beauty_business,
    city = coalesce(EXCLUDED.city, tiktok_accounts.city),
    metro = coalesce(EXCLUDED.metro, tiktok_accounts.metro),
    region = coalesce(EXCLUDED.region, tiktok_accounts.region),
    topics = EXCLUDED.topics,
    updated_at = now()
"""


def _account_params(row: AccountRow, seed: str, page_index: int) -> tuple[Any, ...]:
    from .biolink import extract_bio_link

    r, t = row.raw, row.tags
    bio_link = r.bio_link or extract_bio_link(r.bio) or None
    hpv, er = engagement_metrics(hearts=r.hearts, videos=r.videos, followers=r.followers)
    return (
        r.username,
        r.name,
        r.bio,
        t.email,
        r.followers,
        r.following,
        r.hearts,
        r.videos,
        r.diggs,
        r.friends,
        hpv,
        er,
        r.verified,
        r.tt_seller,
        r.private,
        r.sec_uid or None,
        r.avatar_url or None,
        bio_link,
        t.is_ugc,
        t.is_beauty,
        t.is_beauty_business,
        t.city,
        t.metro,
        json.dumps(t.topics),
        seed,
        page_index,
        r.region or None,
    )


def _seed_state(row: Any) -> SeedState:
    return SeedState(
        username=row["username"],
        status=row["status"],
        page_id=row["page_id"],
        pages_done=row["pages_done"],
        accounts_seen=row["accounts_seen"],
        accounts_new=row["accounts_new"],
        note=row["note"],
    )


def candidate_view(row: Any) -> dict[str, Any]:
    """One seed-candidate row as the model sees it.

    Shared by every store implementation so the two derived numbers the model
    ranks on — quality proxy and expansion cost — cannot drift between them.
    """
    following = row["following"]
    videos = row["videos"] or 0
    hearts = row["hearts"] or 0
    followers = row["followers"] or 0
    topics = row["topics"]
    if isinstance(topics, str):
        topics = json.loads(topics)
    # Prefer the stored columns when present (crawl writes them); fall back so
    # older in-memory fixtures that only carry raw hearts/videos still work.
    if "hearts_per_video" in row or "engagement_rate" in row:
        hpv = row["hearts_per_video"] if "hearts_per_video" in row else None
        er = row["engagement_rate"] if "engagement_rate" in row else None
    else:
        hpv, er = engagement_metrics(hearts=hearts, videos=videos, followers=followers)
    # Without a stored sec_uid this account needs a profile call before it can
    # be walked at all, so that request is part of what picking it costs.
    lookup = 0 if row["sec_uid"] else 1
    pages = None if following is None else -(-following // PAGE_SIZE)
    rated = int(row.get("rated") or 0)
    rate_sum = float(row.get("rate_sum") or 0.0)
    score = row.get("seed_score")
    return {
        "username": row["username"],
        "name": row["name"],
        "followers": followers,
        "email": bool(row["email"]),
        "ugc": row["is_ugc"],
        "beauty": row["is_beauty"],
        "city": row["city"],
        "metro": row["metro"],
        "region": row.get("region"),
        "geo": row.get("geo") or account_geo(row["metro"], row.get("region")),
        "topics": topics or [],
        "hearts_per_video": round(hpv, 1) if hpv is not None else 0.0,
        "engagement_rate": round(er, 4) if er is not None else None,
        "expand_cost_pages": None if pages is None else pages + lookup,
        "found_via": row["found_via_seed"],
        "listed_by_seeds": int(row.get("indegree") or 0),
        "neighbour_target_rate": round(rate_sum / rated, 3) if rated else None,
        "seed_score": round(float(score), 4) if score is not None else None,
    }
