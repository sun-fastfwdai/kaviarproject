CREATE INDEX IF NOT EXISTS "tiktok_kalodata_creators_username_lower" ON "tiktok_kalodata_creators" USING btree (lower("username"));
