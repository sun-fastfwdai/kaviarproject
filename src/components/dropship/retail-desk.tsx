"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "../icon";
import type { InvoiceFigure, OrderFigure, RetailerFigure, RetailFigures } from "@/lib/portal/retail-figures";

/** Live workspace. Totals come from this brand's own rows. */

type Tone = "" | "green" | "amber" | "red" | "blue" | "purple" | "peach";

const TONE: Record<Tone, React.CSSProperties | undefined> = {
  "": undefined,
  green: undefined,
  amber: undefined,
  red: undefined,
  blue: undefined,
  purple: { background: "#F3EEF8", color: "#6B4C9A", borderColor: "#E4D8F0" },
  peach: { background: "#FDECEC", color: "#C4554A", borderColor: "#F6D4D0" },
};

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const count = (n: number) => n.toLocaleString("en-US");
const when = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
/** A percent only when the previous window had something to compare with. */
const delta = (now: number, prev: number) => (prev > 0 && now !== prev ? `${now > prev ? "+" : ""}${Math.round(((now - prev) / prev) * 100)}%` : undefined);
const retailerTone = (status: RetailerFigure["status"]): Tone => (status === "live" ? "green" : status === "review" ? "amber" : "purple");
const orderTone = (status: OrderFigure["status"]): Tone => (status === "delivered" ? "green" : status === "shipped" ? "blue" : "purple");
const orderLabel = (status: OrderFigure["status"]) => (status === "edi" ? "EDI received" : status === "shipped" ? "Shipped" : status === "delivered" ? "Delivered" : "Processing");

export type InventoryRow = { id: string; name: string; sku: string | null; image: string | null; available: string; channel: "Online" | "Store" | "Catalog" };

function ChannelFilter({ value, onChange }: { value: "All" | "Online"; onChange: (v: "All" | "Online") => void }) {
  return (
    <div className="seg" style={{ alignSelf: "flex-start" }}>
      {(["All", "Online"] as const).map((c) => <button key={c} type="button" className={value === c ? "o on" : "o"} onClick={() => onChange(c)}>{c}</button>)}
    </div>
  );
}

export function Desk({ kicker, title, lede, action, children }: { kicker: string; title: string; lede?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="scroll" style={{ background: "#F6F4F0" }}>
      <div className="col g20" style={{ padding: "28px 32px 64px", maxWidth: 1120 }}>
        <div className="row between" style={{ alignItems: "flex-start", gap: 16 }}>
          <div className="col g6">
            <span className="eyebrow" style={{ letterSpacing: "0.08em", textTransform: "uppercase" }}>{kicker}</span>
            <h1 className="h1">{title}</h1>
            {lede && <p className="lead">{lede}</p>}
          </div>
          {action}
        </div>
        {children}
      </div>
    </div>
  );
}

function Stats({ items }: { items: { label: string; value: string; delta?: string }[] }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", background: "#fff", border: "1px solid var(--line)", borderRadius: 12, overflow: "hidden" }}>
      {items.map((s, i) => (
        <div key={s.label} className="col g8" style={{ padding: "16px 18px", borderLeft: i ? "1px solid var(--line)" : undefined, minWidth: 0 }}>
          <span className="xs i3">{s.label}</span>
          <span style={{ fontSize: 28, lineHeight: "32px", fontWeight: 500, letterSpacing: "-0.02em" }}>
            {s.value}
            {s.delta && <span className="pill green" style={{ height: 20, marginLeft: 8, fontSize: 12 }}>{s.delta}</span>}
          </span>
        </div>
      ))}
    </div>
  );
}

function Pill({ children, tone = "" }: { children: React.ReactNode; tone?: Tone }) {
  const named = tone === "purple" || tone === "peach" || tone === "" ? "" : tone;
  return <span className={`pill${named ? ` ${named}` : ""}`} style={TONE[tone]}>{children}</span>;
}

function Mark({ mark, color }: { mark: string; color: string }) {
  return <span style={{ width: 22, height: 22, borderRadius: 6, background: color, color: "#fff", fontSize: 11, fontWeight: 600, display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{mark}</span>;
}

function Search({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="input fill" style={{ maxWidth: 420 }}>
      <Icon name="search" size={14} color="#8B8883" />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </label>
  );
}

function Select({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: string[] }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} style={{ height: 36, borderRadius: 8, border: "1px solid var(--line-2)", padding: "0 10px", background: "#fff", fontSize: 13, color: "var(--ink)" }}>
      {options.map((o) => <option key={o}>{o}</option>)}
    </select>
  );
}

