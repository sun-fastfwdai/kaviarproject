import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { read, write } from "../seo/run";
import { shopifyGraphql } from "./client";

/**
 * Shopify's own reports (ShopifyQL), read when the brand allows them: what each order really cost (cost of goods at the time of sale and
 * shipping labels), the funnel of every landing page — a product page's visits, carts, checkouts and orders — and why things come back.
 * Shopify asks for the `read_reports` permission and approves the app's access to protected customer data first; until then every
 * read fails and the reason is kept, so the screen can say what is missing. Nothing here may break the hourly sync.
 */
export const REPORTS_SCOPE = "read_reports";
export const FUNNEL_KEY = "shop-funnel", RETURNS_KEY = "shop-returns";
const EVERY_MS = 6 * 3600_000;

export type ReportsState = { at: string; ok: boolean; error?: string };
export type FunnelRow = { path: string; sessions: number; carts: number; checkouts: number; orders: number };
export type Funnel = { at: string; days: number; total: FunnelRow | null; pages: FunnelRow[] };
export type ReturnRow = { product: string; reason: string; qty: number };
export type Returns = { at: string; days: number; rows: ReturnRow[] };

type Table = { columns: { name: string }[]; rows: (Record<string, unknown> | unknown[])[] };
type QlOut = { shopifyqlQuery: { tableData: Table | null; parseErrors: string[] | null } | null };

/** One ShopifyQL query → rows keyed by column name (Shopify returns objects; older shapes returned arrays). */
export async function shopifyql(connectionId: string, q: string): Promise<Record<string, unknown>[]> {
  const d = await shopifyGraphql<QlOut>(connectionId, `query($q: String!) { shopifyqlQuery(query: $q) { tableData { columns { name } rows } parseErrors } }`, { q });
  const r = d.shopifyqlQuery;
  if (r?.parseErrors?.length) throw new Error(`ShopifyQL: ${r.parseErrors.join("; ").slice(0, 300)}`);
  const t = r?.tableData;
  if (!t) return [];
  const names = t.columns.map((c) => c.name);
  return t.rows.map((row) => (Array.isArray(row) ? Object.fromEntries(names.map((n, i) => [n, row[i]])) : row));
}

const n = (v: unknown) => { const x = typeof v === "number" ? v : Number(String(v ?? "").replace(/[^0-9.-]/g, "")); return Number.isFinite(x) ? x : 0; };
const orderNum = (v: unknown) => { const m = /(\d{6,})\s*$/.exec(String(v ?? "")); return m ? Number(m[1]) : null; };
const funnelOf = (r: Record<string, unknown>, path: string): FunnelRow => ({
  path, sessions: n(r.sessions), carts: n(r.sessions_with_cart_additions), checkouts: n(r.sessions_that_reached_checkout), orders: n(r.sessions_that_completed_checkout),
});

/** Plain words for what Shopify said, kept for the screen. */
export function reportsProblem(msg: string): string {
  if (/access denied|required access|protected customer data|level 2|not approved|ACCESS_DENIED/i.test(msg)) return "Shopify hasn’t approved Kaviar for its reports yet";
  if (/read_reports/i.test(msg)) return "Shopify’s reports permission isn’t allowed yet";
  return msg.slice(0, 160);
}

/**
 * Read the three reports, at most every six hours, when the store granted `read_reports`. Each part is saved on its own, so one
 * report Shopify refuses doesn't lose the others. Returns how many order costs were filled in.
 */
