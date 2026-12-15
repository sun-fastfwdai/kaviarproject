-- Row-level security with no policies, like every other table: Supabase's REST API can't read or write these.
-- The app connects as the owner and isn't affected. 0027 made these tables without it.
ALTER TABLE "influencers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tiktok_kalodata_creators" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "campaigns" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "campaign_briefs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "campaign_forms" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "campaign_influencers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "campaign_influencer_deals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "shipments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "content_posts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "creator_scores" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "creator_payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "creator_contracts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "creator_subscriptions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "campaign_form_submissions" ENABLE ROW LEVEL SECURITY;
