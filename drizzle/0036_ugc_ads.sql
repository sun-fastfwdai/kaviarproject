-- 0032_shipping_agreement_ads sits behind a timestamp that already ran, so drizzle never applied it.
-- A database that already has these columns and the table changes nothing here.
ALTER TABLE "creator_sends" ADD COLUMN IF NOT EXISTS "shipping" jsonb;
--> statement-breakpoint
ALTER TABLE "creator_sends" ADD COLUMN IF NOT EXISTS "agreement" jsonb;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ugc_ads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" uuid NOT NULL,
	"brief_id" uuid NOT NULL,
	"upload_id" uuid,
	"name" text NOT NULL,
	"mime" text NOT NULL,
	"size" bigint NOT NULL,
	"stored" text,
	"data" "bytea",
	"published_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ugc_ads_brand_id_brands_id_fk') THEN
    ALTER TABLE "ugc_ads" ADD CONSTRAINT "ugc_ads_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ugc_ads_brief_id_creator_briefs_id_fk') THEN
    ALTER TABLE "ugc_ads" ADD CONSTRAINT "ugc_ads_brief_id_creator_briefs_id_fk" FOREIGN KEY ("brief_id") REFERENCES "public"."creator_briefs"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ugc_ads_upload_id_creator_uploads_id_fk') THEN
    ALTER TABLE "ugc_ads" ADD CONSTRAINT "ugc_ads_upload_id_creator_uploads_id_fk" FOREIGN KEY ("upload_id") REFERENCES "public"."creator_uploads"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ugc_ads_created_by_members_id_fk') THEN
    ALTER TABLE "ugc_ads" ADD CONSTRAINT "ugc_ads_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ugc_ads_brief" ON "ugc_ads" USING btree ("brief_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ugc_ads_brand" ON "ugc_ads" USING btree ("brand_id","published_at");
--> statement-breakpoint
ALTER TABLE "ugc_ads" ENABLE ROW LEVEL SECURITY;
