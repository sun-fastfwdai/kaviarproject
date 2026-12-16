CREATE TABLE "online_retail_retailers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "brand_id" uuid NOT NULL,
  "name" text NOT NULL,
  "category" text,
  "channel" text DEFAULT 'online' NOT NULL,
  "market" text,
  "review_time" text,
  "status" text DEFAULT 'available' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "online_retail_orders" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "brand_id" uuid NOT NULL,
  "retailer_id" uuid,
  "number" text NOT NULL,
  "ordered_at" timestamp with time zone NOT NULL,
  "units" integer NOT NULL,
  "total" numeric(14, 2) NOT NULL,
  "status" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "online_retail_invoices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "brand_id" uuid NOT NULL,
  "channel" text DEFAULT 'online' NOT NULL,
  "description" text NOT NULL,
  "amount" numeric(14, 2) NOT NULL,
  "status" text NOT NULL,
  "issued_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "online_retail_retailers" ADD CONSTRAINT "online_retail_retailers_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "online_retail_orders" ADD CONSTRAINT "online_retail_orders_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "online_retail_orders" ADD CONSTRAINT "online_retail_orders_retailer_id_online_retail_retailers_id_fk" FOREIGN KEY ("retailer_id") REFERENCES "public"."online_retail_retailers"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "online_retail_invoices" ADD CONSTRAINT "online_retail_invoices_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "online_retail_retailers_brand" ON "online_retail_retailers" USING btree ("brand_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "online_retail_orders_number" ON "online_retail_orders" USING btree ("brand_id","number");
--> statement-breakpoint
CREATE INDEX "online_retail_orders_brand" ON "online_retail_orders" USING btree ("brand_id","ordered_at");
--> statement-breakpoint
CREATE INDEX "online_retail_invoices_brand" ON "online_retail_invoices" USING btree ("brand_id","issued_at");
