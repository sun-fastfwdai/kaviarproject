CREATE TABLE IF NOT EXISTS "retailer_places" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "fsq_place_id" text NOT NULL,
  "name" text NOT NULL,
  "address" text,
  "city" text,
  "region" text,
  "postcode" text,
  "country" text NOT NULL DEFAULT 'US',
  "phone" text,
  "website" text,
  "domain" text,
  "fsq_email" text,
  "fsq_instagram" text,
  "category_ids" text[] NOT NULL DEFAULT '{}'::text[],
  "category_labels" text[] NOT NULL DEFAULT '{}'::text[],
  "priority" integer NOT NULL DEFAULT 9,
  "has_website" boolean NOT NULL DEFAULT false,
  "crawl_status" text NOT NULL DEFAULT 'pending',
  "emails" text[] NOT NULL DEFAULT '{}'::text[],
  "buyer_emails" text[] NOT NULL DEFAULT '{}'::text[],
  "instagram" text,
  "brands" text[] NOT NULL DEFAULT '{}'::text[],
  "product_categories" text[] NOT NULL DEFAULT '{}'::text[],
  "price_min" numeric(14, 2),
  "price_max" numeric(14, 2),
  "carries_kbeauty" boolean,
  "accepts_new_brands" boolean,
  "match_score" integer,
  "llm" jsonb,
  "crawl_error" text,
  "pages_crawled" integer NOT NULL DEFAULT 0,
  "crawled_at" timestamp with time zone,
  "classified_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "retailer_places_fsq" ON "retailer_places" USING btree ("fsq_place_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "retailer_places_domain" ON "retailer_places" USING btree ("domain");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "retailer_places_crawl" ON "retailer_places" USING btree ("crawl_status", "priority");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "retailer_places_score" ON "retailer_places" USING btree ("match_score");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "retailer_crawl_jobs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "status" text NOT NULL DEFAULT 'queued',
  "limit_n" integer NOT NULL DEFAULT 20,
  "total" integer NOT NULL DEFAULT 0,
  "done" integer NOT NULL DEFAULT 0,
  "failed" integer NOT NULL DEFAULT 0,
  "current_domain" text,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "retailer_crawl_jobs_status" ON "retailer_crawl_jobs" USING btree ("status", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "retailer_brand_matches" (
  "brand_id" uuid NOT NULL REFERENCES "brands"("id") ON DELETE cascade,
  "place_id" uuid NOT NULL REFERENCES "retailer_places"("id") ON DELETE cascade,
  "score" integer NOT NULL,
  "why" text NOT NULL DEFAULT '',
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("brand_id", "place_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "retailer_brand_matches_score" ON "retailer_brand_matches" USING btree ("brand_id", "score");
--> statement-breakpoint
ALTER TABLE "retailer_places" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "retailer_crawl_jobs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "retailer_brand_matches" ENABLE ROW LEVEL SECURITY;
