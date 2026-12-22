#!/usr/bin/env bash
# Replace crawl and affiliate catalog tables from a local Kaviar snapshot.
# GitHub Actions downloads the dump, then this script writes DATABASE_URL.
set -euo pipefail

dump="${1:-}"
manifest="${2:-}"

if [ -z "$dump" ] || [ ! -f "$dump" ]; then
  echo "Pass the catalog dump path."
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

echo "Emptying crawl and affiliate catalog tables."
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
TRUNCATE
  tiktok_kalodata_creator_categories,
  tiktok_kalodata_creators,
  tiktok_page_stats,
  tiktok_follow_edges,
  tiktok_seeds,
  tiktok_crawl_runs,
  tiktok_accounts
CASCADE;
SQL

echo "Loading catalog dump."
if [[ "$dump" == *.gz ]]; then
  gzip -dc "$dump" | psql "$DATABASE_URL" -v ON_ERROR_STOP=1
else
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$dump"
fi

echo "Catalog counts"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "
  SELECT 'tiktok_accounts' AS table_name, count(*) FROM tiktok_accounts
  UNION ALL SELECT 'tiktok_follow_edges', count(*) FROM tiktok_follow_edges
  UNION ALL SELECT 'tiktok_seeds', count(*) FROM tiktok_seeds
  UNION ALL SELECT 'tiktok_crawl_runs', count(*) FROM tiktok_crawl_runs
  UNION ALL SELECT 'tiktok_page_stats', count(*) FROM tiktok_page_stats
  UNION ALL SELECT 'tiktok_kalodata_creators', count(*) FROM tiktok_kalodata_creators
  UNION ALL SELECT 'tiktok_kalodata_creator_categories', count(*) FROM tiktok_kalodata_creator_categories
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
