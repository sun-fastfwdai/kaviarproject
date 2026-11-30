import Link from "next/link";
import { ago, money, num, pct } from "@/lib/format";
import { Icon } from "@/components/icon";
import type { ProfitSummary } from "@/lib/queries/profit";
import type { ShopReports } from "@/lib/shopify/reports";

/** The store's admin, for "add the cost in Shopify" links. */
export const adminOf = (shop: string | null) => (shop ? `https://admin.shopify.com/store/${shop.replace(".myshopify.com", "")}` : null);
export const allowReports = (slug: string, shop: string | null) => (shop ? `/api/shopify/install?brand=${slug}&shop=${encodeURIComponent(shop)}&reports=1` : null);

/** Where Shopify's reports stand, in one line with its one action. */
export function ReportsLine({ r, allow }: { r: ShopReports; allow: string | null }) {
  if (!r.allowed) return allow ? <a className="btn sm" href={allow} title="Shipping labels, cost at the time of sale, each product page's funnel and return reasons come from Shopify's reports"><Icon name="chart-bar" size={12} />Allow Shopify reports</a> : null;
  if (!r.state) return <span className="xs i3 row g6"><Icon name="clock" size={12} />Reading Shopify’s reports on the next sync</span>;
  if (!r.state.ok) return <span className="xs c-amber row g6" title="Kaviar asks again every 6 hours"><Icon name="warning" size={12} />{r.state.error ?? "Shopify’s reports aren’t available yet"}</span>;
  return <span className="xs i3 row g6"><Icon name="check-circle" size={12} color="var(--green)" />Shopify’s reports · {ago(new Date(r.state.at))}</span>;
}

/** Net sales → product cost → payment fees → shipping → profit, each with how much of it Shopify knows. */
export function MoneyWent({ p, cur, span, r, allow, missing, admin, variantsHref }: {
  p: ProfitSummary; cur: string; span: string; r: ShopReports; allow: string | null;
  missing: { product: string; variant: string | null; productId: number; units: number }[]; admin: string | null; variantsHref: string;
}) {
  if (!p.orders) return null;
  const margin = p.costed && p.costedNet > 0 ? p.profit / p.costedNet : null;
  const part = (label: string, value: string, sub: React.ReactNode, tone?: "plus" | "minus" | "total") => (
    <div className="col g2" style={{ flex: "1 1 150px", minWidth: 0, padding: "2px 0" }}>
      <span className="xs i3">{label}</span>
      <span className={`h3 ${tone === "total" && p.costed ? (p.profit >= 0 ? "c-green" : "c-red") : "i1"}`} style={{ fontVariantNumeric: "tabular-nums" }}>{value}</span>
      <span className="xs i3 ell">{sub}</span>
    </div>
  );
  const shipKnown = p.withShipping > 0;
  return (
    <div className="card col g12" style={{ padding: "14px 16px" }}>
      <div className="row between g12" style={{ flexWrap: "wrap" }}>
        <span className="h3">Where the money went · {span}</span>
        <ReportsLine r={r} allow={allow} />
      </div>
      <div className="row g16" style={{ flexWrap: "wrap", alignItems: "flex-start" }}>
        {part("Net sales", money(p.net, cur), `${num(p.orders)} orders · after refunds and tax`, "plus")}
        {part("Product cost", p.costed ? `− ${money(p.productCost, cur)}` : "—", p.costed === p.orders ? (p.fromReports ? "at the time of sale" : "from costs in Shopify") : `${num(p.costed)} of ${num(p.orders)} orders`, "minus")}
        {part("Payment fees", p.withFees ? `− ${money(p.fees, cur)}` : "—", p.withFees ? `Shopify Payments · ${num(p.withFees)} orders` : "No Shopify Payments fees", "minus")}
        {part("Shipping labels", shipKnown ? `− ${money(p.shipping, cur)}` : "—", shipKnown ? `${num(p.withShipping)} orders` : r.allowed ? "From Shopify’s reports" : "Needs Shopify’s reports", "minus")}
        {part("Profit", p.costed ? money(p.profit, cur) : "—",
          !p.costed ? "Needs product costs in Shopify"
            : `${margin != null ? `${pct(margin)} of net sales` : ""}${p.costed < p.orders ? ` · on ${num(p.costed)} of ${num(p.orders)} orders` : ""}${!shipKnown ? " · before shipping labels" : ""}`, "total")}
      </div>
      {p.costed < p.orders && missing.length > 0 && (
        <div className="row g8" style={{ padding: "8px 10px", borderRadius: 10, background: "var(--amber-bg, #FBF3E6)", flexWrap: "wrap" }}>
          <Icon name="warning" size={13} color="#B7791F" />
          <span className="xs" style={{ color: "#7A5414" }}>{num(missing.length)} product{missing.length === 1 ? "" : "s"} sold without a cost in Shopify — profit leaves {missing.length === 1 ? "it" : "them"} out:</span>
          {missing.slice(0, 4).map((m) => admin
            ? <a key={`${m.productId}${m.variant}`} className="lnk xs w5" style={{ color: "#7A5414" }} href={`${admin}/products/${m.productId}`} target="_blank" rel="noreferrer">{m.product}{m.variant && m.variant !== "Default Title" ? ` · ${m.variant}` : ""} ↗</a>
            : <span key={`${m.productId}${m.variant}`} className="xs w5" style={{ color: "#7A5414" }}>{m.product}</span>)}
          <span className="fill" />
          <Link className="lnk xs" style={{ color: "#7A5414" }} href={variantsHref}>See all costs</Link>
        </div>
      )}
    </div>
  );
}

/** A product page's funnel: visits that landed on it → orders, and its conversion. */
export function PageFunnel({ f }: { f: { sessions: number; carts: number; checkouts: number; orders: number } | null }) {
  if (!f || !f.sessions) return <span className="xs i3">—</span>;
  return (
    <span className="col" style={{ alignItems: "flex-end", lineHeight: 1.25 }} title={`${num(f.sessions)} visits landed here → ${num(f.carts)} added to cart → ${num(f.checkouts)} reached checkout → ${num(f.orders)} ordered`}>
      <span className="sm i1">{pct(f.orders / f.sessions)}</span>
      <span className="xs i3">{num(f.sessions)} → {num(f.carts)} → {num(f.orders)}</span>
    </span>
  );
}
