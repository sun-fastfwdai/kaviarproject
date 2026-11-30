import "server-only";
import { sql } from "drizzle-orm";
import { one, rows, SALE, since } from "./common";

/**
 * Profit per order, from what Shopify knows:
 *   net sales     = what the customer paid, less refunds, less tax (tax refunded in proportion)
 *   product cost  = cost of goods at the time of sale from Shopify's reports, or else each line × the variant's cost in Shopify today
 *   payment fees  = Shopify Payments' fees on the order's transactions
 *   shipping cost = the shipping labels, from Shopify's reports
 * A part Shopify doesn't have is left out and counted, never guessed, so the screen can say what the profit leaves out.
 * A fully refunded order counts no product cost (the goods came back) but keeps its fees.
 */
const NET = sql`(o.total - o.refunded) * case when o.total > 0 then (o.total - coalesce(o.tax, 0)) / o.total else 0 end`;
const LINES = (brandId: string) => sql`
  select l.order_id, sum(l.quantity * v.unit_cost) as cost,
    bool_and(v.unit_cost is not null and v.unit_cost > 0) as complete
  from shop_order_lines l left join shop_variants v on v.brand_id = l.brand_id and v.id = l.variant_id
  where l.brand_id = ${brandId} group by l.order_id`;
// Shopify's reports say $0 for goods that never had a cost entered, so a zero there is "not entered", never "free".
const COST = sql`case when o.refunded >= o.total and o.total > 0 then 0 else coalesce(nullif(o.cogs, 0), lc.cost) end`;
const KNOWN = sql`(coalesce(o.cogs, 0) > 0 or coalesce(lc.complete, false) or (o.refunded >= o.total and o.total > 0))`;

export type ProfitSummary = {
  orders: number; net: number; productCost: number; costed: number; fees: number; withFees: number; shipping: number; withShipping: number;
  fromReports: number;
  /** Profit and net sales over the orders whose product cost is known — the only orders a profit can honestly be given for. */
  profit: number; costedNet: number;
};

/** The period's money in and where it went. `profit` = net − product cost − fees − shipping, on the orders with a known product cost. */
export async function profitSummary(brandId: string, tz: string, days: number): Promise<ProfitSummary> {
  return one<ProfitSummary>(sql`
    with lc as (${LINES(brandId)})
    select count(*)::int as "orders", coalesce(sum(${NET}), 0)::float8 as "net",
      coalesce(sum(${COST}), 0)::float8 as "productCost", (count(*) filter (where ${KNOWN}))::int as "costed",
      coalesce(sum(o.fees), 0)::float8 as "fees", count(o.fees)::int as "withFees",
      coalesce(sum(o.shipping_cost), 0)::float8 as "shipping", count(o.shipping_cost)::int as "withShipping",
      count(nullif(o.cogs, 0))::int as "fromReports",
      coalesce(sum(${NET}) filter (where ${KNOWN}), 0)::float8 as "costedNet",
      coalesce(sum(${NET} - ${COST} - coalesce(o.fees, 0) - coalesce(o.shipping_cost, 0)) filter (where ${KNOWN}), 0)::float8 as "profit"
    from shop_orders o left join lc on lc.order_id = o.id
    where o.brand_id = ${brandId} and ${SALE} and o.created_at >= ${since(tz, days)}`);
}

export type OrderProfit = { id: number; net: number; productCost: number | null; fees: number | null; shippingCost: number | null; profit: number | null };

/** The same, for the orders on one page of the list. Profit is null until the product cost is known. */
export async function orderProfits(brandId: string, ids: number[]): Promise<Map<number, OrderProfit>> {
  if (!ids.length) return new Map();
  const list = await rows<OrderProfit & { known: boolean }>(sql`
    with lc as (${LINES(brandId)})
    select o.id::float8 as "id", (${NET})::float8 as "net", (${COST})::float8 as "productCost", ${KNOWN} as "known",
      o.fees::float8 as "fees", o.shipping_cost::float8 as "shippingCost"
    from shop_orders o left join lc on lc.order_id = o.id
    where o.brand_id = ${brandId} and o.id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`);
  return new Map(list.map((r) => {
    const cost = r.known ? r.productCost : null;
    return [r.id, { id: r.id, net: r.net, productCost: cost, fees: r.fees, shippingCost: r.shippingCost, profit: cost == null ? null : r.net - cost - (r.fees ?? 0) - (r.shippingCost ?? 0) }];
  }));
}

export type ProductProfit = { productId: number; net: number; cost: number | null; fees: number; shipping: number; profit: number | null };

/**
 * Profit by product over the period: each line's share of its order's net sales, less its own cost, less its share of the order's fees
 * and shipping (split by the line's share of the order's line totals). Null profit when a line's cost is missing.
 */
export async function productProfits(brandId: string, tz: string, days: number): Promise<Map<number, ProductProfit>> {
  const list = await rows<ProductProfit & { known: boolean }>(sql`
    with l as (
      select l.product_id, l.order_id, l.quantity, coalesce(l.total, 0) as total, v.unit_cost,
        sum(coalesce(l.total, 0)) over (partition by l.order_id) as order_lines
      from shop_order_lines l left join shop_variants v on v.brand_id = l.brand_id and v.id = l.variant_id
      where l.brand_id = ${brandId} and l.product_id is not null
    ), x as (
      select l.product_id, case when l.order_lines > 0 then l.total / l.order_lines else 0 end as share, l.quantity, l.unit_cost, o.*
      from l join shop_orders o on o.brand_id = ${brandId} and o.id = l.order_id
      where ${SALE} and o.created_at >= ${since(tz, days)}
    )
    select product_id::float8 as "productId",
      coalesce(sum(share * (x.total - x.refunded) * case when x.total > 0 then (x.total - coalesce(x.tax, 0)) / x.total else 0 end), 0)::float8 as "net",
      coalesce(sum(case when x.refunded >= x.total and x.total > 0 then 0 else quantity * unit_cost end), 0)::float8 as "cost",
      bool_and(unit_cost is not null and unit_cost > 0) as "known",
      coalesce(sum(share * coalesce(x.fees, 0)), 0)::float8 as "fees",
      coalesce(sum(share * coalesce(x.shipping_cost, 0)), 0)::float8 as "shipping"
    from x group by product_id`);
  return new Map(list.map((r) => [r.productId, { productId: r.productId, net: r.net, cost: r.known ? r.cost : null, fees: r.fees, shipping: r.shipping, profit: r.known ? r.net - (r.cost ?? 0) - r.fees - r.shipping : null }]));
}

/** Variants sold in the period with no cost in Shopify — what keeps profit from being complete. */
export function uncosted(brandId: string, tz: string, days: number) {
  return rows<{ product: string; variant: string | null; productId: number; units: number }>(sql`
    select p.title as "product", v.title as "variant", p.id::float8 as "productId", sum(l.quantity)::int as "units"
    from shop_order_lines l
    join shop_orders o on o.brand_id = l.brand_id and o.id = l.order_id
    left join shop_variants v on v.brand_id = l.brand_id and v.id = l.variant_id
    left join shop_products p on p.brand_id = l.brand_id and p.id = l.product_id
    where l.brand_id = ${brandId} and ${SALE} and o.created_at >= ${since(tz, days)} and coalesce(o.cogs, 0) = 0
      and (v.unit_cost is null or v.unit_cost <= 0) and p.id is not null
    group by p.title, v.title, p.id order by sum(l.quantity) desc limit 12`);
}
