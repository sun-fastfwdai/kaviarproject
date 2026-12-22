-- One recent TikHub page per creator, plus the filter row rolled up from it.
-- Pinned posts are kept and then left out of the counts.
CREATE TABLE IF NOT EXISTS "creator_page_videos" (
    "creator_id" text NOT NULL,
    "video_id" text NOT NULL,
    "pinned" boolean NOT NULL DEFAULT false,
    "posted_on" date,
    "plays" bigint NOT NULL DEFAULT 0,
    "likes" bigint NOT NULL DEFAULT 0,
    "comments" bigint NOT NULL DEFAULT 0,
    "shares" bigint NOT NULL DEFAULT 0,
    "duration_s" integer NOT NULL DEFAULT 0,
    "ai_label" integer NOT NULL DEFAULT 0,
    "has_shop_anchor" boolean NOT NULL DEFAULT false,
    "on_screen_text" boolean NOT NULL DEFAULT false,
    "caption" text NOT NULL DEFAULT '',
    "subject" text NOT NULL DEFAULT '',
    "framing" text NOT NULL DEFAULT '',
    "setting" text NOT NULL DEFAULT '',
    CONSTRAINT "creator_page_videos_pkey" PRIMARY KEY ("creator_id","video_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_page_videos_creator_idx" ON "creator_page_videos" USING btree ("creator_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "creator_page_profiles" (
    "creator_id" text NOT NULL,
    "videos_seen" integer NOT NULL DEFAULT 0,
    "pinned_skipped" integer NOT NULL DEFAULT 0,
    "face_videos" integer NOT NULL DEFAULT 0,
    "product_only_videos" integer NOT NULL DEFAULT 0,
    "ai_labeled" integer NOT NULL DEFAULT 0,
    "shop_anchors" integer NOT NULL DEFAULT 0,
    "slideshows" integer NOT NULL DEFAULT 0,
    "median_plays" integer NOT NULL DEFAULT 0,
    "max_plays" integer NOT NULL DEFAULT 0,
    "engagement" numeric(8,4) NOT NULL DEFAULT 0,
    "newest_post_on" date,
    "age_band" text NOT NULL DEFAULT '',
    "ethnicity" text NOT NULL DEFAULT '',
    "gender_presentation" text NOT NULL DEFAULT '',
    "language" text NOT NULL DEFAULT '',
    "role" text NOT NULL DEFAULT '',
    "commercial" text NOT NULL DEFAULT '',
    "catalog" text NOT NULL DEFAULT '',
    "tags" text[] NOT NULL DEFAULT ARRAY[]::text[],
    "model" text NOT NULL DEFAULT '',
    "pulled_at" timestamp(3),
    "labeled_at" timestamp(3),
    "min_plays" integer NOT NULL DEFAULT 0,
    "std_plays" integer NOT NULL DEFAULT 0,
    "comment_rate" numeric(8,4) NOT NULL DEFAULT 0,
    "share_rate" numeric(8,4) NOT NULL DEFAULT 0,
    "category" text NOT NULL DEFAULT '',
    "subcategories" text[] NOT NULL DEFAULT ARRAY[]::text[],
    "looks_score" integer,
    "face_features" text[] NOT NULL DEFAULT ARRAY[]::text[],
    "appearance" text[] NOT NULL DEFAULT ARRAY[]::text[],
    "account_kind" text NOT NULL DEFAULT '',
    CONSTRAINT "creator_page_profiles_pkey" PRIMARY KEY ("creator_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_page_profiles_ethnicity_idx" ON "creator_page_profiles" USING btree ("ethnicity");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_page_profiles_age_idx" ON "creator_page_profiles" USING btree ("age_band");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_page_profiles_role_idx" ON "creator_page_profiles" USING btree ("role");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_page_profiles_tags_idx" ON "creator_page_profiles" USING gin ("tags");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_page_profiles_category_idx" ON "creator_page_profiles" USING btree ("category");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_page_profiles_looks_idx" ON "creator_page_profiles" USING btree ("looks_score");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_page_profiles_account_kind_idx" ON "creator_page_profiles" USING btree ("account_kind");
--> statement-breakpoint
ALTER TABLE "creator_page_videos" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "creator_page_profiles" ENABLE ROW LEVEL SECURITY;
