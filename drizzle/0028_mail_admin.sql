ALTER TABLE "brands" ADD COLUMN "daily_send_limit" integer DEFAULT 30 NOT NULL;
--> statement-breakpoint
ALTER TABLE "brands" ADD COLUMN "send_every_minutes" integer DEFAULT 10 NOT NULL;
--> statement-breakpoint
ALTER TABLE "brands" ADD COLUMN "sends_per_burst" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
CREATE TABLE "email_connections" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "provider" text DEFAULT 'google' NOT NULL,
  "email" text NOT NULL,
  "access_token" text NOT NULL,
  "refresh_token" text,
  "expires_at" timestamp with time zone,
  "scope" text,
  "oauth_client_id" text,
  "status" text DEFAULT 'connected' NOT NULL,
  "last_sent_at" timestamp with time zone,
  "connected_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "email_connections" ADD CONSTRAINT "email_connections_connected_by_members_id_fk" FOREIGN KEY ("connected_by") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "email_connections_email" ON "email_connections" USING btree ("email");
--> statement-breakpoint
CREATE INDEX "email_connections_status" ON "email_connections" USING btree ("status");
--> statement-breakpoint
CREATE TABLE "brand_outreach_mailboxes" (
  "brand_id" uuid NOT NULL,
  "email_connection_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "brand_outreach_mailboxes_brand_id_email_connection_id_pk" PRIMARY KEY("brand_id","email_connection_id")
);
--> statement-breakpoint
ALTER TABLE "brand_outreach_mailboxes" ADD CONSTRAINT "brand_outreach_mailboxes_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "brand_outreach_mailboxes" ADD CONSTRAINT "brand_outreach_mailboxes_email_connection_id_email_connections_id_fk" FOREIGN KEY ("email_connection_id") REFERENCES "public"."email_connections"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "brand_outreach_mailboxes_connection" ON "brand_outreach_mailboxes" USING btree ("email_connection_id");
--> statement-breakpoint
ALTER TABLE "email_connections" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "brand_outreach_mailboxes" ENABLE ROW LEVEL SECURITY;
