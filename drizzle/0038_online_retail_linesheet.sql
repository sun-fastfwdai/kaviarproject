CREATE TABLE "online_retail_products" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "brand_id" uuid NOT NULL,
  "position" integer DEFAULT 0 NOT NULL,
  "key" text NOT NULL,
  "name" text NOT NULL,
  "sku" text,
  "barcode" text,
  "image" text,
  "description" text,
  "category" text,
  "wholesale" numeric(14, 2),
  "retail" numeric(14, 2),
  "weight_g" integer,
  "sheet" jsonb,
  "file" text,
  "updated_by" uuid,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "online_retail_products" ADD CONSTRAINT "online_retail_products_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "online_retail_products" ADD CONSTRAINT "online_retail_products_updated_by_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "online_retail_products_key" ON "online_retail_products" USING btree ("brand_id","key");
