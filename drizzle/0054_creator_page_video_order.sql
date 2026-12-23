-- page_index keeps the TikHub page order. 0 is the newest post in that pull.
ALTER TABLE "creator_page_videos" ADD COLUMN IF NOT EXISTS "page_index" integer;
--> statement-breakpoint
UPDATE "creator_page_videos" AS v
SET "page_index" = ranked.page_index
FROM (
  SELECT creator_id, video_id,
         (row_number() OVER (PARTITION BY creator_id ORDER BY posted_on DESC NULLS LAST, video_id DESC) - 1)::integer AS page_index
  FROM "creator_page_videos"
) AS ranked
WHERE v.creator_id = ranked.creator_id AND v.video_id = ranked.video_id AND v.page_index IS NULL;
