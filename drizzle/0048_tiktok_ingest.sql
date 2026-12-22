CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tiktok_accounts" (
  username text NOT NULL,
  name text DEFAULT ''::text NOT NULL,
  bio text DEFAULT ''::text NOT NULL,
  email text,
  followers integer DEFAULT 0 NOT NULL,
  following integer,
  hearts bigint DEFAULT 0 NOT NULL,
  videos integer DEFAULT 0 NOT NULL,
  diggs bigint DEFAULT 0 NOT NULL,
  friends integer DEFAULT 0 NOT NULL,
  verified boolean DEFAULT false NOT NULL,
  tt_seller boolean DEFAULT false NOT NULL,
  private boolean DEFAULT false NOT NULL,
  sec_uid text,
  is_ugc boolean DEFAULT false NOT NULL,
  is_beauty boolean DEFAULT false NOT NULL,
  city text,
  metro text,
  topics jsonb DEFAULT '[]'::jsonb NOT NULL,
  found_via_seed text,
  found_via_page integer,
  expanded_at timestamp with time zone,
  first_seen_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  avatar_url text,
  bio_link text,
  hearts_per_video double precision,
  engagement_rate double precision,
  bio_enriched_at timestamp with time zone,
  region text,
  is_beauty_business boolean DEFAULT false NOT NULL,
  shop_gmv_amount numeric(14,2),
  shop_gmv_currency text,
  shop_gmv_range text,
  shop_gmv_region text,
  shop_gmv_checked_at timestamp(3) without time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tiktok_crawl_runs" (
  id text NOT NULL,
  goal text DEFAULT ''::text NOT NULL,
  max_requests integer DEFAULT 0 NOT NULL,
  requests_used integer DEFAULT 0 NOT NULL,
  seeds_expanded integer DEFAULT 0 NOT NULL,
  status text DEFAULT 'running'::text NOT NULL,
  exit_reason text,
  note text,
  started_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tiktok_follow_edges" (
  seed text NOT NULL,
  followed text NOT NULL,
  page_index integer DEFAULT 0 NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tiktok_kalodata_creator_categories" (
  creator_id text NOT NULL,
  category_id text NOT NULL,
  category_name text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tiktok_kalodata_creator_forecasts" (
  creator_id text NOT NULL,
  model_version text NOT NULL,
  revenue numeric(14,2),
  revenue_bucket text NOT NULL,
  followers integer,
  revenue_growth_rate numeric(12,4),
  level integer NOT NULL,
  reply_pi numeric(8,6) NOT NULL,
  weibull_k numeric(8,4) NOT NULL,
  weibull_lambda_days numeric(8,4) NOT NULL,
  reply_1d numeric(8,6) NOT NULL,
  reply_7d numeric(8,6) NOT NULL,
  reply_28d numeric(8,6) NOT NULL,
  flat_fee_expected numeric(12,2),
  flat_fee_basis text DEFAULT ''::text NOT NULL,
  post_probability numeric(8,6),
  expected_views numeric(14,2),
  expected_gmv numeric(14,2),
  expected_cost numeric(12,2),
  computed_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  flat_fee_p25 numeric(12,2),
  flat_fee_p75 numeric(12,2),
  ad_spend_per_gmv numeric(8,4)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tiktok_kalodata_creator_products" (
  creator_id text NOT NULL,
  product_id text NOT NULL,
  product_name text DEFAULT ''::text NOT NULL,
  revenue numeric(14,2),
  sales_volume bigint,
  unit_price numeric(12,2),
  commission_rate numeric(8,4),
  revenue_growth_rate numeric(12,4),
  video_revenue numeric(14,2),
  live_revenue numeric(14,2),
  showcase_revenue numeric(14,2),
  launch_date text DEFAULT ''::text NOT NULL,
  seller_id text DEFAULT ''::text NOT NULL,
  rank jsonb,
  pulled_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  seller_name text DEFAULT ''::text NOT NULL,
  sku_count integer,
  pri_category text DEFAULT ''::text NOT NULL,
  sec_category text DEFAULT ''::text NOT NULL,
  ter_category text DEFAULT ''::text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tiktok_kalodata_creators" (
  creator_id text NOT NULL,
  username text NOT NULL,
  nickname text DEFAULT ''::text NOT NULL,
  followers integer,
  revenue numeric(14,2),
  revenue_growth_rate numeric(12,4),
  content_views bigint,
  sales_volume bigint,
  video_revenue numeric(14,2),
  live_revenue numeric(14,2),
  level integer DEFAULT 0 NOT NULL,
  source_range text NOT NULL,
  first_range text NOT NULL,
  last_range text NOT NULL,
  pulled_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  updated_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  email text,
  rank jsonb,
  region text DEFAULT 'US'::text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tiktok_kalodata_list_pages" (
  date_range text NOT NULL,
  last_page integer DEFAULT 0 NOT NULL,
  done boolean DEFAULT false NOT NULL,
  updated_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tiktok_kalodata_product_pulls" (
  creator_id text NOT NULL,
  username text DEFAULT ''::text NOT NULL,
  product_count integer DEFAULT 0 NOT NULL,
  pulled_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tiktok_kalodata_stats" (
  creator_id text NOT NULL,
  category_id text NOT NULL,
  date_range text DEFAULT 'last30Day'::text NOT NULL,
  username text NOT NULL,
  category_query text DEFAULT ''::text NOT NULL,
  level integer DEFAULT 0 NOT NULL,
  followers_band text DEFAULT ''::text NOT NULL,
  currency text DEFAULT 'USD'::text NOT NULL,
  revenue numeric(14,2),
  revenue_growth_rate numeric(12,4),
  content_views bigint,
  sales_volume bigint,
  video_revenue numeric(14,2),
  live_revenue numeric(14,2),
  pulled_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tiktok_kalodata_video_enrich" (
  video_id text NOT NULL,
  creator_id text NOT NULL,
  handle text DEFAULT ''::text NOT NULL,
  level integer NOT NULL,
  revenue numeric(14,2) NOT NULL,
  rank integer NOT NULL,
  views bigint,
  title text DEFAULT ''::text NOT NULL,
  publish_date text DEFAULT ''::text NOT NULL,
  built_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tiktok_kalodata_video_ones" (
  video_id text NOT NULL,
  creator_id text NOT NULL,
  product_id text DEFAULT ''::text NOT NULL,
  found boolean DEFAULT false NOT NULL,
  caption text DEFAULT ''::text NOT NULL,
  posted_at timestamp(3) without time zone,
  duration_ms integer,
  play_count bigint,
  digg_count bigint,
  comment_count bigint,
  share_count bigint,
  collect_count bigint,
  product_title text DEFAULT ''::text NOT NULL,
  seller_id text DEFAULT ''::text NOT NULL,
  category_names text DEFAULT ''::text NOT NULL,
  category_ids text DEFAULT ''::text NOT NULL,
  price numeric(12,2),
  market_price numeric(12,2),
  currency text DEFAULT ''::text NOT NULL,
  review_num integer,
  product_status integer,
  pulled_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  parse_version integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tiktok_kalodata_video_products" (
  creator_id text NOT NULL,
  video_id text NOT NULL,
  product_id text NOT NULL,
  title text DEFAULT ''::text NOT NULL,
  seller_id text DEFAULT ''::text NOT NULL,
  category_names text DEFAULT ''::text NOT NULL,
  category_ids text DEFAULT ''::text NOT NULL,
  price numeric(12,2),
  currency text DEFAULT ''::text NOT NULL,
  pulled_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tiktok_kalodata_video_pulls" (
  creator_id text NOT NULL,
  username text NOT NULL,
  level integer NOT NULL,
  video_count integer DEFAULT 0 NOT NULL,
  pulled_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  product_pages integer,
  product_pulled_at timestamp(3) without time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tiktok_kalodata_videos" (
  creator_id text NOT NULL,
  video_id text NOT NULL,
  handle text DEFAULT ''::text NOT NULL,
  title text DEFAULT ''::text NOT NULL,
  revenue numeric(14,2),
  views bigint,
  revenue_growth_rate numeric(12,4),
  digg_count bigint,
  comment_count bigint,
  share_count bigint,
  ad integer,
  ad_revenue_ratio numeric(12,4),
  ad_view_ratio numeric(12,4),
  ads_roas numeric(12,4),
  ai_video integer,
  creator_debut text DEFAULT ''::text NOT NULL,
  publish_date text DEFAULT ''::text NOT NULL,
  rank jsonb,
  pulled_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tiktok_page_stats" (
  seed text NOT NULL,
  page_index integer NOT NULL,
  run_id text,
  n integer DEFAULT 0 NOT NULL,
  new_unique integer DEFAULT 0 NOT NULL,
  ugc integer DEFAULT 0 NOT NULL,
  beauty integer DEFAULT 0 NOT NULL,
  email integer DEFAULT 0 NOT NULL,
  metro integer DEFAULT 0 NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  target integer,
  target_email integer,
  new_target integer,
  us integer
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tiktok_seeds" (
  username text NOT NULL,
  status text DEFAULT 'in_progress'::text NOT NULL,
  page_id text,
  pages_done integer DEFAULT 0 NOT NULL,
  accounts_seen integer DEFAULT 0 NOT NULL,
  accounts_new integer DEFAULT 0 NOT NULL,
  run_id text,
  note text,
  started_at timestamp with time zone DEFAULT now() NOT NULL,
  expanded_at timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tiktok_shop_products" (
  product_id text NOT NULL,
  region text DEFAULT 'US'::text NOT NULL,
  found boolean DEFAULT false NOT NULL,
  title text DEFAULT ''::text NOT NULL,
  seller_id text DEFAULT ''::text NOT NULL,
  shop_name text DEFAULT ''::text NOT NULL,
  price numeric(12,2),
  original_price numeric(12,2),
  discount_rate numeric(6,4),
  currency text DEFAULT ''::text NOT NULL,
  sold_count bigint,
  review_count bigint,
  product_rating numeric(4,2),
  shop_rating numeric(4,2),
  shop_sold_count bigint,
  shop_product_count integer,
  shop_followers bigint,
  stock bigint,
  sku_count integer,
  min_sku_price numeric(12,2),
  max_sku_price numeric(12,2),
  category_names text DEFAULT ''::text NOT NULL,
  category_ids text DEFAULT ''::text NOT NULL,
  detail jsonb,
  pulled_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tiktok_tikhub_profiles" (
  creator_id text NOT NULL,
  username text NOT NULL,
  nickname text DEFAULT ''::text NOT NULL,
  email text DEFAULT ''::text NOT NULL,
  bio text DEFAULT ''::text NOT NULL,
  bio_link text DEFAULT ''::text NOT NULL,
  followers integer,
  following_count integer,
  hearts bigint,
  video_count integer,
  verified boolean DEFAULT false NOT NULL,
  private boolean DEFAULT false NOT NULL,
  tt_seller boolean DEFAULT false NOT NULL,
  sec_uid text DEFAULT ''::text NOT NULL,
  region text DEFAULT ''::text NOT NULL,
  pulled_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tiktok_tikhub_sample" (
  creator_id text NOT NULL,
  username text NOT NULL,
  level integer NOT NULL,
  videos_done boolean DEFAULT false NOT NULL,
  profile_done boolean DEFAULT false NOT NULL,
  created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  older_done boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tiktok_tikhub_videos" (
  creator_id text NOT NULL,
  video_id text NOT NULL,
  username text NOT NULL,
  posted_at timestamp(3) without time zone,
  duration_sec numeric(10,3),
  caption text DEFAULT ''::text NOT NULL,
  play_count bigint,
  digg_count bigint,
  comment_count bigint,
  share_count bigint,
  collect_count bigint,
  is_shoppable boolean DEFAULT false NOT NULL,
  product_ids text DEFAULT ''::text NOT NULL,
  product_titles text DEFAULT ''::text NOT NULL,
  categories text DEFAULT ''::text NOT NULL,
  seller_ids text DEFAULT ''::text NOT NULL,
  price numeric(12,2),
  currency text DEFAULT ''::text NOT NULL,
  pulled_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tiktok_accounts" ADD CONSTRAINT "tiktok_accounts_pkey" PRIMARY KEY (username);
