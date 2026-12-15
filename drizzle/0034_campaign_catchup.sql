-- Sun's four migrations (0030_mail_receive, 0031_campaign_workflow, 0032_campaign_form, 0033_gateway) again, written so each step is skipped where it already ran.
-- A database that had already moved past their timestamps never ran them; one that did run them changes nothing here.
ALTER TABLE "email_connections" ADD COLUMN IF NOT EXISTS "gmail_history_id" text;
--> statement-breakpoint
ALTER TABLE "email_connections" ADD COLUMN IF NOT EXISTS "gmail_watch_expires_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "email_threads" ADD COLUMN IF NOT EXISTS "last_checked_at" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "outreach_inbound_jobs" (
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
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = left('outreach_inbound_jobs_mailbox_connection_id_email_connections_id_fk', 63) AND conrelid = 'public.outreach_inbound_jobs'::regclass) THEN
    ALTER TABLE "outreach_inbound_jobs" ADD CONSTRAINT "outreach_inbound_jobs_mailbox_connection_id_email_connections_id_fk" FOREIGN KEY ("mailbox_connection_id") REFERENCES "public"."email_connections"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "outreach_inbound_jobs_status" ON "outreach_inbound_jobs" USING btree ("status","created_at");
--> statement-breakpoint
ALTER TABLE "outreach_inbound_jobs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD COLUMN IF NOT EXISTS "ui_group" text DEFAULT 'general' NOT NULL;
--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD COLUMN IF NOT EXISTS "objective" text;
--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD COLUMN IF NOT EXISTS "focus_keys" text[] DEFAULT '{}' NOT NULL;
--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD COLUMN IF NOT EXISTS "priority" integer DEFAULT 3 NOT NULL;
--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD COLUMN IF NOT EXISTS "proposed_deal_patch" jsonb;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "outreach_drafts_group" ON "outreach_drafts" USING btree ("campaign_id","ui_group","priority");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "creator_reminders" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "campaign_id" uuid NOT NULL,
  "campaign_influencer_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "due_at" timestamp with time zone NOT NULL,
  "status" text DEFAULT 'scheduled' NOT NULL,
  "note" text,
  "created_by" text DEFAULT 'tick' NOT NULL,
  "fired_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = left('creator_reminders_campaign_id_campaigns_id_fk', 63) AND conrelid = 'public.creator_reminders'::regclass) THEN
    ALTER TABLE "creator_reminders" ADD CONSTRAINT "creator_reminders_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = left('creator_reminders_campaign_influencer_id_campaign_influencers_id_fk', 63) AND conrelid = 'public.creator_reminders'::regclass) THEN
    ALTER TABLE "creator_reminders" ADD CONSTRAINT "creator_reminders_campaign_influencer_id_campaign_influencers_id_fk" FOREIGN KEY ("campaign_influencer_id") REFERENCES "public"."campaign_influencers"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_reminders_due" ON "creator_reminders" USING btree ("campaign_id","status","due_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_reminders_creator" ON "creator_reminders" USING btree ("campaign_influencer_id");
--> statement-breakpoint
ALTER TABLE "creator_reminders" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "form_views" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "kind" text DEFAULT 'shared' NOT NULL,
  "token" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "form_views_token" ON "form_views" USING btree ("token");
--> statement-breakpoint
ALTER TABLE "form_views" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "gateway_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "session_key" text NOT NULL,
  "session_id" text NOT NULL,
  "platform" text DEFAULT 'slack' NOT NULL,
  "chat_type" text NOT NULL,
  "chat_id" text NOT NULL,
  "thread_id" text,
  "user_id" text,
  "campaign_id" uuid,
  "status" text DEFAULT 'active' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "gateway_sessions_session_key_unique" UNIQUE("session_key")
);
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = left('gateway_sessions_campaign_id_campaigns_id_fk', 63) AND conrelid = 'public.gateway_sessions'::regclass) THEN
    ALTER TABLE "gateway_sessions" ADD CONSTRAINT "gateway_sessions_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gateway_sessions_session" ON "gateway_sessions" USING btree ("session_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gateway_sessions_campaign" ON "gateway_sessions" USING btree ("campaign_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gateway_sessions_status" ON "gateway_sessions" USING btree ("status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "gateway_messages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "session_id" text NOT NULL,
  "role" text NOT NULL,
  "content" text NOT NULL,
  "slack_message_ts" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gateway_messages_session" ON "gateway_messages" USING btree ("session_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gateway_messages_created" ON "gateway_messages" USING btree ("created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "gateway_memory" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "session_key" text NOT NULL,
  "namespace" text NOT NULL,
  "key" text NOT NULL,
  "value" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "gateway_memory_key" ON "gateway_memory" USING btree ("session_key","namespace","key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gateway_memory_session" ON "gateway_memory" USING btree ("session_key","namespace");
--> statement-breakpoint
ALTER TABLE "gateway_sessions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "gateway_messages" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "gateway_memory" ENABLE ROW LEVEL SECURITY;
