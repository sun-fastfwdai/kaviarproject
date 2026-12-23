CREATE TABLE IF NOT EXISTS "creator_page_enrich_jobs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "source" text NOT NULL,
  "status" text NOT NULL DEFAULT 'queued',
  "email_only" boolean NOT NULL DEFAULT true,
  "enriched" text NOT NULL DEFAULT 'no',
  "before" timestamp with time zone,
  "limit_n" integer NOT NULL DEFAULT 20,
  "total" integer NOT NULL DEFAULT 0,
  "done" integer NOT NULL DEFAULT 0,
  "failed" integer NOT NULL DEFAULT 0,
  "current_username" text,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_page_enrich_jobs_status" ON "creator_page_enrich_jobs" USING btree ("status", "created_at");
--> statement-breakpoint
ALTER TABLE "creator_page_enrich_jobs" ENABLE ROW LEVEL SECURITY;