EXCEPTION
  WHEN duplicate_object THEN null;
  WHEN invalid_table_definition THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tiktok_crawl_runs" ADD CONSTRAINT "tiktok_crawl_runs_pkey" PRIMARY KEY (id);
EXCEPTION
  WHEN duplicate_object THEN null;
  WHEN invalid_table_definition THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tiktok_follow_edges" ADD CONSTRAINT "tiktok_follow_edges_pkey" PRIMARY KEY (seed, followed);
EXCEPTION
  WHEN duplicate_object THEN null;
  WHEN invalid_table_definition THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tiktok_kalodata_creator_categories" ADD CONSTRAINT "tiktok_kalodata_creator_categories_pkey" PRIMARY KEY (creator_id, category_id);
EXCEPTION
  WHEN duplicate_object THEN null;
  WHEN invalid_table_definition THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tiktok_kalodata_creator_forecasts" ADD CONSTRAINT "tiktok_kalodata_creator_forecasts_pkey" PRIMARY KEY (creator_id);
EXCEPTION
  WHEN duplicate_object THEN null;
  WHEN invalid_table_definition THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tiktok_kalodata_creator_products" ADD CONSTRAINT "tiktok_kalodata_creator_products_pkey" PRIMARY KEY (creator_id, product_id);
