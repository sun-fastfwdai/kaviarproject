ALTER TABLE "outreach_drafts" ADD COLUMN "ui_group" text DEFAULT 'general' NOT NULL;
--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD COLUMN "objective" text;
--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD COLUMN "focus_keys" text[] DEFAULT '{}' NOT NULL;
--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD COLUMN "priority" integer DEFAULT 3 NOT NULL;
--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD COLUMN "proposed_deal_patch" jsonb;
--> statement-breakpoint
CREATE INDEX "outreach_drafts_group" ON "outreach_drafts" USING btree ("campaign_id","ui_group","priority");
--> statement-breakpoint
CREATE TABLE "creator_reminders" (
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
ALTER TABLE "creator_reminders" ADD CONSTRAINT "creator_reminders_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "creator_reminders" ADD CONSTRAINT "creator_reminders_campaign_influencer_id_campaign_influencers_id_fk" FOREIGN KEY ("campaign_influencer_id") REFERENCES "public"."campaign_influencers"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "creator_reminders_due" ON "creator_reminders" USING btree ("campaign_id","status","due_at");
--> statement-breakpoint
CREATE INDEX "creator_reminders_creator" ON "creator_reminders" USING btree ("campaign_influencer_id");
--> statement-breakpoint
ALTER TABLE "creator_reminders" ENABLE ROW LEVEL SECURITY;
