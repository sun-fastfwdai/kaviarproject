CREATE TABLE IF NOT EXISTS "creator_catalog_publish" (
  "table_name" text PRIMARY KEY NOT NULL,
  "watermark" timestamp with time zone,
  "published_at" timestamp with time zone DEFAULT now() NOT NULL
);
