import "server-only";
import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { slugify } from "../format";
import type { Item } from "./linesheet";
import type { ProductSheet } from "../db/schema";

function sheetOf(i: SaveItem): ProductSheet | null {
  const s: ProductSheet = {};
  const put = (k: keyof ProductSheet, v?: string | null) => { if (v?.trim()) s[k] = v.trim(); };
  put("brand", i.brandName); put("department", i.department); put("subcategory", i.subcategory); put("size", i.size); put("scent", i.scent);
  put("keyIngredients", i.keyIngredients); put("ingredients", i.ingredients); put("howTo", i.howTo); put("origin", i.origin);
  put("dimensions", i.dimensions); put("shipSpeed", i.shipSpeed); put("images", i.images);
  if (i.casePack != null) s.casePack = String(i.casePack);
  if (i.moq != null) s.moq = String(i.moq);
  if (i.leadTime != null) s.leadTime = String(i.leadTime);
  return Object.keys(s).length ? s : null;
}

const BP = schema.brandProducts;
export type SaveItem = Item & { variantId?: number | null };
export type Source = "line sheet" | "website" | "typed";

// One row per SKU; a sheet without SKUs (like odiD's) is keyed by barcode, then by name and variant.
export const keyOf = (i: { sku: string | null; barcode: string | null; name: string; variant: string | null }) =>
  i.sku?.trim() ? i.sku.trim().toLowerCase() : i.barcode?.trim() ? `b:${i.barcode.trim()}` : `n:${slugify(`${i.name} ${i.variant ?? ""}`).slice(0, 120)}`;

/**
 * Saves the brand's products, one row per SKU. A new line sheet replaces the last one; a value the sheet leaves empty keeps the old one.
 * Rows are matched to Shopify variants by SKU, and a cost fills the variant's cost when Shopify has none — so profit counts it.
 */
export async function saveItems(brandId: string, memberId: string, list: SaveItem[], source: Source, file: string | null): Promise<number> {
  const byKey = new Map<string, SaveItem>();
  for (const i of list) byKey.set(keyOf(i), i);
  const keys = [...byKey.keys()];
  if (!keys.length) return 0;
  const old = await db.select({ key: BP.key, cost: BP.cost }).from(BP).where(and(eq(BP.brandId, brandId), inArray(BP.key, keys)));
  const rows = [...byKey].map(([key, i]) => ({
    brandId, key, sku: i.sku?.trim() || null, name: i.name.trim(), variant: i.variant, barcode: i.barcode, image: i.image ?? null, cost: i.cost, wholesale: i.wholesale,
    retail: i.retail, stock: i.stock, description: i.description ?? null, category: i.category ?? null, casePack: i.casePack ?? null, moq: i.moq ?? null,
    leadTimeDays: i.leadTime ?? null, shipFrom: i.shipFrom ?? null, weightG: i.weight ?? null,
    sheet: sheetOf(i),
    variantId: i.variantId ?? null, source, file, updatedBy: memberId, updatedAt: new Date(),
  }));
  const keep = (c: string) => sql.raw(`coalesce(excluded."${c}", "brand_products"."${c}")`);
  for (let n = 0; n < rows.length; n += 200) {
    await db.insert(BP).values(rows.slice(n, n + 200)).onConflictDoUpdate({
      target: [BP.brandId, BP.key],
      set: { sku: keep("sku"), name: sql.raw(`excluded."name"`), variant: keep("variant"), barcode: keep("barcode"), image: keep("image"), cost: keep("cost"), wholesale: keep("wholesale"),
        retail: keep("retail"), stock: keep("stock"), description: keep("description"), category: keep("category"), casePack: keep("case_pack"), moq: keep("moq"),
        leadTimeDays: keep("lead_time_days"), shipFrom: keep("ship_from"), weightG: keep("weight_g"),
        sheet: sql`coalesce("brand_products"."sheet", '{}'::jsonb) || coalesce(excluded."sheet", '{}'::jsonb)`,
        variantId: keep("variant_id"), source: sql.raw(`excluded."source"`), file: keep("file"),
        updatedBy: sql.raw(`excluded."updated_by"`), updatedAt: sql`now()` },
    });
  }
  if (source === "line sheet") await db.delete(BP).where(and(eq(BP.brandId, brandId), eq(BP.source, "line sheet"), notInArray(BP.key, keys)));
  await matchVariants(brandId);
  await db.execute(sql`
    update shop_variants v set unit_cost = bp.cost
    from brand_products bp left join jsonb_to_recordset(${JSON.stringify(old)}::jsonb) as o(key text, cost numeric) on o.key = bp.key
    where bp.brand_id = ${brandId} and v.brand_id = ${brandId} and v.id = bp.variant_id and bp.cost > 0
      and bp.key in (select jsonb_array_elements_text(${JSON.stringify(keys)}::jsonb))
      and (v.unit_cost is null or v.unit_cost <= 0 or v.unit_cost = o.cost)`);
  return rows.length;
}

