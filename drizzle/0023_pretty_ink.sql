ALTER TABLE "shop_orders" ADD COLUMN "tax" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN "shipping_charged" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN "fees" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN "cogs" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN "shipping_cost" numeric(14, 2);