const head = { fontSize: 11, letterSpacing: "0.06em", textTransform: "uppercase" as const, color: "var(--ink-3)", fontWeight: 500 };

function Trend({ days }: { days: { total: number }[] }) {
  if (!days.some((d) => d.total > 0)) return <span className="sm i3" style={{ marginTop: 16 }}>No sales yet.</span>;
  const max = Math.max(...days.map((d) => d.total));
  const w = 280;
  const h = 88;
  const step = days.length > 1 ? w / (days.length - 1) : w;
  const points = days.map((d, i) => `${i * step},${h - (d.total / max) * (h - 8) - 4}`).join(" ");
  return <svg viewBox={`0 0 ${w} ${h}`} width="100%" height="88" aria-hidden style={{ marginTop: "auto" }}><polyline points={points} fill="none" stroke="#E07A5F" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" /></svg>;
}

export function DropshippingHome({ figures }: { figures: RetailFigures }) {
  const path = usePathname();
  const live = figures.retailers.filter((r) => r.status === "live").length;
  const review = figures.retailers.filter((r) => r.status === "review");
  const salesDelta = delta(figures.sales30, figures.salesPrev);
  const unitsDelta = delta(figures.units30, figures.unitsPrev);
  return (
    <Desk kicker="Online retail syndication" title="Dropshipping" lede="Everything you need to sell across retailers, in one place.">
      <div className="row g8" style={{ flexWrap: "wrap" }}>
        {[["Retailers", `${path}/retailers`], ["Orders", `${path}/orders`], ["Inventory", `${path}/inventory`], ["Billing", `${path}/billing`], ["Analytics", `${path}/analytics`], ["Settings", `${path}/settings`]].map(([label, href]) => (
          <Link key={href} href={href} className="btn sm">{label}</Link>
        ))}
      </div>
      <Stats items={[{ label: "Net sales · 30 days", value: money(figures.sales30), delta: salesDelta }, { label: "Units sold", value: count(figures.units30), delta: unitsDelta }, { label: "Active retailers", value: count(live) }, { label: "Products", value: count(figures.products) }]} />
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 320px", gap: 16, alignItems: "stretch" }}>
        <div className="card col" style={{ padding: "16px 18px", minWidth: 0 }}>
          <div className="row between">
            <span className="eyebrow" style={{ letterSpacing: "0.08em" }}>Performance</span>
            <Link href={`${path}/retailers`} className="xs i2">View all →</Link>
          </div>
          <span className="sm w5" style={{ marginTop: 4 }}>Retailer sales</span>
          {figures.retailers.length === 0 && <span className="sm i3" style={{ padding: "16px 0" }}>No retailers are carrying this brand yet.</span>}
          {figures.retailers.slice(0, 5).map((r) => (
            <div key={r.id} className="row between" style={{ padding: "12px 0", borderTop: "1px solid var(--line)", gap: 12 }}>
              <span className="row g10" style={{ alignItems: "center" }}><Mark mark={r.name.slice(0, 1)} color="#55534F" /><span className="col"><span className="sm w5">{r.name}</span><span className="xs i3">{r.category || r.channel}</span></span></span>
              <span className="row g12" style={{ alignItems: "center" }}><Pill tone={retailerTone(r.status)}>{r.status === "live" ? "Live" : r.status === "review" ? "Review" : "Available"}</Pill><span className="sm" style={{ width: 84, textAlign: "right" }}>{r.sales ? money(r.sales) : "—"}</span></span>
            </div>
          ))}
        </div>
        <div className="card col" style={{ padding: "16px 18px" }}>
          <div className="row between"><span className="eyebrow" style={{ letterSpacing: "0.08em" }}>Last 30 days</span>{salesDelta && <span className="xs" style={{ color: "#1F8A5B" }}>{salesDelta}</span>}</div>
          <span className="sm w5" style={{ marginTop: 4 }}>Sales trend</span>
          <span style={{ fontSize: 28, fontWeight: 500, letterSpacing: "-0.02em", marginTop: 12 }}>{money(figures.sales30)} <span className="xs i3">this month</span></span>
          <Trend days={figures.days} />
        </div>
      </div>
      {review.length > 0 && (
        <div className="card" style={{ display: "flex", flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: "16px 18px", gap: 16 }}>
          <span className="col g4">
            <span className="eyebrow" style={{ letterSpacing: "0.08em" }}>Up next</span>
            <span className="sm w5">Review {review.length} retailer {review.length === 1 ? "application" : "applications"}</span>
            <span className="xs i3">{review.map((r) => r.name).join(", ")}</span>
          </span>
          <Link href={`${path}/retailers`} className="btn">Review applications <Icon name="arrow-r" size={14} /></Link>
        </div>
      )}
    </Desk>
  );
}