/** Replaces this brand's Online Retail linesheet. Does not touch the Shopify catalog or brand_products. */
export async function saveOnlineRetailLinesheet(brandId: string, memberId: string, list: SaveItem[], file: string | null): Promise<number> {
  const RP = schema.onlineRetailProducts;
  const byKey = new Map<string, { item: SaveItem; position: number }>();
  list.forEach((item, position) => { const key = keyOf(item); if (!byKey.has(key)) byKey.set(key, { item, position }); });
  await db.delete(RP).where(eq(RP.brandId, brandId));
  const rows = [...byKey.entries()].map(([key, { item: i, position }]) => ({
    brandId, position, key, name: i.name.trim() || i.sku || "Product", sku: i.sku?.trim() || null, barcode: i.barcode, image: i.image ?? null,
    description: i.description ?? null, category: i.category ?? null, wholesale: i.wholesale, retail: i.retail, weightG: i.weight ?? null,
    sheet: sheetOf(i), file, updatedBy: memberId, updatedAt: new Date(),
  }));
  if (!rows.length) return 0;
  for (let n = 0; n < rows.length; n += 200) await db.insert(RP).values(rows.slice(n, n + 200));
  return rows.length;
}

/** After a Shopify sync: link products to new variants, and give variants with no cost the brand's own. */
export async function applyCosts(brandId: string) {
  await matchVariants(brandId);
  await db.execute(sql`
    update shop_variants v set unit_cost = bp.cost from brand_products bp
    where bp.brand_id = ${brandId} and v.brand_id = ${brandId} and v.id = bp.variant_id and bp.cost > 0 and (v.unit_cost is null or v.unit_cost <= 0)`);
}

/** Links each product to the Shopify variant with the same SKU. Also run after a Shopify sync brings new variants. */
export async function matchVariants(brandId: string) {
  await db.execute(sql`
    update brand_products bp set variant_id = v.id from shop_variants v
    where bp.brand_id = ${brandId} and v.brand_id = ${brandId} and coalesce(v.sku, '') <> '' and bp.variant_id is distinct from v.id
      and (lower(trim(v.sku)) = bp.key or (bp.barcode is not null and trim(v.sku) = bp.barcode))`);
}

export type ProductRow = { key: string; image: string | null; name: string; variant: string | null; sku: string | null; cost: number | null; wholesale: number | null; retail: number | null; stock: number | null; source: string };
/**
 * Every product the brand sells, in one list: its live Shopify products (price, stock, cost — the brand's own cost where Shopify has none,
 * and the wholesale price from its line sheet), then the products from a line sheet or website that aren't in Shopify.
 */
