CREATE TABLE "influencers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "handle" text NOT NULL,
  "platform" text NOT NULL,
  "name" text,
  "email" text,
  "contact_methods" jsonb,
  "followers" integer DEFAULT 0 NOT NULL,
  "engagement_rate" numeric(5, 2),
  "niche" text[],
  "audience_demographics" jsonb,
  "external_ref" text,
  "created_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "image_url" text,
  "is_verified" boolean,
  "location_city" text,
  "location_country" text,
  "platform_account_type" text,
  "profile_url" text,
  "work_platform_id" text,
  "kalodata_creator_id" text
);
--> statement-breakpoint
CREATE UNIQUE INDEX "influencers_platform_handle" ON "influencers" ("platform", "handle");
--> statement-breakpoint
CREATE INDEX "influencers_platform" ON "influencers" ("platform");
--> statement-breakpoint
CREATE INDEX "influencers_followers" ON "influencers" ("followers");
--> statement-breakpoint
CREATE INDEX "influencers_kalodata" ON "influencers" ("kalodata_creator_id");
--> statement-breakpoint
CREATE TABLE "tiktok_kalodata_creators" (
  "creator_id" text PRIMARY KEY NOT NULL,
  "username" text NOT NULL,
  "nickname" text DEFAULT '' NOT NULL,
  "followers" integer,
  "revenue" numeric(14, 2),
  "revenue_growth_rate" numeric(12, 4),
  "content_views" bigint,
  "sales_volume" bigint,
  "video_revenue" numeric(14, 2),
  "live_revenue" numeric(14, 2),
  "level" integer DEFAULT 0 NOT NULL,
  "source_range" text NOT NULL,
  "first_range" text NOT NULL,
  "last_range" text NOT NULL,
  "pulled_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "email" text,
  "rank" jsonb,
  "region" text DEFAULT 'US' NOT NULL
);
--> statement-breakpoint
CREATE INDEX "tiktok_kalodata_creators_username" ON "tiktok_kalodata_creators" ("username");
--> statement-breakpoint
CREATE INDEX "tiktok_kalodata_creators_level" ON "tiktok_kalodata_creators" ("level");
--> statement-breakpoint
CREATE TABLE "campaigns" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "brand_id" uuid NOT NULL,
  "agency_id" uuid,
  "created_by" uuid,
  "name" text NOT NULL,
  "stage" text DEFAULT 'draft' NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "created_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "playbook" text DEFAULT 'product_seeding' NOT NULL,
  "call_scheduling_url" text,
  "first_touch_template" jsonb
);
--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "campaigns_brand" ON "campaigns" ("brand_id");
--> statement-breakpoint
CREATE INDEX "campaigns_stage" ON "campaigns" ("stage");
--> statement-breakpoint
CREATE INDEX "campaigns_status" ON "campaigns" ("status");
--> statement-breakpoint
CREATE TABLE "campaign_briefs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "campaign_id" uuid NOT NULL,
  "objective" text,
  "target_audience" jsonb,
  "product_info" jsonb,
  "content_guidelines" text,
  "timeline" jsonb,
  "budget" numeric(14, 2),
  "platform_requirements" jsonb,
  "deliverables" jsonb,
  "ready" boolean DEFAULT false NOT NULL,
  "created_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "posting_requirements" jsonb,
  "usage_rights" jsonb,
  "compensation" jsonb,
  "intake" jsonb,
  "proposal" jsonb,
  "studio_brief_id" uuid,
  CONSTRAINT "campaign_briefs_campaign_id_unique" UNIQUE("campaign_id")
);
--> statement-breakpoint
ALTER TABLE "campaign_briefs" ADD CONSTRAINT "campaign_briefs_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "campaign_briefs" ADD CONSTRAINT "campaign_briefs_studio_brief_id_creator_briefs_id_fk" FOREIGN KEY ("studio_brief_id") REFERENCES "public"."creator_briefs"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE "campaign_forms" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "campaign_id" uuid NOT NULL,
  "token" text NOT NULL,
  "title" text,
  "compensation" jsonb,
  "requirements" jsonb,
  "fields" jsonb,
  "active" boolean DEFAULT true NOT NULL,
  "sent_at" timestamp(3),
  "created_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "copy" jsonb,
  "products" jsonb,
  "invite_secret" text,
  CONSTRAINT "campaign_forms_campaign_id_unique" UNIQUE("campaign_id"),
  CONSTRAINT "campaign_forms_token_unique" UNIQUE("token")
);
--> statement-breakpoint
ALTER TABLE "campaign_forms" ADD CONSTRAINT "campaign_forms_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE "campaign_influencers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "campaign_id" uuid NOT NULL,
  "influencer_id" uuid NOT NULL,
  "match_score" numeric(5, 2),
  "stage" text DEFAULT 'sourced' NOT NULL,
  "approval_status" text DEFAULT 'pending' NOT NULL,
  "contact_status" text DEFAULT 'not_contacted' NOT NULL,
  "last_contacted_at" timestamp(3),
  "application_data" jsonb,
  "applied_at" timestamp(3),
  "created_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
