"""Postgres store for discovered retailers. Schema is drizzle/0056_retailer_crawl.sql."""

from __future__ import annotations

import json
import logging
from typing import Any

import asyncpg

from ..config import asyncpg_connect_kwargs

logger = logging.getLogger("ascent.retail.store")

__all__ = ["RetailStore"]


class RetailStore:
    def __init__(self, database_url: str) -> None:
        self.database_url = database_url
        self.pool: asyncpg.Pool | None = None

    async def connect(self) -> None:
        if self.pool is None:
            self.pool = await asyncpg.create_pool(
                self.database_url,
                min_size=1,
                max_size=4,
                max_inactive_connection_lifetime=0,
                **asyncpg_connect_kwargs(self.database_url),
            )

    async def reconnect(self) -> None:
        await self.close()
        await self.connect()

    async def close(self) -> None:
        if self.pool is not None:
            await self.pool.close()
            self.pool = None

    def _pool(self) -> asyncpg.Pool:
        if self.pool is None:
            raise RuntimeError("Retail store is not connected.")
        return self.pool

    async def close_orphaned_jobs(self) -> int:
        result = await self._pool().execute(
            """
            UPDATE retailer_crawl_jobs
               SET status = 'failed', last_error = 'Crawler stopped before this run finished.', updated_at = now()
             WHERE status IN ('queued', 'running', 'stopping')
            """,
        )
        return int(result.split()[-1]) if result else 0

    async def counts(self) -> dict[str, int]:
        row = await self._pool().fetchrow(
            """
            SELECT
              count(*)::int AS places,
              count(*) FILTER (WHERE has_website)::int AS websites,
              count(*) FILTER (WHERE cardinality(emails) > 0 OR fsq_email IS NOT NULL)::int AS emails,
              count(*) FILTER (WHERE carries_kbeauty IS TRUE)::int AS kbeauty,
              count(*) FILTER (WHERE match_score >= 70)::int AS high_match,
              count(*) FILTER (WHERE crawl_status = 'crawled')::int AS crawled,
              count(*) FILTER (WHERE crawl_status = 'pending' AND has_website)::int AS pending,
              count(*) FILTER (WHERE segment = 'beauty')::int AS beauty,
              count(*) FILTER (WHERE segment = 'maternity')::int AS maternity
            FROM retailer_places
            """,
        )
        return dict(row) if row else {
            "places": 0, "websites": 0, "emails": 0, "kbeauty": 0, "high_match": 0, "crawled": 0, "pending": 0, "beauty": 0, "maternity": 0,
        }

    async def latest_job(self) -> dict[str, Any] | None:
        row = await self._pool().fetchrow(
            "SELECT * FROM retailer_crawl_jobs ORDER BY created_at DESC LIMIT 1",
        )
        return _job(row) if row else None

    async def start_job(self, limit_n: int, total: int) -> dict[str, Any]:
        row = await self._pool().fetchrow(
            """
            INSERT INTO retailer_crawl_jobs (status, limit_n, total)
            VALUES ('running', $1, $2)
            RETURNING *
            """,
            limit_n, total,
        )
        return _job(row)

    async def update_job(self, job_id: str, **fields: Any) -> None:
        allowed = {"status", "done", "failed", "current_domain", "last_error", "total"}
        sets = []
        values: list[Any] = []
        for key, value in fields.items():
            if key not in allowed:
                continue
            values.append(value)
            sets.append(f"{key} = ${len(values)}")
        if not sets:
            return
        values.append(job_id)
        await self._pool().execute(
            f"UPDATE retailer_crawl_jobs SET {', '.join(sets)}, updated_at = now() WHERE id = ${len(values)}::uuid",
            *values,
        )

    async def upsert_places(self, places: list[dict[str, Any]]) -> int:
        if not places:
            return 0
        sql = """
            INSERT INTO retailer_places (
              fsq_place_id, name, address, city, region, postcode, country, phone, website, domain,
              fsq_email, fsq_instagram, category_ids, category_labels, segment, priority, has_website, crawl_status, emails
            ) VALUES (
              $1::text, $2::text, $3::text, $4::text, $5::text, $6::text, $7::text, $8::text, $9::text, $10::text,
              $11::text, $12::text, $13::text[], $14::text[], $15::text, $16::int, $17::boolean,
              CASE WHEN $17::boolean THEN 'pending' ELSE 'skipped' END,
              CASE WHEN $11::text IS NOT NULL AND $11::text <> '' THEN ARRAY[lower($11::text)] ELSE '{}'::text[] END
            )
            ON CONFLICT (fsq_place_id) DO UPDATE SET
              name = EXCLUDED.name,
              address = EXCLUDED.address,
              city = EXCLUDED.city,
              region = EXCLUDED.region,
              postcode = EXCLUDED.postcode,
              phone = EXCLUDED.phone,
              website = EXCLUDED.website,
              domain = EXCLUDED.domain,
              fsq_email = COALESCE(EXCLUDED.fsq_email, retailer_places.fsq_email),
              fsq_instagram = COALESCE(EXCLUDED.fsq_instagram, retailer_places.fsq_instagram),
              emails = CASE
                WHEN cardinality(retailer_places.emails) > 0 THEN retailer_places.emails
                WHEN COALESCE(EXCLUDED.fsq_email, retailer_places.fsq_email) IS NOT NULL
                  THEN ARRAY[lower(COALESCE(EXCLUDED.fsq_email, retailer_places.fsq_email))]
                ELSE retailer_places.emails
              END,
              category_ids = EXCLUDED.category_ids,
              category_labels = EXCLUDED.category_labels,
              segment = CASE WHEN retailer_places.segment = 'beauty' THEN retailer_places.segment ELSE EXCLUDED.segment END,
              priority = EXCLUDED.priority,
              has_website = EXCLUDED.has_website,
              updated_at = now()
        """
        rows = [row for row in (_place_row(place) for place in places) if row[0]]
        written = 0
        batch = 1_000
        async with self._pool().acquire() as conn:
            for start in range(0, len(rows), batch):
                chunk = rows[start:start + batch]
                async with conn.transaction():
                    await conn.executemany(sql, chunk)
                written += len(chunk)
                if written % 20_000 == 0 or written == len(rows):
                    logger.info("upserted %d / %d retailer places", written, len(rows))
        return written

    async def pending_domains(self, limit_n: int) -> list[dict[str, Any]]:
        ranked = await self._pool().fetch(
            """
            SELECT domain, min(priority) AS priority, min(website) AS website, min(name) AS name
              FROM retailer_places
             WHERE has_website AND crawl_status = 'pending' AND domain IS NOT NULL
             GROUP BY domain
             ORDER BY min(priority), domain
             LIMIT $1
            """,
            limit_n,
        )
        return [dict(row) for row in ranked]

    async def save_domain_result(self, domain: str, result: dict[str, Any]) -> None:
        await self._pool().execute(
            """
            UPDATE retailer_places SET
              crawl_status = $2,
              emails = CASE
                WHEN cardinality($3::text[]) > 0 THEN $3::text[]
                WHEN fsq_email IS NOT NULL AND fsq_email <> '' THEN ARRAY[lower(fsq_email)]
                ELSE '{}'::text[]
              END,
              buyer_emails = $4::text[],
              instagram = COALESCE($5, instagram, fsq_instagram),
              brands = $6::text[],
              product_categories = $7::text[],
              price_min = $8,
              price_max = $9,
              carries_kbeauty = $10,
              accepts_new_brands = $11,
              match_score = $12,
              llm = $13::jsonb,
              crawl_error = $14,
              pages_crawled = $15,
              crawled_at = now(),
              classified_at = CASE WHEN $13 IS NULL THEN classified_at ELSE now() END,
              updated_at = now()
            WHERE domain = $1
            """,
            domain,
            result.get("crawl_status") or "crawled",
            result.get("emails") or [],
            result.get("buyer_emails") or [],
            result.get("instagram"),
            result.get("brands") or [],
            result.get("product_categories") or [],
            result.get("price_min"),
            result.get("price_max"),
            result.get("carries_kbeauty"),
            result.get("accepts_new_brands"),
            result.get("match_score"),
            json.dumps(result["llm"]) if result.get("llm") is not None else None,
            result.get("crawl_error"),
            int(result.get("pages_crawled") or 0),
        )


