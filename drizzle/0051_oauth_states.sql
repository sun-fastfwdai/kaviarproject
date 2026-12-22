-- TikTok returns to the Partner Center redirect host, which may differ from the host that started Connect.
-- Keep the OAuth round-trip on the server so the callback can recover the brand without the start-host cookie.
CREATE TABLE IF NOT EXISTS "oauth_states" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "payload" jsonb NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_states_expires_idx" ON "oauth_states" ("expires_at");--> statement-breakpoint
ALTER TABLE "oauth_states" ENABLE ROW LEVEL SECURITY;
