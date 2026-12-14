CREATE TABLE "creator_ads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" uuid NOT NULL,
	"board_id" uuid,
	"ad_id" text NOT NULL,
	"ad" jsonb NOT NULL,
	"saved_by" uuid,
	"saved_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "creator_boards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" uuid NOT NULL,
	"name" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "creator_briefs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" uuid NOT NULL,
	"title" text NOT NULL,
	"ad" jsonb,
	"body" jsonb NOT NULL,
	"terms" jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "creator_emails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"creator_id" uuid NOT NULL,
	"send_id" uuid,
	"kind" text NOT NULL,
	"to_email" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'held' NOT NULL,
	"events" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "creator_sends" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brief_id" uuid NOT NULL,
	"creator_id" uuid NOT NULL,
	"status" text DEFAULT 'sent' NOT NULL,
	"fee" numeric(14, 2),
	"events" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "creator_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"creator_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "creator_uploads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"send_id" uuid NOT NULL,
	"slot" integer NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"name" text NOT NULL,
	"mime" text NOT NULL,
	"size" bigint NOT NULL,
	"stored" text,
	"data" "bytea",
	"note" text,
	"status" text DEFAULT 'review' NOT NULL,
	"notes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"asset_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "creators" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"niche" text,
	"country" text,
	"handles" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rate" numeric(14, 2),
	"address" text,
	"is_sample" boolean DEFAULT false NOT NULL,
	"password_hash" text,
	"invited_at" timestamp with time zone,
	"seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "creators_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "creator_ads" ADD CONSTRAINT "creator_ads_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creator_ads" ADD CONSTRAINT "creator_ads_board_id_creator_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."creator_boards"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creator_ads" ADD CONSTRAINT "creator_ads_saved_by_members_id_fk" FOREIGN KEY ("saved_by") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creator_boards" ADD CONSTRAINT "creator_boards_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creator_briefs" ADD CONSTRAINT "creator_briefs_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creator_briefs" ADD CONSTRAINT "creator_briefs_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creator_emails" ADD CONSTRAINT "creator_emails_creator_id_creators_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."creators"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creator_emails" ADD CONSTRAINT "creator_emails_send_id_creator_sends_id_fk" FOREIGN KEY ("send_id") REFERENCES "public"."creator_sends"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creator_sends" ADD CONSTRAINT "creator_sends_brief_id_creator_briefs_id_fk" FOREIGN KEY ("brief_id") REFERENCES "public"."creator_briefs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creator_sends" ADD CONSTRAINT "creator_sends_creator_id_creators_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."creators"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creator_sessions" ADD CONSTRAINT "creator_sessions_creator_id_creators_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."creators"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creator_uploads" ADD CONSTRAINT "creator_uploads_send_id_creator_sends_id_fk" FOREIGN KEY ("send_id") REFERENCES "public"."creator_sends"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "creator_ads_ad" ON "creator_ads" USING btree ("brand_id","ad_id");--> statement-breakpoint
CREATE UNIQUE INDEX "creator_boards_name" ON "creator_boards" USING btree ("brand_id","name");--> statement-breakpoint
CREATE INDEX "creator_briefs_brand" ON "creator_briefs" USING btree ("brand_id","updated_at");--> statement-breakpoint
CREATE INDEX "creator_emails_send" ON "creator_emails" USING btree ("send_id");--> statement-breakpoint
CREATE INDEX "creator_emails_creator" ON "creator_emails" USING btree ("creator_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "creator_sends_one" ON "creator_sends" USING btree ("brief_id","creator_id");--> statement-breakpoint
CREATE INDEX "creator_sends_creator" ON "creator_sends" USING btree ("creator_id");--> statement-breakpoint
CREATE INDEX "creator_uploads_send" ON "creator_uploads" USING btree ("send_id","slot","version");