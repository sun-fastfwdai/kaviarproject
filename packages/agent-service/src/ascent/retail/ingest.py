"""Pull US beauty-first places from Foursquare OS Places into Postgres."""

from __future__ import annotations

import asyncio
import logging
import os
from typing import Any

from .filter import PLACE_CAP, rank_maternity_places, rank_places
from .store import RetailStore

logger = logging.getLogger("ascent.retail.ingest")

CATALOG = "https://catalog.h3-hub.foursquare.com/iceberg"
TOKEN_MISSING = "Set FSQ_PLACES_TOKEN from the Foursquare Places Portal."

# Prefilter in DuckDB so we do not pull every US POI into Python.
SELECT_SQL = """
SELECT
  fsq_place_id, name, address, locality, region, postcode, country,
  tel, website, email, instagram, fsq_category_ids, fsq_category_labels,
  date_closed, date_refreshed
FROM places.datasets.places_os
WHERE country = 'US'
  AND date_closed IS NULL
  AND (
    list_contains(fsq_category_ids, '4bf58dd8d48988d10c951735')
    OR list_contains(fsq_category_ids, '52f2ab2ebcbc57f1066b8b23')
    OR list_contains(fsq_category_ids, '4bf58dd8d48988d104951735')
    OR list_contains(fsq_category_ids, '4bf58dd8d48988d128951735')
    OR list_contains(fsq_category_ids, '63be6904847c3692a84b9b4b')
    OR list_contains(fsq_category_ids, '4bf58dd8d48988d118951735')
    OR list_contains(fsq_category_ids, '52f2ab2ebcbc57f1066b8b46')
    OR list_contains(fsq_category_ids, '4bf58dd8d48988d110951735')
    OR list_contains(fsq_category_ids, '4bf58dd8d48988d1ed941735')
    OR regexp_matches(lower(coalesce(name, '')), 'beauty\\s*supply|k-?beauty|korean\\s+beauty|cosmetics|skincare|skin\\s*care')
    OR regexp_matches(lower(array_to_string(fsq_category_labels, ' ')), 'cosmetics store|perfume store|boutique|gift store|gift shop|skin care clinic|grocery store|supermarket|hair salon|spa')
  )
"""

MATERNITY_SELECT_SQL = """
SELECT
  fsq_place_id, name, address, locality, region, postcode, country,
  tel, website, email, instagram, fsq_category_ids, fsq_category_labels,
  date_closed, date_refreshed
FROM places.datasets.places_os
WHERE country = 'US'
  AND date_closed IS NULL
  AND (
    list_contains(fsq_category_ids, '52f2ab2ebcbc57f1066b8b32')
    OR list_contains(fsq_category_ids, '56aa371be4b08b9a8d5734ff')
    OR list_contains(fsq_category_ids, '63be6904847c3692a84b9bdf')
    OR list_contains(fsq_category_ids, '4bf58dd8d48988d105951735')
    OR regexp_matches(lower(coalesce(name, '')), 'maternity|prenatal|pregnan|motherhood|ob[\\s-]?gyn|midwife|baby\\s*boutique|baby\\s*store')
    OR regexp_matches(lower(array_to_string(fsq_category_labels, ' ')), 'baby store|maternity clinic|women''s health clinic|children''s clothing store')
  )
"""


def places_token() -> str:
    return (os.environ.get("FSQ_PLACES_TOKEN") or "").strip()


def _connect_duckdb(token: str):
    import duckdb

    con = duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs;")
    con.execute("INSTALL iceberg; LOAD iceberg;")
    safe = token.replace("'", "''")
    con.execute(f"CREATE SECRET iceberg_secret (TYPE ICEBERG, TOKEN '{safe}');")
    con.execute(
        f"ATTACH 'places' AS places (TYPE iceberg, SECRET iceberg_secret, ENDPOINT '{CATALOG}');",
    )
    return con


def fetch_us_places(token: str, segment: str = "beauty") -> list[dict[str, Any]]:
    sql = MATERNITY_SELECT_SQL if segment == "maternity" else SELECT_SQL
    con = _connect_duckdb(token)
    try:
        try:
            result = con.execute(sql)
        except Exception:
            # Older catalog snapshots may store categories as strings, not lists.
            result = con.execute(
                sql.replace("list_contains(fsq_category_ids, ", "contains(cast(fsq_category_ids as varchar), ")
                .replace("array_to_string(fsq_category_labels, ' ')", "cast(fsq_category_labels as varchar)"),
            )
        columns = [item[0] for item in result.description]
        rows = []
        for raw in result.fetchall():
            rows.append({columns[i]: raw[i] for i in range(len(columns))})
        return rows
    finally:
        con.close()


async def ingest_places(store: RetailStore, cap: int = PLACE_CAP, segment: str = "beauty") -> dict[str, Any]:
    token = places_token()
    if not token:
        raise RuntimeError(TOKEN_MISSING)
    segment = "maternity" if segment == "maternity" else "beauty"
    logger.info("reading Foursquare OS Places for %s", segment)
    raw = await asyncio.to_thread(fetch_us_places, token, segment)
    logger.info("fetched %d places for %s", len(raw), segment)
    rank = rank_maternity_places if segment == "maternity" else rank_places
    matched_rows = rank(raw, cap=10**9)
    ranked = matched_rows[: max(0, cap)]
    logger.info("keeping %d of %d matched %s places", len(ranked), len(matched_rows), segment)
    await store.reconnect()
    written = await store.upsert_places(ranked)
    websites = sum(1 for row in ranked if row.get("has_website"))
    matched = len(matched_rows)
    return {
        "segment": segment,
        "source": len(raw),
        "matched": matched,
        "kept": len(ranked),
        "written": written,
        "websites": websites,
        "cap": cap,
    }


def count_matches(token: str) -> dict[str, int]:
    raw = fetch_us_places(token)
    ranked = rank_places(raw, cap=10**9)
    return {"source": len(raw), "matched": len(ranked), "websites": sum(1 for row in ranked if row.get("has_website"))}