def _place_row(place: dict[str, Any]) -> tuple[Any, ...]:
    return (
        str(place.get("fsq_place_id") or "").strip(),
        str(place.get("name") or "Unknown"),
        _text(place.get("address")),
        _text(place.get("locality") or place.get("city")),
        _text(place.get("region")),
        _text(place.get("postcode")),
        str(place.get("country") or "US"),
        _text(place.get("tel") or place.get("phone")),
        _text(place.get("website")),
        _text(place.get("domain")),
        _text(place.get("email") or place.get("fsq_email")),
        _text(place.get("instagram") or place.get("fsq_instagram")),
        _as_list(place.get("fsq_category_ids") or place.get("category_ids")),
        _as_list(place.get("fsq_category_labels") or place.get("category_labels")),
        str(place.get("segment") or "beauty"),
        int(place.get("priority") or 9),
        bool(place.get("has_website")),
    )


def _text(value: Any) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    return text or None


def _as_list(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, str):
        return [value] if value.strip() else []
    return [str(item) for item in value if str(item).strip()]


def _job(row: asyncpg.Record) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "status": row["status"],
        "limit": row["limit_n"],
        "total": row["total"],
        "done": row["done"],
        "failed": row["failed"],
        "currentDomain": row["current_domain"],
        "lastError": row["last_error"],
    }
