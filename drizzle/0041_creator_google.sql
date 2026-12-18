ALTER TABLE "creators" ADD COLUMN "google_sub" text;
--> statement-breakpoint
ALTER TABLE "creators" ADD CONSTRAINT "creators_google_sub_unique" UNIQUE("google_sub");
