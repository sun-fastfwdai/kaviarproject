CREATE TABLE "creator_outreach_mailboxes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "brand_id" uuid NOT NULL,
  "creator_email" text NOT NULL,
  "influencer_id" uuid,
  "email_connection_id" uuid NOT NULL,
  "assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_sent_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "creator_outreach_mailboxes" ADD CONSTRAINT "creator_outreach_mailboxes_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "creator_outreach_mailboxes" ADD CONSTRAINT "creator_outreach_mailboxes_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "creator_outreach_mailboxes" ADD CONSTRAINT "creator_outreach_mailboxes_email_connection_id_email_connections_id_fk" FOREIGN KEY ("email_connection_id") REFERENCES "public"."email_connections"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "creator_outreach_mailboxes_email" ON "creator_outreach_mailboxes" USING btree ("brand_id","creator_email");
--> statement-breakpoint
CREATE INDEX "creator_outreach_mailboxes_connection" ON "creator_outreach_mailboxes" USING btree ("email_connection_id");
--> statement-breakpoint
CREATE TABLE "outreach_drafts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "campaign_id" uuid NOT NULL,
  "campaign_influencer_id" uuid NOT NULL,
  "intent" text DEFAULT 'first_touch' NOT NULL,
  "thread_mode" text DEFAULT 'reply' NOT NULL,
  "subject" text NOT NULL,
  "body" text NOT NULL,
  "status" text DEFAULT 'queued' NOT NULL,
  "approved_by" uuid,
  "approved_at" timestamp with time zone,
  "sent_at" timestamp with time zone,
  "gmail_message_id" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD CONSTRAINT "outreach_drafts_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD CONSTRAINT "outreach_drafts_campaign_influencer_id_campaign_influencers_id_fk" FOREIGN KEY ("campaign_influencer_id") REFERENCES "public"."campaign_influencers"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD CONSTRAINT "outreach_drafts_approved_by_members_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "outreach_drafts_campaign" ON "outreach_drafts" USING btree ("campaign_id","status");
--> statement-breakpoint
CREATE INDEX "outreach_drafts_creator" ON "outreach_drafts" USING btree ("campaign_influencer_id");
--> statement-breakpoint
CREATE TABLE "outreach_send_jobs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "draft_id" uuid NOT NULL,
  "campaign_id" uuid NOT NULL,
  "brand_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "status" text DEFAULT 'queued' NOT NULL,
  "available_at" timestamp with time zone DEFAULT now() NOT NULL,
  "defer_reason" text,
  "attempts" integer DEFAULT 0 NOT NULL,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "outreach_send_jobs_draft_id_unique" UNIQUE("draft_id")
);
--> statement-breakpoint
ALTER TABLE "outreach_send_jobs" ADD CONSTRAINT "outreach_send_jobs_draft_id_outreach_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."outreach_drafts"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "outreach_send_jobs" ADD CONSTRAINT "outreach_send_jobs_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "outreach_send_jobs" ADD CONSTRAINT "outreach_send_jobs_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "outreach_send_jobs_due" ON "outreach_send_jobs" USING btree ("kind","status","available_at");
--> statement-breakpoint
CREATE INDEX "outreach_send_jobs_brand" ON "outreach_send_jobs" USING btree ("brand_id","kind","status");
--> statement-breakpoint
CREATE TABLE "email_threads" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "campaign_influencer_id" uuid NOT NULL,
  "gmail_thread_id" text,
  "email_connection_id" uuid,
  "last_message_at" timestamp with time zone,
  "status" text DEFAULT 'active' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "email_threads_campaign_influencer_id_unique" UNIQUE("campaign_influencer_id")
);
--> statement-breakpoint
ALTER TABLE "email_threads" ADD CONSTRAINT "email_threads_campaign_influencer_id_campaign_influencers_id_fk" FOREIGN KEY ("campaign_influencer_id") REFERENCES "public"."campaign_influencers"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "email_threads" ADD CONSTRAINT "email_threads_email_connection_id_email_connections_id_fk" FOREIGN KEY ("email_connection_id") REFERENCES "public"."email_connections"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "email_threads_connection" ON "email_threads" USING btree ("email_connection_id");
--> statement-breakpoint
CREATE TABLE "email_messages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "thread_id" uuid NOT NULL,
  "direction" text NOT NULL,
  "intent" text,
  "gmail_message_id" text,
  "rfc_message_id" text,
  "from_addr" text,
  "to_addr" text,
  "subject" text,
  "body_text" text NOT NULL,
  "email_connection_id" uuid,
  "received_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "email_messages_gmail_message_id_unique" UNIQUE("gmail_message_id")
);
--> statement-breakpoint
ALTER TABLE "email_messages" ADD CONSTRAINT "email_messages_thread_id_email_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."email_threads"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "email_messages" ADD CONSTRAINT "email_messages_email_connection_id_email_connections_id_fk" FOREIGN KEY ("email_connection_id") REFERENCES "public"."email_connections"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "email_messages_thread" ON "email_messages" USING btree ("thread_id");
--> statement-breakpoint
CREATE INDEX "email_messages_connection" ON "email_messages" USING btree ("email_connection_id","received_at");
--> statement-breakpoint
ALTER TABLE "creator_outreach_mailboxes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "outreach_drafts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "outreach_send_jobs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "email_threads" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "email_messages" ENABLE ROW LEVEL SECURITY;
