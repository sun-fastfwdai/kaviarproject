#!/usr/bin/env bash
# Replace crawl and affiliate catalog tables from a local Kaviar snapshot.
# GitHub Actions downloads the per-table dumps, then this script writes DATABASE_URL.
set -euo pipefail

dump_dir="${1:-}"
manifest="${2:-}"

if [ -z "$dump_dir" ] || [ ! -d "$dump_dir" ]; then
  echo "Pass the catalog dump directory."
  exit 1
fi
if [ -z "${DATABASE_URL:-}" ]; then
  echo "DATABASE_URL is empty."
  exit 1
fi
case "$DATABASE_URL" in
  *:6543*) echo "Load needs the session pooler on port 5432."; exit 1 ;;
esac

if [ "${GITHUB_ACTIONS:-}" = "true" ] && [ "${GITHUB_REF:-}" != "refs/heads/dev" ] && [ "${GITHUB_REF:-}" != "refs/heads/main" ]; then
  echo "Catalog load from GitHub Actions runs only on dev or main."
  exit 1
fi

# Parents before children. One table per connection so a long restore does not
# keep a single session open across the whole catalog.
TABLES=(
  tiktok_accounts
  tiktok_crawl_runs
  tiktok_seeds
  tiktok_page_stats
  tiktok_follow_edges
  tiktok_kalodata_creators
  tiktok_kalodata_creator_categories
  creator_page_profiles
  creator_page_videos
  creator_page_enrich_jobs
  retailer_places
  retailer_crawl_jobs
  retailer_brand_matches
)

load_table() {
  local table="$1"
  local dump="${dump_dir}/${table}.sql.gz"
  if [ ! -f "$dump" ]; then
    echo "Missing dump ${dump}."
    exit 1
  fi
  echo "Loading ${table}"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "SET statement_timeout = 0; TRUNCATE ${table} CASCADE;"
  { echo "SET statement_timeout = 0;"; gzip -dc "$dump"; } | psql "$DATABASE_URL" -v ON_ERROR_STOP=1
}

for table in "${TABLES[@]}"; do
  attempt=1
  until load_table "$table"; do
    if [ "$attempt" -ge 4 ]; then
      echo "Failed to load ${table}."
      exit 1
    fi
    echo "Retry ${table} after a dropped connection (${attempt})."
    attempt=$((attempt + 1))
    sleep $((attempt * 10))
  done
  sleep 2
done

echo "Catalog counts"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "
  SELECT 'tiktok_accounts' AS table_name, count(*) FROM tiktok_accounts
  UNION ALL SELECT 'tiktok_follow_edges', count(*) FROM tiktok_follow_edges
  UNION ALL SELECT 'tiktok_seeds', count(*) FROM tiktok_seeds
  UNION ALL SELECT 'tiktok_crawl_runs', count(*) FROM tiktok_crawl_runs
  UNION ALL SELECT 'tiktok_page_stats', count(*) FROM tiktok_page_stats
  UNION ALL SELECT 'tiktok_kalodata_creators', count(*) FROM tiktok_kalodata_creators
  UNION ALL SELECT 'tiktok_kalodata_creator_categories', count(*) FROM tiktok_kalodata_creator_categories
  UNION ALL SELECT 'creator_page_profiles', count(*) FROM creator_page_profiles
  UNION ALL SELECT 'creator_page_videos', count(*) FROM creator_page_videos
  UNION ALL SELECT 'creator_page_enrich_jobs', count(*) FROM creator_page_enrich_jobs
  UNION ALL SELECT 'retailer_places', count(*) FROM retailer_places
  UNION ALL SELECT 'retailer_crawl_jobs', count(*) FROM retailer_crawl_jobs
  UNION ALL SELECT 'retailer_brand_matches', count(*) FROM retailer_brand_matches
  ORDER BY 1;
"

if [ -n "$manifest" ] && [ -f "$manifest" ]; then
  fail=0
  while IFS='=' read -r table expected; do
    [ -z "$table" ] && continue
    actual=$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -tAc "SELECT count(*) FROM ${table}")
    echo "${table} ${actual} (expected ${expected})"
    if [ "$actual" != "$expected" ]; then
      fail=1
    fi
  done < "$manifest"
  if [ "$fail" -ne 0 ]; then
    echo "Catalog counts do not match the snapshot."
    exit 1
  fi
fi
