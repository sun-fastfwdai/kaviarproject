"use client";
/* eslint-disable @next/next/no-img-element -- product photos from the store */
import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { Modal } from "@/components/modal";
import { Combo } from "@/components/combo";
import { RangeTabs } from "@/components/ui";
import type { Plans } from "@/lib/growth/plans";
import { createOwnPlan, switchPlan } from "./actions";

/**
 * Campaigns as an ad platform shows them: a filter for what is running, paused, still a draft or suggested by Kaviar, and one row a
 * campaign with its delivery, budget and real results — nothing estimated. The switch on a row turns a campaign on or off on Meta.
 */
export type Status = "active" | "paused" | "review" | "ready" | "draft" | "recommended";
export type Row = {
  key: string; href: string; external?: boolean; name: string; sub: string; image: string | null; status: Status; thumbs: string[]; // its ads' pictures
  reason: string | null; urgent: boolean; ads: number; review: number; daily: number | null;
  results: { spend: number; orders: number; revenue: number; clicks: number } | null; // null: it has never been on Meta
  toggle: { on: boolean; daily: number; days: number; spent: number } | null; // Kaviar can switch it on or off
  action: { label: string; href: string } | null;
};
const STATUS: Record<Status, { label: string; dot: string; color: string }> = {
  active: { label: "Active", dot: "#34C77B", color: "var(--green)" },
  paused: { label: "Paused", dot: "#B5B2AC", color: "var(--ink-2)" },
  review: { label: "Ads to review", dot: "#E9B949", color: "var(--amber)" },
  ready: { label: "Ready to publish", dot: "#4C7BD9", color: "var(--blue)" },
  draft: { label: "Draft", dot: "#D9D6D1", color: "var(--ink-3)" },
  recommended: { label: "Recommended", dot: "#121212", color: "var(--ink)" },
};
const TABS = [["all", "All"], ["active", "Active"], ["paused", "Paused"], ["draft", "Drafts"], ["recommended", "Recommended"]] as const;
type Tab = (typeof TABS)[number][0];
const inTab = (r: Row, t: Tab) => t === "all" || (t === "draft" ? ["draft", "review", "ready"].includes(r.status) : r.status === t);
const COLS = "40px minmax(220px, 2.6fr) 124px 56px 88px 80px 60px 88px 64px 108px";