EXCEPTION
  WHEN duplicate_object THEN null;
  WHEN invalid_table_definition THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tiktok_kalodata_creators" ADD CONSTRAINT "tiktok_kalodata_creators_pkey" PRIMARY KEY (creator_id);
EXCEPTION
  WHEN duplicate_object THEN null;
  WHEN invalid_table_definition THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tiktok_kalodata_list_pages" ADD CONSTRAINT "tiktok_kalodata_list_pages_pkey" PRIMARY KEY (date_range);
EXCEPTION
  WHEN duplicate_object THEN null;
  WHEN invalid_table_definition THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tiktok_kalodata_product_pulls" ADD CONSTRAINT "tiktok_kalodata_product_pulls_pkey" PRIMARY KEY (creator_id);
EXCEPTION
  WHEN duplicate_object THEN null;
  WHEN invalid_table_definition THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tiktok_kalodata_stats" ADD CONSTRAINT "tiktok_kalodata_stats_pkey" PRIMARY KEY (creator_id, category_id, date_range);
EXCEPTION
  WHEN duplicate_object THEN null;
  WHEN invalid_table_definition THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tiktok_kalodata_video_enrich" ADD CONSTRAINT "tiktok_kalodata_video_enrich_pkey" PRIMARY KEY (video_id);