ALTER TABLE "campaign_influencers" ADD CONSTRAINT "campaign_influencers_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "campaign_influencers" ADD CONSTRAINT "campaign_influencers_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "campaign_influencers_one" ON "campaign_influencers" ("campaign_id", "influencer_id");
--> statement-breakpoint
CREATE INDEX "campaign_influencers_campaign" ON "campaign_influencers" ("campaign_id");
--> statement-breakpoint
CREATE INDEX "campaign_influencers_stage" ON "campaign_influencers" ("stage");
--> statement-breakpoint
CREATE TABLE "campaign_influencer_deals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "campaign_influencer_id" uuid NOT NULL,
  "agreement_status" text DEFAULT 'none' NOT NULL,
  "offered_compensation" jsonb,
  "negotiated_compensation" jsonb,
  "form_url" text,
  "form_token" text,
  "form_sent_at" timestamp(3),
  "form_completed_at" timestamp(3),
  "timeline_ok" boolean,
  "timeline_note" text,
  "metadata" jsonb,
  "created_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
  CONSTRAINT "campaign_influencer_deals_campaign_influencer_id_unique" UNIQUE("campaign_influencer_id"),
  CONSTRAINT "campaign_influencer_deals_form_token_unique" UNIQUE("form_token")
);
--> statement-breakpoint
ALTER TABLE "campaign_influencer_deals" ADD CONSTRAINT "campaign_influencer_deals_campaign_influencer_id_campaign_influencers_id_fk" FOREIGN KEY ("campaign_influencer_id") REFERENCES "public"."campaign_influencers"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "campaign_influencer_deals_status" ON "campaign_influencer_deals" ("agreement_status");
--> statement-breakpoint
CREATE TABLE "shipments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "campaign_influencer_id" uuid NOT NULL,
  "carrier" text,
  "tracking_number" text,
  "address" jsonb,
  "address_status" text DEFAULT 'unverified' NOT NULL,
  "delivery_status" text DEFAULT 'pending' NOT NULL,
  "shipped_at" timestamp(3),
  "delivered_at" timestamp(3),
  "created_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "product" text,
  CONSTRAINT "shipments_campaign_influencer_id_unique" UNIQUE("campaign_influencer_id")
);
--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_campaign_influencer_id_campaign_influencers_id_fk" FOREIGN KEY ("campaign_influencer_id") REFERENCES "public"."campaign_influencers"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "shipments_delivery" ON "shipments" ("delivery_status");
--> statement-breakpoint
CREATE TABLE "content_posts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "campaign_influencer_id" uuid NOT NULL,
  "platform" text NOT NULL,
  "deadline" date,
  "status" text DEFAULT 'pending' NOT NULL,
  "post_url" text,
  "engagement_snapshot" jsonb,
  "rights_cleared" boolean DEFAULT false NOT NULL,
  "storage_asset_key" text,
  "created_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
ALTER TABLE "content_posts" ADD CONSTRAINT "content_posts_campaign_influencer_id_campaign_influencers_id_fk" FOREIGN KEY ("campaign_influencer_id") REFERENCES "public"."campaign_influencers"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "content_posts_influencer" ON "content_posts" ("campaign_influencer_id");
--> statement-breakpoint
CREATE TABLE "creator_scores" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "campaign_influencer_id" uuid NOT NULL,
  "product_id" text DEFAULT '' NOT NULL,
  "model_version" text NOT NULL,
  "win_probability" numeric(6, 4),
  "expected_contribution" numeric(12, 2),
  "band" text,
  "reason" text DEFAULT '' NOT NULL,
  "status" text DEFAULT 'ready' NOT NULL,
  "computed_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
