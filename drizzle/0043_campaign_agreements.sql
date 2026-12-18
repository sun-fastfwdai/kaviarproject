ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "agreements" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "campaign_agreement_signatures" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "campaign_id" uuid NOT NULL,
  "creator_id" uuid NOT NULL,
  "name" text NOT NULL,
  "ip" text,
  "items" jsonb NOT NULL,
  "signed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "campaign_agreement_signatures" ADD CONSTRAINT "campaign_agreement_signatures_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "campaign_agreement_signatures" ADD CONSTRAINT "campaign_agreement_signatures_creator_id_creators_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."creators"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "campaign_agreement_signatures_one" ON "campaign_agreement_signatures" USING btree ("campaign_id","creator_id");
--> statement-breakpoint
ALTER TABLE "campaign_agreement_signatures" ENABLE ROW LEVEL SECURITY;