EXCEPTION
  WHEN duplicate_object THEN null;
  WHEN invalid_table_definition THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tiktok_kalodata_video_ones" ADD CONSTRAINT "tiktok_kalodata_video_ones_pkey" PRIMARY KEY (video_id, product_id);
EXCEPTION
  WHEN duplicate_object THEN null;
  WHEN invalid_table_definition THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tiktok_kalodata_video_products" ADD CONSTRAINT "tiktok_kalodata_video_products_pkey" PRIMARY KEY (creator_id, video_id, product_id);
EXCEPTION
  WHEN duplicate_object THEN null;
  WHEN invalid_table_definition THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tiktok_kalodata_video_pulls" ADD CONSTRAINT "tiktok_kalodata_video_pulls_pkey" PRIMARY KEY (creator_id);
EXCEPTION
  WHEN duplicate_object THEN null;
  WHEN invalid_table_definition THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tiktok_kalodata_videos" ADD CONSTRAINT "tiktok_kalodata_videos_pkey" PRIMARY KEY (creator_id, video_id);
EXCEPTION
  WHEN duplicate_object THEN null;
  WHEN invalid_table_definition THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tiktok_page_stats" ADD CONSTRAINT "tiktok_page_stats_pkey" PRIMARY KEY (seed, page_index);
EXCEPTION
  WHEN duplicate_object THEN null;
  WHEN invalid_table_definition THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tiktok_seeds" ADD CONSTRAINT "tiktok_seeds_pkey" PRIMARY KEY (username);
EXCEPTION
  WHEN duplicate_object THEN null;
  WHEN invalid_table_definition THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tiktok_shop_products" ADD CONSTRAINT "tiktok_shop_products_pkey" PRIMARY KEY (product_id);
EXCEPTION
  WHEN duplicate_object THEN null;
  WHEN invalid_table_definition THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tiktok_tikhub_profiles" ADD CONSTRAINT "tiktok_tikhub_profiles_pkey" PRIMARY KEY (creator_id);
EXCEPTION
  WHEN duplicate_object THEN null;
  WHEN invalid_table_definition THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tiktok_tikhub_sample" ADD CONSTRAINT "tiktok_tikhub_sample_pkey" PRIMARY KEY (creator_id);
EXCEPTION
  WHEN duplicate_object THEN null;
  WHEN invalid_table_definition THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tiktok_tikhub_videos" ADD CONSTRAINT "tiktok_tikhub_videos_pkey" PRIMARY KEY (creator_id, video_id);