ALTER TABLE "creator_scores" ADD CONSTRAINT "creator_scores_campaign_influencer_id_campaign_influencers_id_fk" FOREIGN KEY ("campaign_influencer_id") REFERENCES "public"."campaign_influencers"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "creator_scores_product" ON "creator_scores" ("campaign_influencer_id", "product_id");
--> statement-breakpoint
CREATE INDEX "creator_scores_influencer" ON "creator_scores" ("campaign_influencer_id");
--> statement-breakpoint
CREATE TABLE "creator_payments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "campaign_influencer_id" uuid NOT NULL,
  "amount" numeric(12, 2) DEFAULT 0 NOT NULL,
  "status" text DEFAULT 'not_due' NOT NULL,
  "paid_at" timestamp(3),
  "created_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "currency" text DEFAULT 'USD' NOT NULL,
  CONSTRAINT "creator_payments_campaign_influencer_id_unique" UNIQUE("campaign_influencer_id")
);
--> statement-breakpoint
ALTER TABLE "creator_payments" ADD CONSTRAINT "creator_payments_campaign_influencer_id_campaign_influencers_id_fk" FOREIGN KEY ("campaign_influencer_id") REFERENCES "public"."campaign_influencers"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "creator_payments_status" ON "creator_payments" ("status");
--> statement-breakpoint
CREATE TABLE "creator_contracts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "campaign_influencer_id" uuid,
  "campaign_id" uuid NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "play" text,
  "terms" jsonb NOT NULL,
  "compensation" jsonb,
  "terms_hash" text NOT NULL,
  "signer_ip" text,
  "signer_user_agent" text,
  "signed_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "created_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
ALTER TABLE "creator_contracts" ADD CONSTRAINT "creator_contracts_campaign_influencer_id_campaign_influencers_id_fk" FOREIGN KEY ("campaign_influencer_id") REFERENCES "public"."campaign_influencers"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "creator_contracts" ADD CONSTRAINT "creator_contracts_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "creator_contracts_version" ON "creator_contracts" ("campaign_influencer_id", "version");
--> statement-breakpoint
CREATE INDEX "creator_contracts_campaign" ON "creator_contracts" ("campaign_id");
--> statement-breakpoint
CREATE TABLE "creator_subscriptions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "brand_id" uuid NOT NULL,
  "identity" text NOT NULL,
  "campaign_id" uuid,
  "handle" text,
  "platform" text DEFAULT 'unknown' NOT NULL,
  "full_name" text,
  "email" text,
  "phone" text,
  "active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "token" text,
  CONSTRAINT "creator_subscriptions_token_unique" UNIQUE("token")
);
--> statement-breakpoint
ALTER TABLE "creator_subscriptions" ADD CONSTRAINT "creator_subscriptions_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "creator_subscriptions_identity" ON "creator_subscriptions" ("brand_id", "identity");
--> statement-breakpoint
CREATE INDEX "creator_subscriptions_active" ON "creator_subscriptions" ("brand_id", "active");
--> statement-breakpoint
CREATE TABLE "campaign_form_submissions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "campaign_form_id" uuid NOT NULL,
  "campaign_id" uuid NOT NULL,
  "campaign_influencer_id" uuid,
  "full_name" text,
  "email" text,
  "phone" text,
  "handle" text,
  "platform" text,
  "payment_details" jsonb,
  "address" jsonb,
  "timeline_ok" boolean,
  "timeline_note" text,
  "compensation_snapshot" jsonb,
  "agreed" boolean DEFAULT false NOT NULL,
  "submitted_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "future_campaigns" boolean DEFAULT false NOT NULL,
  "channels" jsonb,
  "via" text DEFAULT 'open' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "campaign_form_submissions" ADD CONSTRAINT "campaign_form_submissions_campaign_form_id_campaign_forms_id_fk" FOREIGN KEY ("campaign_form_id") REFERENCES "public"."campaign_forms"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "campaign_form_submissions" ADD CONSTRAINT "campaign_form_submissions_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "campaign_form_submissions_form" ON "campaign_form_submissions" ("campaign_form_id");
--> statement-breakpoint
CREATE INDEX "campaign_form_submissions_campaign" ON "campaign_form_submissions" ("campaign_id");
