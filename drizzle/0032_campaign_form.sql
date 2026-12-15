CREATE TABLE "form_views" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "kind" text DEFAULT 'shared' NOT NULL,
  "token" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "form_views_token" ON "form_views" USING btree ("token");
--> statement-breakpoint
ALTER TABLE "form_views" ENABLE ROW LEVEL SECURITY;
