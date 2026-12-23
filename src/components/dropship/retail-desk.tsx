"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "../icon";
import { Select } from "../select";
import type { InvoiceFigure, OrderFigure, RetailerFigure, RetailFigures } from "@/lib/portal/retail-figures";
import type { RetailGate } from "@/lib/portal/retail-gate";
import { RetailerDrawer } from "./retailer-drawer";
import { RetailerMark } from "./retailer-mark";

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
const retailerTone = (status: RetailerFigure["status"]): Tone => (status === "live" ? "green" : status === "review" ? "amber" : "");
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
    <div className="scroll">
      <div className="col g20" style={{ padding: "32px 32px 48px", maxWidth: 1120 }}>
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
    <div className="card" style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", overflow: "hidden" }}>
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

function Search({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="input fill" style={{ maxWidth: 420 }}>
      <Icon name="search" size={14} color="#8B8883" />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </label>
  );
}

function FilterSelect({ value, onChange, options, label }: { value: string; onChange: (v: string) => void; options: string[]; label: string }) {
  return <Select label={label} value={value} onChange={onChange} items={options.map((o) => ({ value: o, label: o }))} />;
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

export function DropshippingHome({ figures, activate, slug, gate }: { figures: RetailFigures; activate?: { href: string; title: string; hint: string } | null; slug?: string; gate?: RetailGate | null }) {
  const path = usePathname();
  const base = path.replace(/\/dropshipping\/?$/, "");
  const onboarded = figures.retailers.filter((r) => r.status === "live");
  const live = onboarded.length;
  const review = figures.retailers.filter((r) => r.status === "review");
  const salesDelta = delta(figures.sales30, figures.salesPrev);
  const unitsDelta = delta(figures.units30, figures.unitsPrev);
  const [open, setOpen] = useState<RetailerFigure | null>(null);
  return (
    <Desk kicker="Online retail syndication" title="Dropshipping" lede="Everything you need to sell across retailers, in one place.">
      {activate && (
        <Link href={activate.href} className="card" style={{ display: "flex", flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: "16px 18px", gap: 16, background: "var(--ink)", color: "#fff", borderColor: "var(--ink)" }}>
          <span className="col g4">
            <span className="sm w5">{activate.title}</span>
            <span className="xs" style={{ color: "rgba(255,255,255,0.72)" }}>{activate.hint}</span>
          </span>
          <Icon name="arrow-r" size={16} color="#fff" />
        </Link>
      )}
      <Stats items={[{ label: "Net sales · 30 days", value: money(figures.sales30), delta: salesDelta }, { label: "Units sold", value: count(figures.units30), delta: unitsDelta }, { label: "Active retailers", value: count(live) }, { label: "Active products", value: count(figures.products) }]} />
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 320px", gap: 16, alignItems: "stretch" }}>
        <div className="card col" style={{ padding: "16px 18px", minWidth: 0 }}>
          <div className="row between">
            <span className="eyebrow" style={{ letterSpacing: "0.08em" }}>Performance</span>
            <Link href={`${base}/retailers`} className="xs i2">View all →</Link>
          </div>
          <span className="sm w5" style={{ marginTop: 4 }}>Retailer sales</span>
          {onboarded.length === 0 && <span className="sm i3" style={{ padding: "16px 0" }}>No retailers are carrying this brand yet.</span>}
          {onboarded.slice(0, 5).map((r) => (
            <button key={r.id} type="button" className="row between" onClick={() => setOpen(r)} style={{ padding: "12px 0", borderTop: "1px solid var(--line)", gap: 12, width: "100%", background: "none", textAlign: "left" }}>
              <span className="row g10" style={{ alignItems: "center" }}><RetailerMark name={r.name} website={r.website} /><span className="col"><span className="sm w5">{r.name}</span><span className="xs i3">{r.category || (r.channel === "offline" ? "Offline" : "Online")}</span></span></span>
              <span className="row g12" style={{ alignItems: "center" }}><Pill tone={retailerTone(r.status)}>{r.status === "live" ? "Live" : r.status === "review" ? "Review" : "Available"}</Pill><span className="sm" style={{ width: 84, textAlign: "right" }}>{r.sales ? money(r.sales) : "—"}</span></span>
            </button>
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
            <span className="xs i3">{review.map((r) => r.name).join(" and ")} {review.length === 1 ? "needs" : "need"} a few details before your products can go live.</span>
          </span>
          <Link href={`${base}/retailers`} className="btn">Review applications <Icon name="arrow-r" size={14} /></Link>
        </div>
      )}
      {open && <RetailerDrawer retailer={open} slug={slug} gate={gate} onClose={() => setOpen(null)} />}
    </Desk>
  );
}

export function RetailerList({ retailers, slug, gate }: { retailers: RetailerFigure[]; slug?: string; gate?: RetailGate | null }) {
  const [q, setQ] = useState("");
  const [channel, setChannel] = useState("All");
  const [status, setStatus] = useState("All status");
  const [open, setOpen] = useState<RetailerFigure | null>(null);
  const rows = useMemo(() => retailers.filter((r) => {
    const query = q.trim().toLowerCase();
    if (query && !`${r.name} ${r.category ?? ""} ${r.website ?? ""}`.toLowerCase().includes(query)) return false;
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
          <FilterSelect label="Status" value={status} onChange={setStatus} options={["All status", "Live", "Available", "Review"]} />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1.5fr 1.4fr 0.8fr 0.6fr 1.1fr 0.8fr 0.9fr 0.5fr", gap: 8, padding: "8px 16px", borderTop: "1px solid var(--line)" }}>
          {["Retailer", "Category", "Channel", "Market", "Review time", "Net sales", "Status", ""].map((h) => <span key={h || "view"} style={head}>{h}</span>)}
        </div>
        {rows.map((r) => (
          <button key={r.id} type="button" onClick={() => setOpen(r)} onMouseEnter={(e) => { e.currentTarget.style.background = "var(--tray)"; }} onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }} style={{ display: "grid", gridTemplateColumns: "1.5fr 1.4fr 0.8fr 0.6fr 1.1fr 0.8fr 0.9fr 0.5fr", gap: 8, padding: "12px 16px", borderTop: "1px solid var(--line)", alignItems: "center", width: "100%", background: "transparent", textAlign: "left" }}>
            <span className="row g8 sm w5" style={{ alignItems: "center" }}><RetailerMark name={r.name} website={r.website} size={28} />{r.name}</span>
            <span className="xs">{r.category || "—"}</span>
            <span><Pill tone={r.channel === "offline" ? "peach" : "blue"}>{r.channel === "offline" ? "Offline" : "Online"}</Pill></span>
            <span className="xs">{r.market || "—"}</span>
            <span className="xs i3">{r.review || "—"}</span>
            <span className="xs">{r.sales ? money(r.sales) : "—"}</span>
            <span><Pill tone={retailerTone(r.status)}>{r.status === "live" ? "Live" : r.status === "review" ? "Review" : "Available"}</Pill></span>
            <span className="xs i3">View ›</span>
          </button>
        ))}
        {rows.length === 0 && <span className="sm i3" style={{ padding: 16 }}>{retailers.length === 0 ? "No retailers yet." : "No retailers match."}</span>}
      </div>
      {open && <RetailerDrawer retailer={open} slug={slug} gate={gate} onClose={() => setOpen(null)} />}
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
  const exportOrders = () => {
    const lines = [["Order", "Retailer", "Order date", "Items", "Total", "Fulfillment"], ...rows.map((o) => [o.number, o.retailer, when(o.orderedAt), String(o.units), String(o.total), orderLabel(o.status)])];
    const csv = lines.map((line) => line.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "orders.csv";
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Desk kicker="Kaviar / Orders" title="Orders" lede="Track purchase orders, fulfillment, and EDI status across channels."
      action={<button type="button" className="btn sm" onClick={exportOrders} disabled={!rows.length}><Icon name="download" size={13} />Export orders</button>}>
      <Stats items={[{ label: "Open orders", value: count(figures.openOrders) }, { label: "Awaiting shipment", value: count(figures.awaiting) }, { label: "Orders · 30 days", value: count(figures.orders30), delta: delta(figures.orders30, figures.ordersPrev) }, { label: "Order value · 30 days", value: money(figures.orderValue30) }]} />
      <div className="card col" style={{ padding: 0, overflow: "hidden" }}>
        <div className="row g8" style={{ padding: 12 }}>
          <Search value={q} onChange={setQ} placeholder="Search orders or retailers" />
          <FilterSelect label="Order status" value={status} onChange={setStatus} options={["All orders", "Processing", "EDI received", "Shipped", "Delivered"]} />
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
            <span className="xs i3">View</span>
          </div>
        ))}
        {rows.length === 0 && <span className="sm i3" style={{ padding: 16 }}>{figures.orders.length === 0 ? "No orders yet." : "No orders match."}</span>}
      </div>
    </Desk>
  );
}

const stockOf = (available: string) => (available === "—" ? null : Number(available));
const stockState = (available: string) => {
  const n = stockOf(available);
  if (n == null) return "—";
  if (n <= 0) return "Out of stock";
  if (n <= 10) return "Low stock";
  return "Synced";
};

export function InventoryDesk({ rows }: { rows: InventoryRow[] }) {
  const [q, setQ] = useState("");
  const [level, setLevel] = useState("All stock levels");
  const shown = useMemo(() => {
    const query = q.trim().toLowerCase();
    return rows.filter((s) => {
      if (query && !`${s.name} ${s.sku ?? ""}`.toLowerCase().includes(query)) return false;
      const state = stockState(s.available);
      if (level === "In stock" && state !== "Synced") return false;
      if (level === "Low stock" && state !== "Low stock") return false;
      if (level === "Out of stock" && state !== "Out of stock") return false;
      return true;
    });
  }, [rows, q, level]);
  const units = shown.reduce((sum, s) => sum + (stockOf(s.available) ?? 0), 0);
  const known = shown.some((s) => s.available !== "—");
  const low = rows.filter((s) => stockState(s.available) === "Low stock").length;
  const out = rows.filter((s) => stockState(s.available) === "Out of stock").length;
  return (
    <Desk kicker="Kaviar / Inventory" title="Inventory" lede="Monitor available stock and retailer synchronization by SKU.">
      <Stats items={[{ label: "Available units", value: known ? units.toLocaleString("en-US") : "—" }, { label: "Committed", value: "—" }, { label: "Low stock SKUs", value: String(low) }, { label: "Out of stock", value: String(out) }]} />
      <div className="card row between" style={{ padding: "14px 18px", alignItems: "center" }}>
        <span className="col g2">
          <span className="sm w5">Retailer inventory sync</span>
          <span className="xs i3">No retailer sync on file.</span>
        </span>
      </div>
      <div className="card col" style={{ padding: 0, overflow: "hidden" }}>
        <div className="row g8" style={{ padding: 12 }}>
          <Search value={q} onChange={setQ} placeholder="Search inventory by product or SKU" />
          <FilterSelect label="Stock level" value={level} onChange={setLevel} options={["All stock levels", "In stock", "Low stock", "Out of stock"]} />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 0.8fr 0.8fr 1fr", gap: 8, padding: "8px 16px", borderTop: "1px solid var(--line)" }}>
          {["Product", "SKU", "Available", "Committed", "Retailer sync"].map((h) => <span key={h} style={head}>{h}</span>)}
        </div>
        {shown.map((s) => {
          const state = stockState(s.available);
          return (
            <div key={s.id} style={{ display: "grid", gridTemplateColumns: "2fr 1fr 0.8fr 0.8fr 1fr", gap: 8, padding: "12px 16px", borderTop: "1px solid var(--line)", alignItems: "center" }}>
              <span className="row g8 sm w5" style={{ alignItems: "center", minWidth: 0 }}>
                {s.image ? <div className="thumb" style={{ width: 28, height: 28, borderRadius: 7 }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={s.image} alt="" />
                </div> : <span className="thumb" style={{ width: 28, height: 28, borderRadius: 7 }} />}
                <span className="ell">{s.name}</span>
              </span>
              <span className="xs i3">{s.sku || "—"}</span>
              <span className="xs">{s.available}</span>
              <span className="xs i3">—</span>
              <span>{state === "—" ? <span className="xs i3">—</span> : <Pill tone={state === "Synced" ? "green" : state === "Low stock" ? "amber" : "red"}>{state}</Pill>}</span>
            </div>
          );
        })}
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

export function AnalyticsDesk({ figures, retailersHref }: { figures: RetailFigures; retailersHref?: string }) {
  const path = usePathname();
  const href = retailersHref ?? `${path.replace(/\/analytics\/?$/, "")}/retailers`;
  const selling = figures.retailers.filter((r) => r.sales > 0 || r.status === "live" || r.status === "review");
  return (
    <Desk kicker="Kaviar / Analytics" title="Analytics" lede="Retailer sales and catalog activity for this brand.">
      <Stats items={[{ label: "Net sales · 30 days", value: money(figures.sales30), delta: delta(figures.sales30, figures.salesPrev) }, { label: "Units sold", value: count(figures.units30), delta: delta(figures.units30, figures.unitsPrev) }, { label: "Orders · 30 days", value: count(figures.orders30), delta: delta(figures.orders30, figures.ordersPrev) }, { label: "Active products", value: count(figures.products) }]} />
      <div className="card col" style={{ padding: "16px 18px" }}>
        <span className="sm w5">Retailer sales</span>
        {selling.length === 0 && <span className="sm i3" style={{ padding: "12px 0" }}>No retailer sales yet.</span>}
        {selling.map((r) => (
          <div key={r.id} className="row between" style={{ padding: "12px 0", borderTop: "1px solid var(--line)", gap: 12 }}>
            <span className="row g10" style={{ alignItems: "center" }}><RetailerMark name={r.name} website={r.website} /><span className="col"><span className="sm w5">{r.name}</span><span className="xs i3">{r.category || (r.channel === "offline" ? "Offline" : "Online")}</span></span></span>
            <span className="row g12" style={{ alignItems: "center" }}><Pill tone={retailerTone(r.status)}>{r.status === "live" ? "Live" : r.status === "review" ? "Review" : "Available"}</Pill><span className="sm w5" style={{ width: 84, textAlign: "right" }}>{r.sales ? money(r.sales) : "—"}</span></span>
          </div>
        ))}
        <Link href={href} className="btn sm" style={{ alignSelf: "flex-start", marginTop: 8 }}>View My Retailers</Link>
      </div>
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
