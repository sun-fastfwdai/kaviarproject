-- Caption text was already stored. These columns keep the hashtags, mentions, and explicit caption topics taken from that text.
ALTER TABLE "creator_page_videos" ADD COLUMN IF NOT EXISTS "hashtags" text[] NOT NULL DEFAULT ARRAY[]::text[];
--> statement-breakpoint
ALTER TABLE "creator_page_videos" ADD COLUMN IF NOT EXISTS "mentions" text[] NOT NULL DEFAULT ARRAY[]::text[];
--> statement-breakpoint
ALTER TABLE "creator_page_videos" ADD COLUMN IF NOT EXISTS "caption_topics" text[] NOT NULL DEFAULT ARRAY[]::text[];
--> statement-breakpoint
ALTER TABLE "creator_page_profiles" ADD COLUMN IF NOT EXISTS "caption_topics" text[] NOT NULL DEFAULT ARRAY[]::text[];
--> statement-breakpoint
ALTER TABLE "creator_page_profiles" ADD COLUMN IF NOT EXISTS "caption_hashtags" text[] NOT NULL DEFAULT ARRAY[]::text[];
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_page_videos_caption_topics_idx" ON "creator_page_videos" USING gin ("caption_topics");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_page_profiles_caption_topics_idx" ON "creator_page_profiles" USING gin ("caption_topics");
