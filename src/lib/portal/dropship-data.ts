import "server-only";
import { asc, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import type { Dropship } from "../db/schema";
import { num } from "./items";
import type { DropshipProduct } from "./dropship";
import { listProducts } from "./products";
import type { InventoryRow } from "../../components/dropship/retail-desk";
import type { InvoiceFigure, OrderFigure, RetailerFigure, RetailFigures } from "./retail-figures";
import { withRetailCatalog } from "./retail-catalog";

const RP = schema.onlineRetailProducts;

/** Products from the Online Retail linesheet only. The Shopify catalog is a different list. */
export async function dropshipProducts(brandId: string): Promise<DropshipProduct[]> {
  const rows = await db.select({
    id: RP.id, name: RP.name, sku: RP.sku, image: RP.image, barcode: RP.barcode, description: RP.description, category: RP.category,
    weight: RP.weightG, wholesale: RP.wholesale, retail: RP.retail, sheet: RP.sheet,
  }).from(RP).where(eq(RP.brandId, brandId)).orderBy(asc(RP.position), asc(RP.name)).limit(300);
  return rows.map((r) => ({ ...r, casePack: num(r.sheet?.casePack), moq: num(r.sheet?.moq), leadTime: num(r.sheet?.leadTime) }));
}

/** Whole-brand stock. A row is Online when that SKU or name is in the online retail catalog. */
export async function catalogInventory(brandId: string): Promise<InventoryRow[]> {
  const [catalog, online] = await Promise.all([listProducts(brandId), dropshipProducts(brandId)]);
  const onlineSku = new Set(online.flatMap((p) => (p.sku ? [p.sku.toLowerCase()] : [])));
  const onlineName = new Set(online.map((p) => p.name.toLowerCase()));
  const seen = new Set<string>();
  const rows: InventoryRow[] = catalog.map((p) => {
    const sku = p.sku?.toLowerCase() ?? "";
    const name = p.name.toLowerCase();
    if (sku) seen.add(sku);
    seen.add(name);
    const onRetail = (sku && onlineSku.has(sku)) || onlineName.has(name);
    return {
      id: p.key,
      name: p.variant ? `${p.name} · ${p.variant}` : p.name,
      sku: p.sku,
      image: p.image,
      available: p.stock == null ? "—" : String(p.stock),
      channel: onRetail ? "Online" : p.source === "Shopify" ? "Store" : "Catalog",
    };
  });
  for (const p of online) {
    const sku = p.sku?.toLowerCase() ?? "";
    if ((sku && seen.has(sku)) || seen.has(p.name.toLowerCase())) continue;
    rows.push({ id: p.id, name: p.name, sku: p.sku, image: p.image, available: "—", channel: "Online" });
  }
  return rows;
}

const asNum = (v: unknown) => Number(v) || 0;

/** Orders still being fulfilled. The sidebar badge is this count, and it is omitted at zero. */
export async function openOnlineOrderCount(brandId: string): Promise<number> {
  const [row] = (await db.execute<{ n: number }>(sql`
    select count(*)::int as n from online_retail_orders
    where brand_id = ${brandId} and status in ('processing', 'edi')`)).rows;
  return asNum(row?.n);
}

/** Every online-retail total for one brand. Retailers start from the wireframe catalog, then pick up this brand's own rows. */
export async function onlineRetailFigures(brandId: string): Promise<RetailFigures> {
  const RR = schema.onlineRetailRetailers;
  const OO = schema.onlineRetailOrders;
  const II = schema.onlineRetailInvoices;
  const [productCount, retailers, orders, invoices, totals, salesByRetailer, days] = await Promise.all([
    db.select({ n: sql<number>`count(*)::int` }).from(RP).where(eq(RP.brandId, brandId)),
    db.select().from(RR).where(eq(RR.brandId, brandId)).orderBy(asc(RR.name)),
    db.select().from(OO).where(eq(OO.brandId, brandId)).orderBy(desc(OO.orderedAt)).limit(100),
    db.select().from(II).where(eq(II.brandId, brandId)).orderBy(desc(II.issuedAt)).limit(50),
    db.execute<{ sales30: number; sales_prev: number; units30: number; units_prev: number; orders30: number; orders_prev: number; open_orders: number; awaiting: number }>(sql`
      select
        coalesce(sum(total) filter (where ordered_at >= now() - interval '30 days'), 0)::float8 as sales30,
        coalesce(sum(total) filter (where ordered_at < now() - interval '30 days' and ordered_at >= now() - interval '60 days'), 0)::float8 as sales_prev,
        coalesce(sum(units) filter (where ordered_at >= now() - interval '30 days'), 0)::int as units30,
        coalesce(sum(units) filter (where ordered_at < now() - interval '30 days' and ordered_at >= now() - interval '60 days'), 0)::int as units_prev,
        count(*) filter (where ordered_at >= now() - interval '30 days')::int as orders30,
        count(*) filter (where ordered_at < now() - interval '30 days' and ordered_at >= now() - interval '60 days')::int as orders_prev,
        count(*) filter (where status in ('processing', 'edi'))::int as open_orders,
        count(*) filter (where status = 'processing')::int as awaiting
      from online_retail_orders where brand_id = ${brandId}`),
    db.execute<{ id: string; sales: number }>(sql`
      select retailer_id as id, coalesce(sum(total), 0)::float8 as sales
      from online_retail_orders where brand_id = ${brandId} and retailer_id is not null
      group by retailer_id`),
    db.execute<{ total: number }>(sql`
      select coalesce(sum(o.total), 0)::float8 as total
      from generate_series((now() - interval '29 days')::date, now()::date, interval '1 day') d
      left join online_retail_orders o on o.brand_id = ${brandId} and o.ordered_at >= d and o.ordered_at < d + interval '1 day'
      group by d order by d`),
  ]);
  const sold = new Map(salesByRetailer.rows.map((r) => [r.id, asNum(r.sales)]));
  const names = new Map(retailers.map((r) => [r.id, r.name]));
  const t = totals.rows[0];
  const retailerRows: RetailerFigure[] = retailers.map((r) => ({
    id: r.id,
    name: r.name,
    website: null,
    category: r.category,
    channel: r.channel === "offline" ? "offline" : "online",
    market: r.market,
    review: r.reviewTime,
    sales: sold.get(r.id) ?? 0,
    status: r.status === "live" || r.status === "review" ? r.status : "available",
  }));
  const orderRows: OrderFigure[] = orders.map((o) => ({
    id: o.id,
    number: o.number,
    retailer: (o.retailerId && names.get(o.retailerId)) || "—",
    orderedAt: o.orderedAt.toISOString(),
    units: o.units,
    total: asNum(o.total),
    status: o.status === "edi" || o.status === "shipped" || o.status === "delivered" ? o.status : "processing",
  }));
  const invoiceRows: InvoiceFigure[] = invoices.map((i) => ({
    id: i.id,
    channel: i.channel === "store" ? "store" : "online",
    description: i.description,
    amount: asNum(i.amount),
    status: i.status === "paid" || i.status === "void" ? i.status : "open",
    issuedAt: i.issuedAt.toISOString(),
  }));
  return {
    products: asNum(productCount[0]?.n),
    sales30: asNum(t?.sales30),
    salesPrev: asNum(t?.sales_prev),
    units30: asNum(t?.units30),
    unitsPrev: asNum(t?.units_prev),
    orders30: asNum(t?.orders30),
    ordersPrev: asNum(t?.orders_prev),
    orderValue30: asNum(t?.sales30),
    openOrders: asNum(t?.open_orders),
    awaiting: asNum(t?.awaiting),
    retailers: withRetailCatalog(retailerRows),
    orders: orderRows,
    invoices: invoiceRows,
    days: days.rows.map((d) => ({ total: asNum(d.total) })),
  };
}

/** Replaces only the dropship key, leaving the rest of the portal JSON alone. */
export async function writeDropship(brandId: string, drop: Dropship | null) {
  const portal = drop
    ? sql`coalesce(${schema.brands.portal}, '{}'::jsonb) || ${JSON.stringify({ dropship: drop })}::jsonb`
    : sql`coalesce(${schema.brands.portal}, '{}'::jsonb) - 'dropship'`;
  await db.update(schema.brands).set({ portal }).where(eq(schema.brands.id, brandId));
}
