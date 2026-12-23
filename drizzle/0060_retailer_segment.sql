ALTER TABLE "retailer_places" ADD COLUMN IF NOT EXISTS "segment" text NOT NULL DEFAULT 'beauty';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "retailer_places_segment" ON "retailer_places" USING btree ("segment", "priority");
