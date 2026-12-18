ALTER TABLE "members" ADD COLUMN IF NOT EXISTS "approved_at" timestamptz;
--> statement-breakpoint
UPDATE "members" SET "approved_at" = "created_at" WHERE "approved_at" IS NULL;
--> statement-breakpoint
ALTER TABLE "creators" ADD COLUMN IF NOT EXISTS "approved_at" timestamptz;
--> statement-breakpoint
UPDATE "creators" SET "approved_at" = COALESCE("invited_at", "created_at") WHERE "approved_at" IS NULL;