export async function syncReports(conn: typeof schema.connections.$inferSelect, force = false): Promise<number> {
  if (!conn.scopes.includes(REPORTS_SCOPE)) return 0;
  const prev = (conn.details as { reports?: ReportsState }).reports;
  if (!force && prev && Date.now() - Date.parse(prev.at) < EVERY_MS) return 0;
  const brandId = conn.brandId, at = new Date().toISOString();
  const errors: string[] = [];
  let costed = 0;

  // 1 · What each order cost: cost of goods at the time of sale (a $0 means no cost was entered — kept as unknown) and shipping labels.
  try {
    const rows = await shopifyql(conn.id, "FROM profitability SHOW average_cost_of_goods_sold, average_store_shipping_costs GROUP BY order_id SINCE -365d UNTIL today LIMIT 5000");
    const vals = rows.map((r) => ({ id: orderNum(r.order_id), cogs: r.average_cost_of_goods_sold, ship: r.average_store_shipping_costs })).filter((r) => r.id != null);
    for (let i = 0; i < vals.length; i += 500) {
      const part = vals.slice(i, i + 500);
      await db.execute(sql`update shop_orders o set cogs = v.cogs, shipping_cost = v.ship
        from (values ${sql.join(part.map((v) => sql`(${v.id}::bigint, ${v.cogs == null || !n(v.cogs) ? null : n(v.cogs)}::numeric, ${v.ship == null ? null : n(v.ship)}::numeric)`), sql`, `)}) as v(id, cogs, ship)
        where o.brand_id = ${brandId} and o.id = v.id`);
      costed += part.length;
    }
  } catch (e) { errors.push((e as Error).message); }

  // 2 · The funnel of every landing page over 30 days, and the store's in total.
  try {
    const [pages, total] = await Promise.all([
      shopifyql(conn.id, "FROM sessions SHOW sessions, sessions_with_cart_additions, sessions_that_reached_checkout, sessions_that_completed_checkout GROUP BY landing_page_path SINCE -30d UNTIL today ORDER BY sessions DESC LIMIT 300"),
      shopifyql(conn.id, "FROM sessions SHOW sessions, sessions_with_cart_additions, sessions_that_reached_checkout, sessions_that_completed_checkout SINCE -30d UNTIL today"),
    ]);
    const body: Funnel = { at, days: 30, total: total[0] ? funnelOf(total[0], "") : null, pages: pages.map((r) => funnelOf(r, String(r.landing_page_path ?? ""))).filter((p) => p.path) };
    await write(brandId, FUNNEL_KEY, body);
  } catch (e) { errors.push((e as Error).message); }

  // 3 · Why things come back, by product, over 90 days.
  try {
    const rows = await shopifyql(conn.id, "FROM returns SHOW returned_quantity GROUP BY product_title_at_time_of_sale, return_line_item_reason SINCE -90d UNTIL today ORDER BY returned_quantity DESC LIMIT 300");
    const body: Returns = { at, days: 90, rows: rows.map((r) => ({ product: String(r.product_title_at_time_of_sale ?? ""), reason: String(r.return_line_item_reason ?? "Unknown"), qty: n(r.returned_quantity) })).filter((r) => r.product && r.qty > 0) };
    await write(brandId, RETURNS_KEY, body);
  } catch (e) { errors.push((e as Error).message); }

  if (errors.length) console.warn("shopify reports", conn.externalId, errors.map((m) => m.slice(0, 200)));
  // All three refused is "not allowed yet"; some refused is a partial read, still marked ok so the screen shows what came.
  const state: ReportsState = errors.length === 3 ? { at, ok: false, error: reportsProblem(errors[0]) } : { at, ok: true, ...(errors.length ? { error: reportsProblem(errors[0]) } : {}) };
  await db.update(schema.connections).set({ details: sql`${schema.connections.details} || ${JSON.stringify({ reports: state })}::jsonb` })
    .where(and(eq(schema.connections.id, conn.id), eq(schema.connections.brandId, brandId)));
  return costed;
}

/** What the screens show: the saved funnel and return reasons, and whether reports are allowed and working. */
export async function shopReports(brandId: string) {
  const [[c], funnel, returns] = await Promise.all([
    db.select({ scopes: schema.connections.scopes, details: schema.connections.details, shop: schema.connections.externalId }).from(schema.connections)
      .where(and(eq(schema.connections.brandId, brandId), eq(schema.connections.provider, "shopify"))).limit(1),
    read<Funnel>(brandId, FUNNEL_KEY), read<Returns>(brandId, RETURNS_KEY),
  ]);
  const state = (c?.details as { reports?: ReportsState } | undefined)?.reports ?? null;
  return { allowed: Boolean(c?.scopes.includes(REPORTS_SCOPE)), shop: c?.shop ?? null, state, funnel: funnel?.at ? funnel : null, returns: returns?.at ? returns : null };
}
export type ShopReports = Awaited<ReturnType<typeof shopReports>>;
