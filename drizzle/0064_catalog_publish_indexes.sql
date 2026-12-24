-- Incremental catalog publish looks up rows newer than the last watermark.
CREATE INDEX IF NOT EXISTS "tiktok_accounts_updated_at" ON "tiktok_accounts" ("updated_at");
CREATE INDEX IF NOT EXISTS "tiktok_kalodata_creators_updated_at" ON "tiktok_kalodata_creators" ("updated_at");
CREATE INDEX IF NOT EXISTS "creator_page_profiles_pulled_at" ON "creator_page_profiles" ("pulled_at");
CREATE INDEX IF NOT EXISTS "creator_page_enrich_jobs_updated_at" ON "creator_page_enrich_jobs" ("updated_at");
