ALTER TABLE "creator_page_enrich_jobs" ADD COLUMN IF NOT EXISTS "concurrency" integer NOT NULL DEFAULT 16;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "creator_page_enrich_claims" (
  "job_id" uuid NOT NULL,
  "creator_id" text NOT NULL,
  "username" text NOT NULL,
  "claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "creator_page_enrich_claims_pkey" PRIMARY KEY ("job_id", "creator_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "creator_page_enrich_claims_creator" ON "creator_page_enrich_claims" USING btree ("creator_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_page_enrich_claims_job" ON "creator_page_enrich_claims" USING btree ("job_id", "claimed_at");
--> statement-breakpoint
ALTER TABLE "creator_page_enrich_claims" ENABLE ROW LEVEL SECURITY;
