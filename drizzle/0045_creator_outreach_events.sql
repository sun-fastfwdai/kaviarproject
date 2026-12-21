CREATE TABLE IF NOT EXISTS "creator_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "campaign_id" uuid,
  "campaign_influencer_id" uuid,
  "creator_id" uuid,
  "kind" text NOT NULL,
  "dedupe_key" text NOT NULL,
  "meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "creator_events" ADD CONSTRAINT "creator_events_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "creator_events" ADD CONSTRAINT "creator_events_campaign_influencer_id_fk" FOREIGN KEY ("campaign_influencer_id") REFERENCES "public"."campaign_influencers"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "creator_events" ADD CONSTRAINT "creator_events_creator_id_creators_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."creators"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "creator_events_dedupe" ON "creator_events" USING btree ("dedupe_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_events_campaign" ON "creator_events" USING btree ("campaign_id","kind");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_events_person" ON "creator_events" USING btree ("campaign_influencer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_events_creator" ON "creator_events" USING btree ("creator_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "email_optouts" (
  "email" text PRIMARY KEY NOT NULL,
  "reason" text NOT NULL,
  "source" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "creator_emails" ADD COLUMN IF NOT EXISTS "provider_id" text;
--> statement-breakpoint
ALTER TABLE "creator_emails" ADD COLUMN IF NOT EXISTS "button" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_emails_provider" ON "creator_emails" USING btree ("provider_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_emails_failed" ON "creator_emails" USING btree ("created_at") WHERE "status" = 'failed';
--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "agent_on" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
UPDATE "creators" SET "approved_at" = COALESCE("invited_at", "created_at") WHERE "approved_at" IS NULL AND "applied_at" IS NULL;
--> statement-breakpoint
ALTER TABLE "creator_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "email_optouts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "online_retail_products" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "online_retail_retailers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "online_retail_orders" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "online_retail_invoices" ENABLE ROW LEVEL SECURITY;