export async function listProducts(brandId: string): Promise<ProductRow[]> {
  return (await db.execute(sql`
    select * from (
      select 'v:' || v.id as key, coalesce(p.image_url, bp.image) as image, p.title as name, nullif(v.title, 'Default Title') as variant, nullif(v.sku, '') as sku,
        coalesce(nullif(v.unit_cost, 0), bp.cost)::float8 as cost, bp.wholesale::float8 as wholesale, v.price::float8 as retail, v.inventory_quantity as stock, 'Shopify' as source
      from shop_variants v join shop_products p on p.brand_id = v.brand_id and p.id = v.product_id
        left join brand_products bp on bp.brand_id = v.brand_id and bp.variant_id = v.id
      where v.brand_id = ${brandId} and p.status = 'ACTIVE'
      union all
      select 'p:' || bp.id, bp.image, bp.name, bp.variant, bp.sku, bp.cost::float8, bp.wholesale::float8, bp.retail::float8, bp.stock,
        case bp.source when 'line sheet' then 'Line sheet' when 'website' then 'Website' else 'Added' end
      from brand_products bp where bp.brand_id = ${brandId} and bp.variant_id is null
    ) x order by name, variant nulls first limit 2000`)).rows as ProductRow[];
}

export type Sheet = { file: string | null; at: string; by: string | null; rows: number } | null;
/** The last line sheet: its file, when and by whom. */
export async function lastSheet(brandId: string): Promise<Sheet> {
  const [r] = (await db.execute(sql`
    select bp.file, max(bp.updated_at) as at, count(*)::int as rows, (array_agg(m.name order by bp.updated_at desc))[1] as by
    from brand_products bp left join members m on m.id = bp.updated_by
    where bp.brand_id = ${brandId} and bp.source = 'line sheet' group by bp.file order by max(bp.updated_at) desc limit 1`)).rows as { file: string | null; at: Date | string; rows: number; by: string | null }[];
  return r ? { file: r.file, at: new Date(r.at).toISOString(), by: r.by, rows: r.rows } : null;
}

export type NoCost = { ref: string; product: string; variant: string | null; sku: string | null; price: number | null };
/** What still has no cost: Shopify variants of live products when the store is connected, else the brand's own list. */
export async function missingCosts(brandId: string, shopify: boolean): Promise<NoCost[]> {
  if (shopify) return (await db.execute(sql`
    select 'v:' || v.id as ref, p.title as product, nullif(v.title, 'Default Title') as variant, nullif(v.sku, '') as sku, v.price::float8 as price
    from shop_variants v join shop_products p on p.brand_id = v.brand_id and p.id = v.product_id
    where v.brand_id = ${brandId} and p.status = 'ACTIVE' and (v.unit_cost is null or v.unit_cost <= 0)
    order by p.title, v.title limit 300`)).rows as NoCost[];
  return (await db.execute(sql`
    select 'p:' || id as ref, name as product, variant, sku, coalesce(retail, wholesale)::float8 as price
    from brand_products where brand_id = ${brandId} and (cost is null or cost <= 0) order by name, variant limit 300`)).rows as NoCost[];
}

/** Costs typed by the brand: for Shopify variants ("v:id") or rows of its own list ("p:uuid"). */
export async function saveCosts(brandId: string, memberId: string, costs: { ref: string; cost: number }[]): Promise<number> {
  const own = costs.filter((c) => c.ref.startsWith("p:")).map((c) => ({ id: c.ref.slice(2), cost: c.cost })).filter((c) => /^[0-9a-f-]{36}$/i.test(c.id));
  for (const c of own) await db.update(BP).set({ cost: c.cost, updatedBy: memberId, updatedAt: new Date() }).where(and(eq(BP.brandId, brandId), eq(BP.id, c.id)));
  const vc = costs.filter((c) => c.ref.startsWith("v:")).map((c) => ({ id: Number(c.ref.slice(2)), cost: c.cost })).filter((c) => Number.isSafeInteger(c.id));
  if (!vc.length) return own.length;
  const vs = await db.select({ id: schema.shopVariants.id, sku: schema.shopVariants.sku, title: schema.shopVariants.title, price: schema.shopVariants.price, product: schema.shopProducts.title })
    .from(schema.shopVariants).innerJoin(schema.shopProducts, and(eq(schema.shopProducts.brandId, schema.shopVariants.brandId), eq(schema.shopProducts.id, schema.shopVariants.productId)))
    .where(and(eq(schema.shopVariants.brandId, brandId), inArray(schema.shopVariants.id, vc.map((c) => c.id))));
  const items: SaveItem[] = vs.map((v) => ({
    sku: v.sku?.trim() || `v${v.id}`, name: v.product, variant: v.title && v.title !== "Default Title" ? v.title : null, barcode: null,
    cost: vc.find((c) => c.id === v.id)!.cost, wholesale: null, retail: v.price, stock: null, variantId: v.id,
  }));
  return own.length + await saveItems(brandId, memberId, items, "typed", null);
}

