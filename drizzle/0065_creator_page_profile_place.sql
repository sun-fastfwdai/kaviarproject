ALTER TABLE "creator_page_profiles" ADD COLUMN IF NOT EXISTS "city" text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE "creator_page_profiles" ADD COLUMN IF NOT EXISTS "metro" text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE "creator_page_profiles" ADD COLUMN IF NOT EXISTS "region" text NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_page_profiles_city_idx" ON "creator_page_profiles" USING btree ("city");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_page_profiles_metro_idx" ON "creator_page_profiles" USING btree ("metro");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_page_profiles_region_idx" ON "creator_page_profiles" USING btree ("region");
