import "server-only";
import { asc, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import type { Dropship } from "../db/schema";
import type { DropshipProduct } from "./dropship";

const BP = schema.brandProducts;

export async function dropshipProducts(brandId: string): Promise<DropshipProduct[]> {
  const rows = await db.select({
    id: BP.id, name: BP.name, sku: BP.sku, image: BP.image, barcode: BP.barcode, description: BP.description, category: BP.category,
    weight: BP.weightG, wholesale: BP.wholesale, retail: BP.retail, casePack: BP.casePack, moq: BP.moq, leadTime: BP.leadTimeDays, sheet: BP.sheet,
  }).from(BP).where(eq(BP.brandId, brandId)).orderBy(asc(BP.name)).limit(200);
  return rows;
}

/** Replaces only the dropship key, leaving the rest of the portal JSON alone. */
export async function writeDropship(brandId: string, drop: Dropship | null) {
  const portal = drop
    ? sql`coalesce(${schema.brands.portal}, '{}'::jsonb) || ${JSON.stringify({ dropship: drop })}::jsonb`
    : sql`coalesce(${schema.brands.portal}, '{}'::jsonb) - 'dropship'`;
  await db.update(schema.brands).set({ portal }).where(eq(schema.brands.id, brandId));
}