export function RetailerList({ retailers }: { retailers: RetailerFigure[] }) {
  const [q, setQ] = useState("");
  const [channel, setChannel] = useState("All");
  const [status, setStatus] = useState("All status");
  const rows = useMemo(() => retailers.filter((r) => {
    const query = q.trim().toLowerCase();
    if (query && !`${r.name} ${r.category ?? ""}`.toLowerCase().includes(query)) return false;
    if (channel === "Online" && r.channel !== "online") return false;
    if (channel === "Offline" && r.channel !== "offline") return false;
    if (status === "Live" && r.status !== "live") return false;
    if (status === "Available" && r.status !== "available") return false;
    if (status === "Review" && r.status !== "review") return false;
    return true;
  }), [retailers, q, channel, status]);
  return (
    <Desk kicker="Kaviar / My retailers" title="My Retailers" lede="Discover opportunities and manage every retailer relationship.">
      <Stats items={[{ label: "Online retailers", value: count(retailers.filter((r) => r.channel === "online").length) }, { label: "Offline retailers", value: count(retailers.filter((r) => r.channel === "offline").length) }, { label: "Live", value: count(retailers.filter((r) => r.status === "live").length) }, { label: "In review", value: count(retailers.filter((r) => r.status === "review").length) }]} />
      <div className="card col" style={{ padding: 0, overflow: "hidden" }}>
        <div className="row g8" style={{ padding: 12 }}>
          <Search value={q} onChange={setQ} placeholder="Search my retailers" />
          <div className="seg">
            {["All", "Online", "Offline"].map((c) => <button key={c} type="button" className={channel === c ? "o on" : "o"} onClick={() => setChannel(c)}>{c}</button>)}
          </div>
          <Select value={status} onChange={setStatus} options={["All status", "Live", "Available", "Review"]} />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1.5fr 1.4fr 0.8fr 0.6fr 1.1fr 0.8fr 0.9fr 0.5fr", gap: 8, padding: "8px 16px", borderTop: "1px solid var(--line)" }}>
          {["Retailer", "Category", "Channel", "Market", "Review time", "Net sales", "Status", ""].map((h) => <span key={h || "view"} style={head}>{h}</span>)}
        </div>
        {rows.map((r) => (
          <div key={r.id} style={{ display: "grid", gridTemplateColumns: "1.5fr 1.4fr 0.8fr 0.6fr 1.1fr 0.8fr 0.9fr 0.5fr", gap: 8, padding: "12px 16px", borderTop: "1px solid var(--line)", alignItems: "center" }}>
            <span className="row g8 sm w5" style={{ alignItems: "center" }}><Mark mark={r.name.slice(0, 1)} color="#55534F" />{r.name}</span>
            <span className="xs">{r.category || "—"}</span>
            <span><Pill tone={r.channel === "offline" ? "peach" : "blue"}>{r.channel === "offline" ? "Offline" : "Online"}</Pill></span>
            <span className="xs">{r.market || "—"}</span>
            <span className="xs i3">{r.review || "—"}</span>
            <span className="xs">{r.sales ? money(r.sales) : "—"}</span>
            <span><Pill tone={retailerTone(r.status)}>{r.status === "live" ? "Live" : r.status === "review" ? "Review" : "Available"}</Pill></span>
            <span className="xs i3">View ›</span>
          </div>
        ))}
        {rows.length === 0 && <span className="sm i3" style={{ padding: 16 }}>{retailers.length === 0 ? "No retailers yet." : "No retailers match."}</span>}
      </div>
    </Desk>
  );
}