export type ProductEdit = { name: string; variant: string; sku: string; cost: number | null; wholesale: number | null; retail: number | null; stock: number | null };
/**
 * One product changed by the brand. Its own rows ("p:uuid") change in full; a Shopify product ("v:id") keeps Shopify's name, price and
 * stock, and takes the brand's cost and wholesale price.
 */
export async function editProduct(brandId: string, memberId: string, ref: string, v: ProductEdit): Promise<boolean> {
  if (ref.startsWith("p:")) {
    const id = ref.slice(2);
    if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
    const r = await db.update(BP).set({ name: v.name, variant: v.variant || null, sku: v.sku || null, cost: v.cost, wholesale: v.wholesale, retail: v.retail, stock: v.stock, updatedBy: memberId, updatedAt: new Date() })
      .where(and(eq(BP.brandId, brandId), eq(BP.id, id))).returning({ id: BP.id });
    await matchVariants(brandId);
    return r.length > 0;
  }
  const vid = Number(ref.slice(2));
  if (!ref.startsWith("v:") || !Number.isSafeInteger(vid)) return false;
  const [x] = await db.select({ id: schema.shopVariants.id, sku: schema.shopVariants.sku, title: schema.shopVariants.title, price: schema.shopVariants.price, product: schema.shopProducts.title })
    .from(schema.shopVariants).innerJoin(schema.shopProducts, and(eq(schema.shopProducts.brandId, schema.shopVariants.brandId), eq(schema.shopProducts.id, schema.shopVariants.productId)))
    .where(and(eq(schema.shopVariants.brandId, brandId), eq(schema.shopVariants.id, vid)));
  if (!x) return false;
  await saveItems(brandId, memberId, [{ sku: x.sku?.trim() || `v${x.id}`, name: x.product, variant: x.title && x.title !== "Default Title" ? x.title : null, barcode: null, cost: v.cost, wholesale: v.wholesale, retail: x.price, stock: null, variantId: x.id }], "typed", null);
  if (v.cost != null) await db.update(schema.shopVariants).set({ unitCost: v.cost }).where(and(eq(schema.shopVariants.brandId, brandId), eq(schema.shopVariants.id, vid)));
  return true;
}

/** The picture of one of the brand's own products. */
export async function setProductImage(brandId: string, ref: string, image: string): Promise<boolean> {
  const id = ref.slice(2);
  if (!ref.startsWith("p:") || !/^[0-9a-f-]{36}$/i.test(id)) return false;
  return (await db.update(BP).set({ image }).where(and(eq(BP.brandId, brandId), eq(BP.id, id))).returning({ id: BP.id })).length > 0;
}

/** Removes one of the brand's own products (Shopify products stay in Shopify). */
export async function removeProduct(brandId: string, ref: string): Promise<boolean> {
  const id = ref.slice(2);
  if (!ref.startsWith("p:") || !/^[0-9a-f-]{36}$/i.test(id)) return false;
  return (await db.delete(BP).where(and(eq(BP.brandId, brandId), eq(BP.id, id))).returning({ id: BP.id })).length > 0;
}
