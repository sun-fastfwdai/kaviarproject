ALTER TABLE "email_connections" ADD COLUMN "gmail_history_id" text;
--> statement-breakpoint
ALTER TABLE "email_connections" ADD COLUMN "gmail_watch_expires_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "email_threads" ADD COLUMN "last_checked_at" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE "outreach_inbound_jobs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "mailbox_connection_id" uuid,
  "history_id" text,
  "kind" text DEFAULT 'sync' NOT NULL,
  "status" text DEFAULT 'queued' NOT NULL,
  "dedupe_key" text NOT NULL,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "outreach_inbound_jobs_dedupe_key_unique" UNIQUE("dedupe_key")
);
--> statement-breakpoint
ALTER TABLE "outreach_inbound_jobs" ADD CONSTRAINT "outreach_inbound_jobs_mailbox_connection_id_email_connections_id_fk" FOREIGN KEY ("mailbox_connection_id") REFERENCES "public"."email_connections"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "outreach_inbound_jobs_status" ON "outreach_inbound_jobs" USING btree ("status","created_at");
--> statement-breakpoint
ALTER TABLE "outreach_inbound_jobs" ENABLE ROW LEVEL SECURITY;