EXCEPTION
  WHEN duplicate_object THEN null;
  WHEN invalid_table_definition THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_accounts_bio_trgm_idx" ON "tiktok_accounts" USING gin (bio gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_accounts_campaign_idx" ON "tiktok_accounts" USING btree (is_ugc, is_beauty, followers) WHERE (private = false);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_accounts_candidate_idx" ON "tiktok_accounts" USING btree (expanded_at, metro, is_ugc, is_beauty);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_accounts_enrich_pending_idx" ON "tiktok_accounts" USING btree (bio_enriched_at, is_ugc, is_beauty) WHERE ((COALESCE(metro, ''::text) = ''::text) AND (bio_enriched_at IS NULL));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_follow_edges_followed_idx" ON "tiktok_follow_edges" USING btree (followed);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_kalodata_creator_categories_category_idx" ON "tiktok_kalodata_creator_categories" USING btree (category_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_kalodata_creator_forecasts_bucket_idx" ON "tiktok_kalodata_creator_forecasts" USING btree (revenue_bucket);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_kalodata_creator_forecasts_reply_7d_idx" ON "tiktok_kalodata_creator_forecasts" USING btree (reply_7d);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_kalodata_creator_products_product_idx" ON "tiktok_kalodata_creator_products" USING btree (product_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_kalodata_creators_level_idx" ON "tiktok_kalodata_creators" USING btree (level);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_kalodata_creators_username_idx" ON "tiktok_kalodata_creators" USING btree (username);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_kalodata_stats_username_idx" ON "tiktok_kalodata_stats" USING btree (username);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_kalodata_video_enrich_creator_idx" ON "tiktok_kalodata_video_enrich" USING btree (creator_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_kalodata_video_enrich_level_idx" ON "tiktok_kalodata_video_enrich" USING btree (level);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_kalodata_video_ones_creator_idx" ON "tiktok_kalodata_video_ones" USING btree (creator_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_kalodata_video_ones_parse_version_idx" ON "tiktok_kalodata_video_ones" USING btree (parse_version);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_kalodata_video_ones_product_idx" ON "tiktok_kalodata_video_ones" USING btree (product_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_kalodata_video_products_creator_idx" ON "tiktok_kalodata_video_products" USING btree (creator_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_kalodata_video_products_video_idx" ON "tiktok_kalodata_video_products" USING btree (video_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_kalodata_video_pulls_level_idx" ON "tiktok_kalodata_video_pulls" USING btree (level);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_kalodata_videos_creator_idx" ON "tiktok_kalodata_videos" USING btree (creator_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_page_stats_page_idx" ON "tiktok_page_stats" USING btree (page_index);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_seeds_status_idx" ON "tiktok_seeds" USING btree (status);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_shop_products_seller_idx" ON "tiktok_shop_products" USING btree (seller_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_tikhub_profiles_username_idx" ON "tiktok_tikhub_profiles" USING btree (username);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_tikhub_sample_level_idx" ON "tiktok_tikhub_sample" USING btree (level);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tiktok_tikhub_videos_username_idx" ON "tiktok_tikhub_videos" USING btree (username);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tiktok_kalodata_creator_forecasts" ADD CONSTRAINT "tiktok_kalodata_creator_forecasts_creator_id_fkey" FOREIGN KEY (creator_id) REFERENCES "public"."tiktok_kalodata_creators"(creator_id) ON UPDATE CASCADE ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tiktok_kalodata_stats" ADD CONSTRAINT "tiktok_kalodata_stats_username_fkey" FOREIGN KEY (username) REFERENCES "public"."tiktok_accounts"(username) ON UPDATE CASCADE ON DELETE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
ALTER TABLE "tiktok_accounts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tiktok_crawl_runs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tiktok_follow_edges" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tiktok_kalodata_creator_categories" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tiktok_kalodata_creator_forecasts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tiktok_kalodata_creator_products" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tiktok_kalodata_list_pages" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tiktok_kalodata_product_pulls" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tiktok_kalodata_stats" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tiktok_kalodata_video_enrich" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tiktok_kalodata_video_ones" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tiktok_kalodata_video_products" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tiktok_kalodata_video_pulls" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tiktok_kalodata_videos" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tiktok_page_stats" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tiktok_seeds" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tiktok_shop_products" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tiktok_tikhub_profiles" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tiktok_tikhub_sample" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tiktok_tikhub_videos" ENABLE ROW LEVEL SECURITY;
