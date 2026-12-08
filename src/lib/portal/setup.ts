import "server-only";
import { sql } from "drizzle-orm";
import { db } from "../db";
import type { Brand } from "../queries/brands";
import { platformOf } from "./socials";

export type StepKey = "products" | "costs" | "voice" | "materials" | "socials" | "goals";
export type Step = { key: StepKey; title: string; done: boolean; status: string };
export type Counts = {
  shopify: boolean; shopProducts: number; shopVariants: number; shopWithCost: number;
  sheet: number; sheetWithCost: number; logos: number; books: number; photos: number; videos: number; logo: string | null; logoFrom: string | null; photosFromSite: number;
};

/** What the brand has given Kaviar so far — every setup tick comes from these numbers, never from a box someone ticked. */
export async function counts(brandId: string): Promise<Counts> {
  const [r] = (await db.execute(sql`
    select
      exists(select 1 from connections where brand_id = ${brandId} and provider = 'shopify' and status = 'connected') as shopify,
      (select count(*) from shop_products where brand_id = ${brandId} and status = 'ACTIVE')::int as "shopProducts",
      (select count(*) from shop_variants v join shop_products p on p.brand_id = v.brand_id and p.id = v.product_id where v.brand_id = ${brandId} and p.status = 'ACTIVE')::int as "shopVariants",
      (select count(*) from shop_variants v join shop_products p on p.brand_id = v.brand_id and p.id = v.product_id where v.brand_id = ${brandId} and p.status = 'ACTIVE' and v.unit_cost > 0)::int as "shopWithCost",
      (select count(*) from brand_products where brand_id = ${brandId})::int as sheet,
      (select count(*) from brand_products where brand_id = ${brandId} and cost > 0)::int as "sheetWithCost",
      (select count(*) from brand_assets a where a.brand_id = ${brandId} and ${OWN} and a.kind = 'logo')::int as logos,
      (select count(*) from brand_assets a where a.brand_id = ${brandId} and ${OWN} and a.kind in ('guidelines', 'deck'))::int as books,
      (select count(*) from brand_assets a where a.brand_id = ${brandId} and ${OWN} and a.kind = 'imagery')::int as photos,
      (select count(*) from brand_assets a where a.brand_id = ${brandId} and ${OWN} and a.kind = 'video')::int as videos,
      (select count(*) from brand_assets a where a.brand_id = ${brandId} and ${OWN} and a.kind = 'imagery' and a.meta->>'from' = 'website')::int as "photosFromSite",
      (select a.id::text from brand_assets a where a.brand_id = ${brandId} and ${OWN} and a.kind = 'logo' order by a.created_at desc limit 1) as logo,
      (select a.meta->>'from' from brand_assets a where a.brand_id = ${brandId} and ${OWN} and a.kind = 'logo' order by a.created_at desc limit 1) as "logoFrom"`)).rows as Counts[];
  return r;
}
/** The brand's own files: not made by Kaviar's AI and not a finished ad. */
const OWN = sql`coalesce(a.meta->>'ai', 'false') <> 'true' and a.meta->>'finished' is null and a.meta->>'source' is null`;

const n = (v: number, one: string, many = `${one}s`) => `${v.toLocaleString("en-US")} ${v === 1 ? one : many}`;

