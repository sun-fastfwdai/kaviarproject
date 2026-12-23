import "server-only";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { db, schema } from "../db";
import { canSee, type Member } from "../auth";
import { pickBrand } from "./store-brand-rules";

/** The brand a store installed from Shopify's side belongs to, among the brands this person may see. Null: none is certain. */
export async function brandOfStore(member: Member | null, site: string, shop: string): Promise<string | null> {
  if (!member) return null;
  const B = schema.brands, C = schema.connections;
  const rows = await db
    .select({ id: B.id, website: B.website, store: C.externalId, storeStatus: C.status })
    .from(B)
    .leftJoin(C, and(eq(C.brandId, B.id), eq(C.provider, "shopify")))
    .where(and(isNull(B.deletedAt), isNotNull(B.website)));
  return pickBrand(rows.filter((r) => canSee(member, r.id)), site, shop);
}