type Props = { slug: string; currency: string; days: number; rows: Row[]; startNew: boolean; hasMeta: boolean; options: Plans["options"]; minBudget: number };
export function CampaignsView({ slug, currency, days, rows, startNew, hasMeta, options, minBudget }: Props) {
  const base = `/brands/${slug}`, router = useRouter();
  const [busy, start] = useTransition();
  const [tab, setTab] = useState<Tab>("all");
  const [q, setQ] = useState("");
  const [view, setView] = useState<"board" | "table">("table"); // rows by default, cards on request
  const [flip, setFlip] = useState<Row | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [creating, setCreating] = useState(startNew);
  const usd = (v: number, cents = false) => new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: cents ? 2 : 0, minimumFractionDigits: 0 }).format(v);
  const shown = useMemo(() => rows.filter((r) => inTab(r, tab) && (!q || `${r.name} ${r.sub}`.toLowerCase().includes(q.toLowerCase()))), [rows, tab, q]);
  const sum = shown.reduce((a, r) => (r.results ? { spend: a.spend + r.results.spend, orders: a.orders + r.results.orders, revenue: a.revenue + r.results.revenue } : a), { spend: 0, orders: 0, revenue: 0 });
  const back = (spend: number, revenue: number) => (spend > 0 ? revenue / spend : null);

  return (
    <div className="scroll" style={{ padding: "22px 24px 48px" }}>
      <div className="col g16">
        <div className="row between g12" style={{ flexWrap: "wrap" }}>
          <div className="col g2">
            <h1 className="h2" style={{ fontWeight: 600 }}>Campaigns</h1>
            <span className="sm i3 tnum">{rows.length} campaigns · {rows.filter((r) => r.status === "active").length} running · {rows.reduce((k, r) => k + (r.status === "review" ? r.review : 0), 0)} ads waiting for you · {usd(rows.reduce((k, r) => k + (r.results?.spend ?? 0), 0))} spent in {days} days</span>
          </div>
          <button type="button" className="btn dark" onClick={() => { setErr(null); setCreating(true); }}><Icon name="plus" size={13} color="#fff" />Create campaign</button>
        </div>

        <div className="card" style={{ overflow: "hidden" }}>
          <div className="row g10" style={{ padding: "10px 12px", borderBottom: "1px solid var(--line)", flexWrap: "wrap" }}>
            <div className="seg" role="tablist" aria-label="Which campaigns">
              {TABS.map(([k, label]) => { const n = rows.filter((r) => inTab(r, k)).length; return (
                <button key={k} type="button" role="tab" aria-selected={tab === k} className={`o${tab === k ? " on" : ""}`} onClick={() => setTab(k)}>{label}<span className="tnum" style={{ color: "var(--ink-3)" }}>{n}</span></button>); })}
            </div>
            <label className="input sm" style={{ width: 220 }}><Icon name="search" size={13} color="#8B8883" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search campaigns" aria-label="Search campaigns" style={{ border: 0, outline: 0, background: "transparent", font: "inherit", width: "100%" }} /></label>
            <span className="fill" />
            <RangeTabs base={`${base}/campaigns`} days={days} />
            <div className="seg" role="radiogroup" aria-label="View">{([["table", "rows", "Rows"], ["board", "squares", "Cards"]] as const).map(([k, ic, t]) => <button key={k} type="button" role="radio" aria-checked={view === k} className={`o${view === k ? " on" : ""}`} onClick={() => setView(k)}><Icon name={ic} size={13} />{t}</button>)}</div>
          </div>
          {view === "board" ? <Board rows={shown} usd={usd} busy={busy} onFlip={(r) => { setErr(null); setFlip(r); }} onCreate={() => setCreating(true)} empty={!rows.length} /> : <>

          <div style={{ overflowX: "auto" }}><div style={{ minWidth: 1000 }}>
            <div style={{ display: "grid", gridTemplateColumns: COLS, gap: 10, padding: "0 12px", minHeight: 36, alignItems: "center", borderBottom: "1px solid var(--line)", background: "var(--tray)" }}>
              {["On", "Campaign", "Delivery", "Ads", "Budget", "Spent", "Orders", "Sales", "Return", ""].map((h, i) => (
                <span key={i} className="xs i3" style={{ textAlign: i >= 3 && i <= 8 ? "right" : "left" }} title={h === "Return" ? "Sales from this campaign ÷ what it spent" : h === "Orders" || h === "Sales" ? "Shopify orders that came from this campaign’s ads" : undefined}>{h}</span>))}
            </div>
            {shown.length === 0 && <div className="col g8" style={{ padding: "40px 16px", alignItems: "center" }}>
              <span className="sm i2">{rows.length ? "Nothing here" : "No campaigns yet"}</span>
              {!rows.length && <button type="button" className="btn dark sm" onClick={() => setCreating(true)}><Icon name="plus" size={12} color="#fff" />Create campaign</button>}
            </div>}
            {shown.map((r) => { const s = STATUS[r.status], x = r.results, ret = x ? back(x.spend, x.revenue) : null; return (
              <div key={r.key} className="hv" style={{ display: "grid", gridTemplateColumns: COLS, gap: 10, padding: "0 12px", minHeight: 60, alignItems: "center", borderBottom: "1px solid var(--line)", position: "relative" }}>
                <span>{r.toggle
                  ? <button type="button" role="switch" aria-checked={r.toggle.on} aria-label={r.toggle.on ? "Pause this campaign" : "Switch this campaign on"} className={`switch${r.toggle.on ? " on" : ""}`} disabled={busy} onClick={() => { setErr(null); setFlip(r); }} style={{ background: r.toggle.on ? "#34C77B" : undefined }}><span className="k" /></button>
                  : <span className="switch" aria-hidden style={{ opacity: 0.35 }} title={r.external ? "Switch it in Ads Manager" : "Publish it first"}><span className="k" /></span>}</span>
                <Link href={r.href} target={r.external ? "_blank" : undefined} rel={r.external ? "noreferrer" : undefined} className="row g10" style={{ minWidth: 0 }}>
                  {r.thumbs.length ? <span className="row" style={{ flexShrink: 0, width: 36 + Math.min(2, r.thumbs.length - 1) * 16 }}>{r.thumbs.slice(0, 3).map((u, k) => (
                    <img key={u + k} src={u.startsWith("/api/assets/") ? `${u}?w=480` : u} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} style={{ width: 36, height: 45, borderRadius: 7, objectFit: "cover", marginLeft: k ? -20 : 0, background: "var(--tray-2)", boxShadow: "0 0 0 2px #fff, 0 0 0 3px var(--line)", position: "relative", zIndex: 3 - k }} />))}</span>
                  : r.image ? <img src={r.image} alt="" width={36} height={36} style={{ borderRadius: 8, objectFit: "cover", flexShrink: 0, background: "var(--tray-2)", boxShadow: "0 0 0 1px var(--line)" }} />
                    : <span style={{ width: 36, height: 36, borderRadius: 8, flexShrink: 0, background: "var(--tray-2)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name={r.external ? "facebook" : "megaphone"} size={15} color="#8B8883" /></span>}
                  <span className="col" style={{ minWidth: 0 }}>
                    <span className="row g6" style={{ minWidth: 0 }}><span className="sm w5 ell" style={{ color: "var(--ink)" }} title={r.name}>{r.name}</span>{r.external && <Icon name="external" size={11} color="#8B8883" />}</span>
                    <span className="row g6 xs i3" style={{ minWidth: 0 }}>{r.reason && <span style={{ flexShrink: 0, padding: "0 6px", borderRadius: 4, lineHeight: "16px", background: r.urgent ? "var(--amber-bg)" : "var(--tray-2)", color: r.urgent ? "var(--amber)" : "var(--ink-2)" }}>{r.reason}</span>}<span className="ell">{r.sub}</span></span>
                  </span>
                </Link>
                <span className="row g6 sm" style={{ color: s.color, fontWeight: r.status === "recommended" ? 600 : 500 }}><span style={{ width: 7, height: 7, borderRadius: 99, background: s.dot, flexShrink: 0 }} />{s.label}</span>
                <span className="sm tnum" style={{ textAlign: "right" }}>{r.ads ? <>{r.ads}{r.review ? <span className="xs" style={{ color: "var(--amber)" }}> · {r.review} new</span> : null}</> : <span className="i3">–</span>}</span>
                <span className="sm tnum" style={{ textAlign: "right" }}>{r.daily ? <>{usd(r.daily)}<span className="xs i3">/day</span></> : <span className="i3">–</span>}</span>
                <span className="sm tnum" style={{ textAlign: "right" }}>{x ? usd(x.spend) : <span className="i3">–</span>}</span>
                <span className="sm tnum" style={{ textAlign: "right" }}>{x ? x.orders : <span className="i3">–</span>}</span>
                <span className="sm tnum w5" style={{ textAlign: "right" }}>{x ? usd(x.revenue) : <span className="i3">–</span>}</span>
                <span className="sm tnum w5" style={{ textAlign: "right", color: ret == null ? "var(--ink-3)" : ret >= 1 ? "var(--green)" : "var(--red)" }}>{ret == null ? "–" : `${ret.toFixed(2)}×`}</span>
                <span style={{ display: "flex", justifyContent: "flex-end" }}>{r.action ? <Link className={`btn sm${r.status === "recommended" ? " dark" : ""}`} href={r.action.href}>{r.action.label}</Link> : <Link className="btn quiet sm" href={r.href} target={r.external ? "_blank" : undefined} rel={r.external ? "noreferrer" : undefined}>Open<Icon name={r.external ? "external" : "arrow-r"} size={11} /></Link>}</span>
              </div>); })}
            {shown.some((r) => r.results) && (() => { const ret = back(sum.spend, sum.revenue); return (
              <div style={{ display: "grid", gridTemplateColumns: COLS, gap: 10, padding: "0 12px", minHeight: 44, alignItems: "center", background: "var(--tray)" }}>
                <span /><span className="xs i2 w5">Total · last {days} days</span><span /><span /><span />
                <span className="sm tnum w5" style={{ textAlign: "right" }}>{usd(sum.spend)}</span>
                <span className="sm tnum w5" style={{ textAlign: "right" }}>{sum.orders}</span>
                <span className="sm tnum w5" style={{ textAlign: "right" }}>{usd(sum.revenue)}</span>
                <span className="sm tnum w5" style={{ textAlign: "right", color: ret == null ? "var(--ink-3)" : ret >= 1 ? "var(--green)" : "var(--red)" }}>{ret == null ? "–" : `${ret.toFixed(2)}×`}</span><span />
              </div>); })()}
          </div></div>
          </>}
        </div>
        {!hasMeta && <Link href={`${base}/integrations`} className="row g8 sm i2" style={{ padding: "10px 14px", borderRadius: 12, background: "var(--tray)" }}><Icon name="facebook" size={14} />Connect Meta to publish campaigns and see their results<Icon name="arrow-r" size={11} /></Link>}
      </div>

      {flip?.toggle && <Modal icon={<Icon name={flip.toggle.on ? "pause" : "play"} size={16} />} title={flip.toggle.on ? "Pause this campaign" : "Switch this campaign on"} sub={flip.name} onClose={() => setFlip(null)} width={440}
        footer={<><button type="button" className="btn quiet" onClick={() => setFlip(null)}>Cancel</button>
          <button type="button" className="btn dark" disabled={busy} onClick={() => start(async () => { const r = await switchPlan(slug, flip.key, !flip.toggle!.on); if (r.error) setErr(r.error); else { setFlip(null); router.refresh(); } })}>
            {busy && <Icon name="spinner" size={13} className="spin" color="#fff" />}{flip.toggle.on ? "Pause it" : `Start spending ${usd(flip.toggle.daily)} a day`}</button></>}>
        <div className="col g8">
          {flip.toggle.on ? <span className="sm i2">Meta stops showing its ads. {flip.toggle.spent ? `${usd(flip.toggle.spent)} spent so far.` : ""}</span>
            : <span className="sm i2">{usd(flip.toggle.daily)} a day for {flip.toggle.days} days, then Meta stops it by itself.</span>}
          {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
        </div>
      </Modal>}
      {creating && <NewCampaign slug={slug} usd={usd} options={options} minBudget={minBudget} onClose={() => setCreating(false)} />}
    </div>
  );
}

/** A campaign of the brand's own, set up the way an ad platform asks: what it sells, who sees it, a daily budget and how long. The ads come next. */
function NewCampaign({ slug, usd, options, minBudget, onClose }: { slug: string; usd: (v: number) => string; options: Plans["options"]; minBudget: number; onClose: () => void }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [f, setF] = useState({ name: "", product: options.products[0]?.title ?? "", audience: options.audiences.find((a) => a.key === "new")?.key ?? options.audiences[0]?.key ?? "new", daily: String(Math.max(5, Math.round(minBudget / 14))), days: 14 });
  const total = (Number(f.daily) || 0) * f.days, ok = Boolean(f.product) && total >= 50;
  const create = () => { setErr(null); start(async () => { const r = await createOwnPlan(slug, { name: f.name, product: f.product, audience: f.audience, budget: total, days: f.days }); if (r.error || !r.key) setErr(r.error ?? "Couldn’t create it"); else router.push(`/brands/${slug}/campaigns/${encodeURIComponent(r.key)}/create`); }); };
  return (
    <Modal icon={<Icon name="megaphone" size={16} />} title="Create campaign" onClose={onClose} width={500}
      footer={<><button type="button" className="btn quiet" onClick={onClose}>Cancel</button><button type="button" className="btn dark" disabled={busy || !ok} onClick={create}>{busy && <Icon name="spinner" size={13} className="spin" color="#fff" />}Next: create ads<Icon name="arrow-r" size={12} color="#fff" /></button></>}>
      <div className="col g12">
        <div className="col g4"><span className="xs i2 w5">Product</span>
          <Combo label="Product" searchText="Search products" value={f.product} onChange={(v) => setF({ ...f, product: v })}
            items={options.products.map((x) => ({ value: x.title, label: x.title, image: x.image, sub: usd(x.price), right: x.stock > 0 ? `${x.stock.toLocaleString("en-US")} in stock` : "Out of stock", ...(x.stock > 0 ? {} : { tone: "warn" as const }) }))} /></div>
        <div className="col g4"><span className="xs i2 w5">Audience</span>
          <Combo label="Audience" searchText="Search audiences" value={f.audience} onChange={(v) => setF({ ...f, audience: v })}
            items={options.audiences.map((x) => ({ value: x.key, label: x.label.split(" · ")[0], icon: x.kind === "warm" ? "repeat" : x.kind === "lookalike" ? "users" : "globe",
              sub: x.kind === "warm" ? "Your own customers" : x.kind === "lookalike" ? "People like your buyers" : x.key === "new" ? "Meta finds them" : "A buyer group from market research",
              ...(x.size ? { right: `${x.size >= 1e6 ? `${(x.size / 1e6).toFixed(1)}M` : x.size.toLocaleString("en-US")}` } : {}) }))} /></div>
        <div className="row g10" style={{ alignItems: "flex-end" }}>
          <label className="col g4 fill"><span className="xs i2 w5">Daily budget</span>
            <span className="input"><span className="i3">$</span><input inputMode="numeric" value={f.daily} onChange={(e) => setF({ ...f, daily: e.target.value.replace(/[^0-9]/g, "").slice(0, 6) })} style={{ border: 0, outline: 0, background: "transparent", font: "inherit", width: "100%" }} /><span className="xs i3">a day</span></span></label>
          <div className="col g4"><span className="xs i2 w5">Run for</span>
            <div className="seg">{[7, 14, 28].map((d) => <button key={d} type="button" className={`o${f.days === d ? " on" : ""}`} style={{ height: 32 }} onClick={() => setF({ ...f, days: d })}>{d} days</button>)}</div></div>
        </div>
        <span className="xs tnum" style={{ color: total >= 50 ? "var(--ink-3)" : "var(--red)" }}>{total >= 50 ? `${usd(total)} in all · nothing is spent until you publish and switch it on` : `At least ${usd(50)} in all`}</span>
        <label className="col g4"><span className="xs i2 w5">Name <span className="i3" style={{ fontWeight: 400 }}>· optional</span></span><input className="input" placeholder="e.g. Christmas · serum" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
      </div>
    </Modal>
  );
}

/**
 * Campaigns as cards, the way Cuttable shows briefs: each one's own ads as pictures, where it stands, and what it has brought back.
 * The switch turns a published campaign on or off; the button is its next step.
 */
function Board({ rows, usd, busy, onFlip, onCreate, empty }: { rows: Row[]; usd: (v: number, cents?: boolean) => string; busy: boolean; onFlip: (r: Row) => void; onCreate: () => void; empty: boolean }) {
  if (!rows.length) return <div className="col g8" style={{ padding: "48px 16px", alignItems: "center" }}>
    <span className="sm i2">{empty ? "No campaigns yet" : "Nothing here"}</span>{empty && <button type="button" className="btn dark sm" onClick={onCreate}><Icon name="plus" size={12} color="#fff" />Create campaign</button>}</div>;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 360px), 1fr))", gap: 16, padding: 16, background: "var(--tray)" }}>
      {rows.map((r) => {
        const s = STATUS[r.status], x = r.results, ret = x && x.spend > 0 ? x.revenue / x.spend : null, more = Math.max(0, r.ads - 4);
        // One picture a slot for each ad it has (ads that share a picture show it each time), empty slots only past its last ad.
        const pics = r.thumbs.length ? Array.from({ length: Math.min(4, Math.max(r.ads, r.thumbs.length)) }, (_, i) => r.thumbs[i] ?? r.thumbs[r.thumbs.length - 1]) : [];
        const go = { href: r.href, target: r.external ? "_blank" : undefined, rel: r.external ? "noreferrer" : undefined };
        return (
          <div key={r.key} className="col" style={{ background: "#fff", borderRadius: 16, boxShadow: "0 0 0 1px var(--line), 0 6px 18px rgba(18,18,18,.04)", overflow: "hidden" }}>
            <div className="row between g8" style={{ padding: "12px 14px 0" }}>
              <span className="row g6 xs w5" style={{ color: s.color }}><span style={{ width: 7, height: 7, borderRadius: 99, background: s.dot }} />{s.label}{r.reason && <span style={{ marginLeft: 4, padding: "0 6px", borderRadius: 4, lineHeight: "18px", fontWeight: 500, background: r.urgent ? "var(--amber-bg)" : "var(--tray-2)", color: r.urgent ? "var(--amber)" : "var(--ink-2)" }}>{r.reason}</span>}</span>
              {r.toggle && <button type="button" role="switch" aria-checked={r.toggle.on} aria-label={r.toggle.on ? "Pause this campaign" : "Switch this campaign on"} className={`switch${r.toggle.on ? " on" : ""}`} disabled={busy} onClick={() => onFlip(r)} style={{ background: r.toggle.on ? "#34C77B" : undefined }}><span className="k" /></button>}
            </div>
            <Link {...go} className="col g2" style={{ padding: "6px 14px 10px" }}>
              <span className="row g6" style={{ fontSize: 15, lineHeight: "21px", fontWeight: 600, color: "var(--ink)" }}><span style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{r.name}</span>{r.external && <Icon name="external" size={12} color="#8B8883" />}</span>
              <span className="xs i3 ell">{r.sub}</span>
            </Link>
            <Link {...go} style={{ padding: "0 14px" }}>
              {pics.length ? <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
                {pics.map((u, i) => (
                  <span key={u + i} style={{ position: "relative", aspectRatio: "4 / 5", borderRadius: 8, overflow: "hidden", background: "var(--tray)", boxShadow: "0 0 0 1px var(--line)" }}>
                    <img src={u.startsWith("/api/assets/") ? `${u}?w=480` : u} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                    {i === 3 && more > 0 && <span style={{ position: "absolute", inset: 0, background: "rgba(18,18,18,.55)", color: "#fff", fontSize: 18, fontWeight: 600, display: "flex", alignItems: "center", justifyContent: "center" }}>+{more}</span>}
                  </span>))}
                {Array.from({ length: Math.max(0, 4 - pics.length) }, (_, i) => <span key={`e${i}`} style={{ aspectRatio: "4 / 5", borderRadius: 8, border: "1px dashed var(--line-2)" }} />)}
              </div>
                : <div className="row g10" style={{ height: 112, borderRadius: 10, border: "1px dashed var(--line-2)", padding: "0 14px" }}>
                  {r.image ? <img src={r.image} alt="" style={{ width: 56, height: 70, borderRadius: 8, objectFit: "cover", boxShadow: "0 0 0 1px var(--line)" }} /> : <Icon name="image" size={18} color="#C9C5BF" />}
                  <span className="col"><span className="sm w5 i2">No ads yet</span><span className="xs i3">Remy makes them from winning competitor ads and your reviews</span></span>
                </div>}
            </Link>
            <div className="row" style={{ margin: "12px 14px 0", borderRadius: 10, background: "var(--tray)" }}>
              {(x ? [["Spent", usd(x.spend)], ["Orders", String(x.orders)], ["Sales", usd(x.revenue)], ["Return", ret == null ? "–" : `${ret.toFixed(2)}×`]] : [["Budget", r.daily ? `${usd(r.daily)}/day` : "–"], ["Ads", r.ads ? String(r.ads) : "–"], ["Results", "Not live yet"]]).map(([k, v], i) => (
                <span key={k} className="col fill" style={{ padding: "8px 10px", borderLeft: i ? "1px solid var(--line)" : undefined, minWidth: 0 }}>
                  <span className="xs i3">{k}</span>
                  <span className="sm w5 tnum ell" style={{ color: k === "Return" && ret != null ? (ret >= 1 ? "var(--green)" : "var(--red)") : k === "Results" ? "var(--ink-3)" : "var(--ink)", fontWeight: k === "Results" ? 400 : 600 }}>{v}</span>
                </span>))}
            </div>
            <div className="row between g8" style={{ padding: "12px 14px 14px", marginTop: "auto" }}>
              <span className="xs i3 tnum">{x && r.daily ? `${usd(r.daily)}/day` : r.review ? `${r.review} new ad${r.review === 1 ? "" : "s"} to review` : ""}</span>
              {r.action ? <Link className={`btn sm${r.status === "recommended" || r.status === "review" || r.status === "ready" ? " dark" : ""}`} href={r.action.href}>{r.action.label}<Icon name="arrow-r" size={11} color={r.status === "recommended" || r.status === "review" || r.status === "ready" ? "#fff" : undefined} /></Link>
                : <Link className="btn sm" {...go}>Open<Icon name={r.external ? "external" : "arrow-r"} size={11} /></Link>}
            </div>
          </div>);
      })}
    </div>
  );
}
