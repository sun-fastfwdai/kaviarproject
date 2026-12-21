CREATE TABLE IF NOT EXISTS "agent_ticks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "campaign_id" uuid NOT NULL,
  "trigger" text NOT NULL,
  "note" text,
  "status" text DEFAULT 'queued' NOT NULL,
  "detail" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "agent_ticks" ADD CONSTRAINT "agent_ticks_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_ticks_status" ON "agent_ticks" USING btree ("status","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_ticks_campaign" ON "agent_ticks" USING btree ("campaign_id","trigger","status");
