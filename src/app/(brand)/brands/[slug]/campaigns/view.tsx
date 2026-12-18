"use client";
/* eslint-disable @next/next/no-img-element -- product photos from the store */
import { useMemo, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { Modal } from "@/components/modal";
import { RangeTabs } from "@/components/ui";
import { deletePlan, switchPlan } from "./actions";
import { AdNets, type AdNet } from "./channels";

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
  onMeta?: boolean; // a Kaviar campaign with a campaign on Meta (deleted there too)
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
const COLS = "40px minmax(220px, 2.6fr) 124px 56px 88px 80px 60px 88px 64px 140px";

type Props = { slug: string; currency: string; days: number; rows: Row[]; connected: Record<AdNet, boolean> };
export function CampaignsView({ slug, currency, days, rows, connected }: Props) {
  const base = `/brands/${slug}`, router = useRouter();
  const [busy, start] = useTransition();
  const [tab, setTab] = useState<Tab>("all");
  const [q, setQ] = useState("");
  const [view, setView] = useState<"board" | "table">("table"); // rows by default, cards on request
  const [flip, setFlip] = useState<Row | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [net, setNet] = useState<AdNet | null>(null);
  const [menu, setMenu] = useState<string | null>(null); // the row whose ⋯ menu is open
  const [del, setDel] = useState<Row | null>(null); // the campaign being deleted
  const ask = (r: Row) => { setMenu(null); setErr(null); setDel(r); };
  const createHref = `${base}/campaigns/new${net ? `?ads=${net}` : ""}`;
  const create = () => router.push(createHref); // a new campaign starts as a conversation with Remy
  const usd = (v: number, cents = false) => new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: cents ? 2 : 0, minimumFractionDigits: 0 }).format(v);
  const shown = useMemo(() => rows.filter((r) => inTab(r, tab) && (!q || `${r.name} ${r.sub}`.toLowerCase().includes(q.toLowerCase()))), [rows, tab, q]);
  const sum = shown.reduce((a, r) => (r.results ? { spend: a.spend + r.results.spend, orders: a.orders + r.results.orders, revenue: a.revenue + r.results.revenue } : a), { spend: 0, orders: 0, revenue: 0 });
  const back = (spend: number, revenue: number) => (spend > 0 ? revenue / spend : null);

  return (
    <div className="scroll" style={{ padding: "22px 24px 48px" }}>
      <div className="col g16">
        <div className="row between g12" style={{ flexWrap: "wrap" }}>
          <div className="col g2">
            <h1 className="h2" style={{ fontWeight: 600 }}>Ad Campaigns</h1>
            {(() => {
              // The account at a glance: a number and its label each, divided by thin lines — not a sentence.
              const running = rows.filter((r) => r.status === "active").length, waiting = rows.reduce((k, r) => k + (r.status === "review" ? r.review : 0), 0);
              const stats: [string, string, string | null, Tab | null][] = [
                [String(rows.length), "campaigns", null, "all"],
                [String(running), "running", running ? "var(--green)" : null, "active"],
                [String(waiting), "ads to review", waiting ? "var(--amber)" : null, null],
                [usd(rows.reduce((k, r) => k + (r.results?.spend ?? 0), 0)), `spent · ${days} days`, null, null],
              ];
              return (
                <div className="row" style={{ marginTop: 6, flexWrap: "wrap", rowGap: 6 }}>
                  {stats.map(([v, l, color, t], i) => {
                    const body = <><span className="tnum" style={{ fontSize: 15, fontWeight: 600, color: color ?? "var(--ink)" }}>{v}</span><span className="xs i3">{l}</span></>;
                    const box = { display: "inline-flex", alignItems: "baseline", gap: 6, padding: i ? "0 14px" : "0 14px 0 0", borderLeft: i ? "1px solid var(--line)" : undefined } as const;
                    return t ? <button key={l} type="button" onClick={() => setTab(t)} style={{ ...box, background: "none", border: 0, borderLeft: box.borderLeft, cursor: "pointer" }}>{body}</button> : <span key={l} style={box}>{body}</span>;
                  })}
                </div>);
            })()}
          </div>
          <Link className="btn dark" href={`${base}/campaigns/new${net ? `?ads=${net}` : ""}`}><Icon name="plus" size={13} color="#fff" />Create campaign</Link>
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
          {view === "board" ? <Board rows={shown} usd={usd} busy={busy} onFlip={(r) => { setErr(null); setFlip(r); }} onDelete={ask} onCreate={create} empty={!rows.length} nets={shown.length === 0 ? <AdPick slug={slug} connected={connected} value={net} onChange={setNet} /> : null} /> : <>

          <div style={{ overflowX: "auto" }}><div style={{ minWidth: 1000 }}>
            <div style={{ display: "grid", gridTemplateColumns: COLS, gap: 10, padding: "0 12px", minHeight: 36, alignItems: "center", borderBottom: "1px solid var(--line)", background: "var(--tray)" }}>
              {["On", "Campaign", "Delivery", "Ads", "Budget", "Spent", "Orders", "Sales", "Return", ""].map((h, i) => (
                <span key={i} className="xs i3" style={{ textAlign: i >= 3 && i <= 8 ? "right" : "left" }} title={h === "Return" ? "Sales from this campaign ÷ what it spent" : h === "Orders" || h === "Sales" ? "Shopify orders that came from this campaign’s ads" : undefined}>{h}</span>))}
            </div>
            {shown.length === 0 && <div className="col g16" style={{ padding: "48px 16px", alignItems: "center" }}>
              {!rows.length && <AdPick slug={slug} connected={connected} value={net} onChange={setNet} />}
              <span className="sm i2">{rows.length ? "Nothing here" : "No campaigns yet"}</span>
              {!rows.length && <Link className="btn dark sm" href={createHref}><Icon name="plus" size={12} color="#fff" />Create campaign</Link>}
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
                <span className="row g4" style={{ justifyContent: "flex-end", position: "relative" }}>{r.action ? <Link className={`btn sm${r.status === "recommended" ? " dark" : ""}`} href={r.action.href}>{r.action.label}</Link> : <Link className="btn quiet sm" href={r.href} target={r.external ? "_blank" : undefined} rel={r.external ? "noreferrer" : undefined}>Open<Icon name={r.external ? "external" : "arrow-r"} size={11} /></Link>}
                  {!r.external ? <button type="button" className="btn quiet sm ic" aria-label={`More for ${r.name}`} onClick={() => setMenu(menu === r.key ? null : r.key)} style={{ width: 28, padding: 0 }}><Icon name="more" size={15} /></button> : <span style={{ width: 28 }} />}
                  {menu === r.key && <RowMenu row={r} onDelete={ask} onClose={() => setMenu(null)} />}</span>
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
        {!connected.meta && <Link href={`${base}/integrations`} className="row g8 sm i2" style={{ padding: "10px 14px", borderRadius: 12, background: "var(--tray)" }}><Icon name="facebook" size={14} />Connect Meta to publish campaigns and see their results<Icon name="arrow-r" size={11} /></Link>}
      </div>

      {del && <Modal icon={<Icon name="trash" size={16} color="var(--red)" />} title="Delete this campaign?" sub={del.name} onClose={() => setDel(null)} width={460}
        footer={<><button type="button" className="btn quiet" onClick={() => setDel(null)}>Cancel</button>
          <button type="button" className="btn" disabled={busy || del.status === "active"} style={{ background: "var(--red)", color: "#fff", borderColor: "var(--red)" }}
            onClick={() => start(async () => { const r = await deletePlan(slug, del.key); if (r.error) setErr(r.error); else { setDel(null); router.refresh(); } })}>
            {busy && <Icon name="spinner" size={13} className="spin" color="#fff" />}Delete</button></>}>
        <div className="col g6">
          {(del.status === "active"
            ? [["warning", "Running on Meta — switch it off first"]]
            : [
              ...(del.ads ? [["trash", `${del.ads} ad${del.ads === 1 ? "" : "s"} deleted`]] : []),
              ...(del.onMeta ? [["facebook", "Deleted on Meta too · can’t be switched back on"], ["chart-bar", "Its results stay in Ads Manager"]] : []),
              ...(del.status === "recommended" ? [["blocked", "Kaviar won’t suggest it again"]] : []),
              ["image", "Pictures stay in Brand assets"],
            ]).map(([i, t]) => <span key={t} className="row g8 sm i2"><Icon name={i as "trash"} size={14} color={i === "trash" || i === "warning" ? "var(--red)" : "var(--ink-3)"} />{t}</span>)}
          {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
        </div>
      </Modal>}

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
    </div>
  );
}

/**
 * Campaigns as cards, the way Cuttable shows briefs: each one's own ads as pictures, where it stands, and what it has brought back.
 * The switch turns a published campaign on or off; the button is its next step.
 */
/** A campaign's ⋯ menu: what can be done to it beyond its main button. A click anywhere else closes it. */
function RowMenu({ row, onDelete, onClose }: { row: Row; onDelete: (r: Row) => void; onClose: () => void }) {
  return (
    <>
      <button type="button" aria-label="Close" onClick={onClose} style={{ position: "fixed", inset: 0, background: "transparent", border: 0, zIndex: 20, cursor: "default" }} />
      <span className="col" style={{ position: "absolute", right: 0, top: "calc(100% + 4px)", zIndex: 21, minWidth: 190, padding: 4, borderRadius: 10, background: "#fff", boxShadow: "0 0 0 1px var(--line), 0 10px 28px rgba(18,18,18,.12)" }}>
        <button type="button" className="row g8 sm hv" onClick={() => onDelete(row)} style={{ height: 34, padding: "0 10px", borderRadius: 7, color: "var(--red)", textAlign: "left" }}>
          <Icon name="trash" size={14} color="var(--red)" />Delete campaign</button>
      </span>
    </>);
}

function AdPick({ slug, connected, value, onChange }: { slug: string; connected: Record<AdNet, boolean>; value: AdNet | null; onChange: (id: AdNet) => void }) {
  return (
    <div className="col g8" style={{ alignItems: "center" }}>
      <span className="xs i3">Run the ads on</span>
      <AdNets slug={slug} connected={connected} value={value} onChange={onChange} />
    </div>
  );
}

function Board({ rows, usd, busy, onFlip, onDelete, onCreate, empty, nets }: { rows: Row[]; usd: (v: number, cents?: boolean) => string; busy: boolean; onFlip: (r: Row) => void; onDelete: (r: Row) => void; onCreate: () => void; empty: boolean; nets?: ReactNode }) {
  if (!rows.length) return <div className="col g16" style={{ padding: "48px 16px", alignItems: "center" }}>
    {empty && nets}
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
              <span className="row g6"><span className="xs i3 tnum">{x && r.daily ? `${usd(r.daily)}/day` : r.review ? `${r.review} new ad${r.review === 1 ? "" : "s"} to review` : ""}</span>
                {!r.external && <button type="button" className="btn quiet sm ic" aria-label={`Delete ${r.name}`} title="Delete campaign" onClick={() => onDelete(r)} style={{ width: 26, height: 26, padding: 0 }}><Icon name="trash" size={13} color="var(--ink-3)" /></button>}</span>
              {r.action ? <Link className={`btn sm${r.status === "recommended" || r.status === "review" || r.status === "ready" ? " dark" : ""}`} href={r.action.href}>{r.action.label}<Icon name="arrow-r" size={11} color={r.status === "recommended" || r.status === "review" || r.status === "ready" ? "#fff" : undefined} /></Link>
                : <Link className="btn sm" {...go}>Open<Icon name={r.external ? "external" : "arrow-r"} size={11} /></Link>}
            </div>
          </div>);
      })}
    </div>
  );
}
