-- 0034_google_login again, each step guarded. A database that had already run a later-stamped migration never ran it;
-- one that did run it changes nothing here.
ALTER TABLE "members" ADD COLUMN IF NOT EXISTS "google_sub" text;
--> statement-breakpoint
ALTER TABLE "members" ALTER COLUMN "password_hash" DROP NOT NULL;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'members_google_sub_unique' AND conrelid = 'public.members'::regclass) THEN
    ALTER TABLE "members" ADD CONSTRAINT "members_google_sub_unique" UNIQUE("google_sub");
  END IF;
END $$;
