CREATE TABLE "brand_products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" uuid NOT NULL,
	"key" text NOT NULL,
	"sku" text,
	"name" text NOT NULL,
	"variant" text,
	"barcode" text,
	"cost" numeric(14, 2),
	"wholesale" numeric(14, 2),
	"retail" numeric(14, 2),
	"stock" integer,
	"variant_id" bigint,
	"source" text NOT NULL,
	"file" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brands" ADD COLUMN "portal" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "brand_products" ADD CONSTRAINT "brand_products_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_products" ADD CONSTRAINT "brand_products_updated_by_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "brand_products_key" ON "brand_products" USING btree ("brand_id","key");--> statement-breakpoint
ALTER TABLE "brand_products" ENABLE ROW LEVEL SECURITY;