export function OrderList({ figures }: { figures: RetailFigures }) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("All orders");
  const rows = useMemo(() => figures.orders.filter((o) => {
    const query = q.trim().toLowerCase();
    if (query && !`${o.number} ${o.retailer}`.toLowerCase().includes(query)) return false;
    if (status !== "All orders" && orderLabel(o.status) !== status) return false;
    return true;
  }), [figures.orders, q, status]);
  return (
    <Desk kicker="Kaviar / Orders" title="Orders" lede="Track purchase orders, fulfillment, and EDI status across channels.">
      <Stats items={[{ label: "Open orders", value: count(figures.openOrders) }, { label: "Awaiting shipment", value: count(figures.awaiting) }, { label: "Orders · 30 days", value: count(figures.orders30), delta: delta(figures.orders30, figures.ordersPrev) }, { label: "Order value · 30 days", value: money(figures.orderValue30) }]} />
      <div className="card col" style={{ padding: 0, overflow: "hidden" }}>
        <div className="row g8" style={{ padding: 12 }}>
          <Search value={q} onChange={setQ} placeholder="Search orders or retailers" />
          <Select value={status} onChange={setStatus} options={["All orders", "Processing", "EDI received", "Shipped", "Delivered"]} />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1.3fr 1fr 0.8fr 0.8fr 1fr 0.5fr", gap: 8, padding: "8px 16px", borderTop: "1px solid var(--line)" }}>
          {["Order", "Retailer", "Order date", "Items", "Total", "Fulfillment", ""].map((h) => <span key={h || "view"} style={head}>{h}</span>)}
        </div>
        {rows.map((o) => (
          <div key={o.id} style={{ display: "grid", gridTemplateColumns: "1fr 1.3fr 1fr 0.8fr 0.8fr 1fr 0.5fr", gap: 8, padding: "12px 16px", borderTop: "1px solid var(--line)", alignItems: "center" }}>
            <span className="sm w5">{o.number}</span>
            <span className="sm">{o.retailer}</span>
            <span className="xs i3">{when(o.orderedAt)}</span>
            <span className="xs">{count(o.units)} units</span>
            <span className="xs">{money(o.total)}</span>
            <span><Pill tone={orderTone(o.status)}>{orderLabel(o.status)}</Pill></span>
            <span className="xs i3">View ›</span>
          </div>
        ))}
        {rows.length === 0 && <span className="sm i3" style={{ padding: 16 }}>{figures.orders.length === 0 ? "No orders yet." : "No orders match."}</span>}
      </div>
    </Desk>
  );
}

export function InventoryDesk({ rows }: { rows: InventoryRow[] }) {
  const [q, setQ] = useState("");
  const [scope, setScope] = useState<"All" | "Online">("All");
  const shown = useMemo(() => {
    const query = q.trim().toLowerCase();
    return rows.filter((s) => {
      if (scope === "Online" && s.channel !== "Online") return false;
      if (query && !`${s.name} ${s.sku ?? ""}`.toLowerCase().includes(query)) return false;
      return true;
    });
  }, [rows, q, scope]);
  const units = shown.reduce((sum, s) => sum + (Number(s.available) || 0), 0);
  const known = shown.some((s) => s.available !== "—");
  return (
    <Desk kicker="Inventory" title="Inventory" lede="Stock for the whole brand. Online shows only what is in the online retail catalog.">
      <ChannelFilter value={scope} onChange={setScope} />
      <Stats items={[{ label: "Products", value: String(shown.length) }, { label: "Available units", value: known ? units.toLocaleString("en-US") : "—" }, { label: "Online", value: String(rows.filter((s) => s.channel === "Online").length) }, { label: "Store", value: String(rows.filter((s) => s.channel === "Store").length) }]} />
      <div className="card col" style={{ padding: 0, overflow: "hidden" }}>
        <div className="row g8" style={{ padding: 12 }}>
          <Search value={q} onChange={setQ} placeholder="Search inventory by product or SKU" />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 0.8fr 0.8fr", gap: 8, padding: "8px 16px", borderTop: "1px solid var(--line)" }}>
          {["Product", "SKU", "Available", "Channel"].map((h) => <span key={h} style={head}>{h}</span>)}
        </div>
        {shown.map((s) => (
          <div key={s.id} style={{ display: "grid", gridTemplateColumns: "2fr 1fr 0.8fr 0.8fr", gap: 8, padding: "12px 16px", borderTop: "1px solid var(--line)", alignItems: "center" }}>
            <span className="row g8 sm w5" style={{ alignItems: "center", minWidth: 0 }}>
              {s.image ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={s.image} alt="" width={28} height={28} style={{ borderRadius: 8, objectFit: "cover", border: "1px solid var(--line)" }} /> : <span style={{ width: 28, height: 28, borderRadius: 8, background: "var(--tray)", flexShrink: 0 }} />}
              <span className="ell">{s.name}</span>
            </span>
            <span className="xs i3">{s.sku || "—"}</span>
            <span className="xs">{s.available}</span>
            <span><Pill tone={s.channel === "Online" ? "blue" : ""}>{s.channel}</Pill></span>
          </div>
        ))}
        {shown.length === 0 && <span className="sm i3" style={{ padding: 16 }}>{rows.length === 0 ? "No products yet." : "No products match."}</span>}
      </div>
    </Desk>
  );
}