export function steps(brand: Brand, c: Counts): Step[] {
  const goals = brand.portal?.goals, socials = brand.portal?.socials ?? [], tone = brand.onboarding?.profile?.tone?.value;
  const total = c.shopify && c.shopVariants ? c.shopVariants : c.sheet;
  const withCost = c.shopify && c.shopVariants ? c.shopWithCost : c.sheetWithCost;
  const cur = (v: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: brand.currency || "USD", maximumFractionDigits: 0 }).format(v);
  const files = [c.logos ? "Logo" : null, c.books ? n(c.books, "brand book") : null, c.photos ? n(c.photos, "photo") : null, c.videos ? n(c.videos, "video") : null].filter(Boolean);
  return [
    { key: "products", title: "Your products", done: c.shopProducts > 0 || c.sheet > 0,
      status: [c.shopProducts ? `${n(c.shopProducts, "product")} · Shopify` : null, c.sheet ? n(c.sheet, "SKU") : null].filter(Boolean).join(" · ") || "Shopify, line sheet or website" },
    { key: "costs", title: "Product costs", done: total > 0 && withCost >= total, status: total ? `${withCost} of ${total} have a cost` : "After your products" },
    { key: "voice", title: "Brand voice", done: Boolean(tone), status: tone || "Tone, audience, positioning" },
    { key: "materials", title: "Brand materials", done: c.logos > 0 && c.books + c.photos > 0, status: files.join(" · ") || "Logo, brand book, photos" },
    { key: "socials", title: "Socials", done: socials.length > 0,
      status: socials.length ? socials.map((x) => platformOf(x.platform).name).filter((v, i, all) => all.indexOf(v) === i).join(" · ") : "Instagram, TikTok, YouTube…" },
    { key: "goals", title: "Goals", done: Boolean(goals && (goals.revenue || goals.budget)),
      status: goals && (goals.revenue || goals.budget) ? [goals.revenue ? `${cur(goals.revenue)} a month` : null, goals.budget ? `${cur(goals.budget)} for ads` : null].filter(Boolean).join(" · ") : "Monthly sales and ad budget" },
  ];
}

export type Day = { sales: number; orders: number; spend: number; adSales: number };
/** This month and last, day by day (index 0 is the 1st), from the store's own orders and Meta's spend. Only when Shopify is connected. */
export type Month = { name: string; lastName: string; today: number; days: number; now: Day[]; last: Day[]; meta: boolean } | null;

export async function thisMonth(brandId: string, tz: string, shopify: boolean, meta: boolean): Promise<Month> {
  if (!shopify) return null;
  const from = sql`((date_trunc('month', now() at time zone ${tz}) - interval '1 month') at time zone ${tz})`;
  const [[t], orders, ads] = await Promise.all([
    db.execute(sql`select (now() at time zone ${tz})::date::text as today`).then((r) => r.rows as { today: string }[]),
    db.execute(sql`
      select (o.created_at at time zone ${tz})::date::text as d, sum(o.total)::float8 as sales, count(*)::int as orders from shop_orders o
      where o.brand_id = ${brandId} and not o.test and o.cancelled_at is null and o.created_at >= ${from} group by 1`).then((r) => r.rows as { d: string; sales: number; orders: number }[]),
    meta ? db.execute(sql`
      select date::text as d, sum(spend)::float8 as spend, sum(purchase_value)::float8 as value from meta_insights_daily
      where brand_id = ${brandId} and date >= (date_trunc('month', now() at time zone ${tz}) - interval '1 month')::date group by 1`).then((r) => r.rows as { d: string; spend: number; value: number }[]) : [],
  ]);
  const [y, m, today] = t.today.split("-").map(Number);
  const ly = m === 1 ? y - 1 : y, lm = m === 1 ? 12 : m - 1;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate(), lastDays = new Date(Date.UTC(ly, lm, 0)).getUTCDate();
  const empty = (n: number) => Array.from({ length: n }, () => ({ sales: 0, orders: 0, spend: 0, adSales: 0 }));
  const now = empty(today), last = empty(lastDays);
  const slot = (d: string) => {
    const [dy, dm, dd] = d.split("-").map(Number);
    return dy === y && dm === m ? now[dd - 1] : dy === ly && dm === lm ? last[dd - 1] : undefined;
  };
  for (const o of orders) { const s = slot(o.d); if (s) { s.sales += o.sales; s.orders += o.orders; } }
  for (const a of ads) { const s = slot(a.d); if (s) { s.spend += a.spend; s.adSales += a.value; } }
  const name = (yy: number, mm: number) => new Date(Date.UTC(yy, mm - 1, 1)).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
  return { name: name(y, m), lastName: name(ly, lm), today, days, now, last, meta };
}
