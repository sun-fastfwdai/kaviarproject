-- Row-level security with no policies, like every other table: Supabase's REST API can't read or write these.
-- The app connects as the owner and isn't affected. Missed when the tables were made (0020, 0026).
ALTER TABLE "member_brands" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "creators" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "creator_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "creator_boards" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "creator_ads" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "creator_briefs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "creator_sends" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "creator_uploads" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "creator_emails" ENABLE ROW LEVEL SECURITY;