function InvoiceTable({ rows }: { rows: InvoiceFigure[] }) {
  if (rows.length === 0) return <span className="sm i3" style={{ padding: 16 }}>No invoices yet.</span>;
  return (
    <>
      {rows.map((i) => (
        <div key={i.id} style={{ display: "grid", gridTemplateColumns: "1fr 1.2fr 2fr 1fr 1fr", gap: 8, padding: "12px 18px", borderTop: "1px solid var(--line)", alignItems: "center" }}>
          <span className="xs i3">{when(i.issuedAt)}</span>
          <span><Pill tone={i.channel === "online" ? "blue" : ""}>{i.channel === "online" ? "Online" : "Store"}</Pill></span>
          <span className="sm">{i.description}</span>
          <span className="xs">{money(i.amount)}</span>
          <span><Pill tone={i.status === "paid" ? "green" : i.status === "void" ? "" : "amber"}>{i.status === "paid" ? "Paid" : i.status === "void" ? "Void" : "Open"}</Pill></span>
        </div>
      ))}
    </>
  );
}

export function BillingDesk({ invoices }: { invoices: InvoiceFigure[] }) {
  const [scope, setScope] = useState<"All" | "Online">("All");
  const rows = scope === "Online" ? invoices.filter((i) => i.channel === "online") : invoices;
  return (
    <Desk kicker="Billing" title="Billing & Plans" lede="Charges stored for this brand. Online keeps the online retail charges on their own.">
      <ChannelFilter value={scope} onChange={setScope} />
      <div className="card col" style={{ padding: 0, overflow: "hidden" }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1.2fr 2fr 1fr 1fr", gap: 8, padding: "10px 18px" }}>
          {["Date", "Channel", "Description", "Amount", "Status"].map((h) => <span key={h} style={head}>{h}</span>)}
        </div>
        <InvoiceTable rows={rows} />
      </div>
    </Desk>
  );
}

export function AnalyticsDesk({ figures }: { figures: RetailFigures }) {
  const [scope, setScope] = useState<"All" | "Online">("All");
  const sellers = figures.retailers.filter((r) => r.sales > 0);
  return (
    <Desk kicker="Analytics" title="Analytics" lede="Sales recorded for this brand. Online is the retailer channel.">
      <ChannelFilter value={scope} onChange={setScope} />
      {scope === "All" ? (
        <div className="card col" style={{ padding: 0, overflow: "hidden" }}>
          <div style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr 1fr", gap: 8, padding: "10px 18px" }}>
            {["Channel", "Net sales · 30 days", "Orders · 30 days"].map((h) => <span key={h} style={head}>{h}</span>)}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr 1fr", gap: 8, padding: "12px 18px", borderTop: "1px solid var(--line)", alignItems: "center" }}>
            <span className="sm w5">Online retail</span><span className="sm">{money(figures.sales30)}</span><span className="sm">{count(figures.orders30)}</span>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr 1fr", gap: 8, padding: "12px 18px", borderTop: "1px solid var(--line)", alignItems: "center" }}>
            <span className="sm w5">Store</span><span className="sm i3">—</span><span className="sm i3">—</span>
          </div>
        </div>
      ) : <>
        <Stats items={[{ label: "Net sales · 30 days", value: money(figures.sales30), delta: delta(figures.sales30, figures.salesPrev) }, { label: "Units sold", value: count(figures.units30), delta: delta(figures.units30, figures.unitsPrev) }, { label: "Orders · 30 days", value: count(figures.orders30), delta: delta(figures.orders30, figures.ordersPrev) }, { label: "Order value · 30 days", value: money(figures.orderValue30) }]} />
        <div className="card col" style={{ padding: "16px 18px" }}>
          <span className="sm w5">Where it sold</span>
          {sellers.length === 0 && <span className="sm i3" style={{ padding: "12px 0" }}>No sales yet.</span>}
          {sellers.map((r) => (
            <div key={r.id} className="row between" style={{ padding: "10px 0", borderTop: "1px solid var(--line)" }}>
              <span className="sm">{r.name}</span><span className="sm w5">{money(r.sales)}</span>
            </div>
          ))}
        </div>
      </>}
    </Desk>
  );
}

export function SettingsDesk({ name, products, retailers }: { name: string; products: number; retailers: number }) {
  return (
    <Desk kicker="Kaviar / Settings" title="Settings" lede="The workspace for this brand’s retail selling.">
      <div className="card col" style={{ padding: 0, overflow: "hidden" }}>
        {[["Brand", name], ["Online products", count(products)], ["Retailers", count(retailers)], ["Activation plan", "None on file"]].map(([label, value], i) => (
          <div key={label} className="row between" style={{ padding: "14px 18px", borderTop: i ? "1px solid var(--line)" : undefined }}>
            <span className="sm i3">{label}</span><span className="sm w5">{value}</span>
          </div>
        ))}
      </div>
    </Desk>
  );
}
