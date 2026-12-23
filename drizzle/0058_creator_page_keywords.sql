ALTER TABLE "creator_page_profiles" ADD COLUMN IF NOT EXISTS "keywords" text[] NOT NULL DEFAULT '{}'::text[];
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_page_profiles_keywords_idx" ON "creator_page_profiles" USING gin ("keywords");
