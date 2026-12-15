CREATE TABLE "gateway_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "session_key" text NOT NULL,
  "session_id" text NOT NULL,
  "platform" text DEFAULT 'slack' NOT NULL,
  "chat_type" text NOT NULL,
  "chat_id" text NOT NULL,
  "thread_id" text,
  "user_id" text,
  "campaign_id" uuid,
  "status" text DEFAULT 'active' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "gateway_sessions_session_key_unique" UNIQUE("session_key")
);
--> statement-breakpoint
ALTER TABLE "gateway_sessions" ADD CONSTRAINT "gateway_sessions_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "gateway_sessions_session" ON "gateway_sessions" USING btree ("session_id");
--> statement-breakpoint
CREATE INDEX "gateway_sessions_campaign" ON "gateway_sessions" USING btree ("campaign_id");
--> statement-breakpoint
CREATE INDEX "gateway_sessions_status" ON "gateway_sessions" USING btree ("status");
--> statement-breakpoint
CREATE TABLE "gateway_messages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "session_id" text NOT NULL,
  "role" text NOT NULL,
  "content" text NOT NULL,
  "slack_message_ts" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "gateway_messages_session" ON "gateway_messages" USING btree ("session_id");
--> statement-breakpoint
CREATE INDEX "gateway_messages_created" ON "gateway_messages" USING btree ("created_at");
--> statement-breakpoint
CREATE TABLE "gateway_memory" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "session_key" text NOT NULL,
  "namespace" text NOT NULL,
  "key" text NOT NULL,
  "value" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "gateway_memory_key" ON "gateway_memory" USING btree ("session_key","namespace","key");
--> statement-breakpoint
CREATE INDEX "gateway_memory_session" ON "gateway_memory" USING btree ("session_key","namespace");
--> statement-breakpoint
ALTER TABLE "gateway_sessions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "gateway_messages" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "gateway_memory" ENABLE ROW LEVEL SECURITY;
