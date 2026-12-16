ALTER TABLE "campaign_forms" ADD COLUMN IF NOT EXISTS "listed" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "creators" ADD COLUMN IF NOT EXISTS "applied_at" timestamp with time zone;
