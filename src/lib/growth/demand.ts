import "server-only";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { SALE, since } from "../queries/common";
import { forecastDemand, type Fc } from "./forecast";

/**
 * Each product's sales forecast from its own orders over the last year: one series of daily units per product, from its first sale in
 * the year (at least 30 days back, so a product that just started selling isn't read off a few lucky days) to yesterday.
 */
export async function demand(brandId: string, tz: string, horizon = 30): Promise<Map<string, Fc>> {
  const res = await db.execute(sql`
    select l.product_id::text as "id", to_char((o.created_at at time zone ${tz})::date, 'YYYY-MM-DD') as "d", sum(l.quantity)::int as "u"
    from shop_order_lines l join shop_orders o on o.brand_id = l.brand_id and o.id = l.order_id
    where l.brand_id = ${brandId} and l.product_id is not null and ${SALE} and o.created_at >= ${since(tz, 366)}
      and (o.created_at at time zone ${tz})::date < (now() at time zone ${tz})::date
    group by 1, 2`);
  const today = new Date(`${new Date().toLocaleDateString("en-CA", { timeZone: tz })}T00:00:00Z`).getTime();
  const dayOf = (d: string) => Math.round((Date.parse(`${d}T00:00:00Z`) - today) / 86_400_000); // -1 = yesterday
  const by = new Map<string, Map<number, number>>();
  for (const r of res.rows as { id: string; d: string; u: number }[]) {
    const m = by.get(r.id) ?? new Map<number, number>();
    m.set(dayOf(r.d), (m.get(dayOf(r.d)) ?? 0) + r.u);
    by.set(r.id, m);
  }
  const out = new Map<string, Fc>();
  for (const [id, m] of by) {
    const first = Math.min(-30, ...m.keys());
    const y = Array.from({ length: -first }, (_, i) => m.get(first + i) ?? 0);
    out.set(id, forecastDemand(y, horizon));
  }
  return out;
}
