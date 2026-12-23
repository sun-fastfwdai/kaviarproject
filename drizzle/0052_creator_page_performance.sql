-- Saves and downloads sit next to plays, and TikTok's own AI flags are kept with the video.
ALTER TABLE "creator_page_videos" ADD COLUMN IF NOT EXISTS "collects" bigint NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "creator_page_videos" ADD COLUMN IF NOT EXISTS "downloads" bigint NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "creator_page_videos" ADD COLUMN IF NOT EXISTS "created_by_ai" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "creator_page_videos" ADD COLUMN IF NOT EXISTS "ai_source" text NOT NULL DEFAULT '';
