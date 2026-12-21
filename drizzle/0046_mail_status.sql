ALTER TABLE "email_connections" ADD COLUMN IF NOT EXISTS "last_push_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "email_connections" ADD COLUMN IF NOT EXISTS "last_watch_ok_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "email_connections" ADD COLUMN IF NOT EXISTS "last_watch_error" text;
--> statement-breakpoint
ALTER TABLE "email_connections" ADD COLUMN IF NOT EXISTS "last_token_error" text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mail_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "kind" text NOT NULL,
  "trigger" text NOT NULL,
  "status" text DEFAULT 'running' NOT NULL,
  "detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "error" text,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mail_runs_kind_started" ON "mail_runs" USING btree ("kind","started_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mail_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "at" timestamp with time zone DEFAULT now() NOT NULL,
  "step" text NOT NULL,
  "ok" boolean NOT NULL,
  "mailbox_id" uuid,
  "brand_id" uuid,
  "campaign_influencer_id" uuid,
  "job_id" uuid,
  "http_status" integer,
  "detail" text
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mail_events_at" ON "mail_events" USING btree ("at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mail_events_step" ON "mail_events" USING btree ("step");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mail_events_mailbox" ON "mail_events" USING btree ("mailbox_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mail_events_ci" ON "mail_events" USING btree ("campaign_influencer_id");
--> statement-breakpoint
ALTER TABLE "mail_runs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "mail_events" ENABLE ROW LEVEL SECURITY;
