"use client";
/* eslint-disable @next/next/no-img-element -- the ads' own pictures */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/modal";
import { createPortal } from "react-dom";
import { dockRoot } from "@/components/dock-root";
import { Icon } from "@/components/icon";
import { AgentFace } from "@/components/agent";
import type { AdDetail, AdRow, Home, HomeAdvice } from "@/lib/growth/your-ads";
import { adDetail, adHome, deleteAds, moveAds } from "./actions";
import { Compare } from "@/components/compare";
import { Select } from "@/components/select";

type Tab = "all" | "loose" | "in";
type Props = {
  slug: string; currency: string; ads: AdRow[]; homes: Home[]; minBudget: number;
  products: { title: string; image: string | null }[]; audiences: { key: string; label: string }[];
};
type Ask = { kind: "add" | "new"; ids: string[] };
type Note = { text: string; href?: string; link?: string; bad?: boolean };

const TABS: [Tab, string][] = [["all", "All"], ["loose", "Unassigned"], ["in", "In a campaign"]];
const inTab = (a: AdRow, t: Tab) => t === "all" || (t === "loose" ? !a.home : Boolean(a.home));
const thumb = (u: string | null) => (u && /^\/api\/assets\/[0-9a-f-]{36}$/i.test(u) ? `${u}?w=480` : u);
const statusOf = (a: AdRow): [string, string] => (a.live ? ["On Meta", "green"] : a.status === "approved" ? ["Approved", "blue"] : ["To review", ""]);

export function AdsView({ slug, currency, ads, homes, minBudget, products, audiences }: Props) {
  const base = `/brands/${slug}`, router = useRouter();
  const [tab, setTab] = useState<Tab>(() => (ads.some((a) => !a.home) ? "loose" : "all"));
  const [product, setProduct] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [open, setOpen] = useState<AdRow | null>(null);
  const [asking, setAsking] = useState<Ask | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState<string[] | null>(null); // the ads being deleted, waiting for a yes
  const usd = (v: number) => new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(v);

  const shown = useMemo(() => ads.filter((a) => inTab(a, tab) && (!product || a.product === product)), [ads, tab, product]);
  const loose = ads.filter((a) => !a.home);
  const pickedAds = ads.filter((a) => picked.includes(a.id));
  const toggle = (a: AdRow) => { if (!a.live) setPicked((cur) => (cur.includes(a.id) ? cur.filter((x) => x !== a.id) : [...cur, a.id])); };
  // Unassigned ads, by product: Remy's hint for each group, and one press to file them.
  const groups = useMemo(() => {
    const m = new Map<string, AdRow[]>();
    for (const a of loose) if (!a.live) m.set(a.product ?? "", [...(m.get(a.product ?? "") ?? []), a]);
    return [...m].sort((a, b) => b[1].length - a[1].length).slice(0, 3).map(([p, list]) => ({ product: p, list, fits: homes.find((h) => h.product === p && !h.onMeta) ?? null }));
  }, [loose, homes]);

  const remove = async (ids: string[]) => {
    setBusy(true);
    const r = await moveAds(slug, ids, { loose: true }).catch((e: Error) => ({ moved: 0, kept: 0, error: e.message }));
    setBusy(false);
    setNote(r.error ? { text: r.error, bad: true } : { text: `${r.moved} ${r.moved === 1 ? "ad" : "ads"} moved to Unassigned${r.kept ? ` · ${r.kept} on Meta stayed` : ""}` });
    setPicked([]); setOpen(null); router.refresh();
  };
  const drop = async (ids: string[]) => {
    setBusy(true);
    const r = await deleteAds(slug, ids).catch(() => ({ deleted: 0, kept: 0, failed: true }));
    setBusy(false); setDel(null); setPicked([]); setOpen(null);
    setNote("failed" in r ? { text: "Couldn’t delete them — try again.", bad: true } : { text: `${r.deleted} ${r.deleted === 1 ? "ad" : "ads"} deleted${r.kept ? ` · ${r.kept} on Meta stayed` : ""}` });
    router.refresh();
  };
  const free = shown.filter((a) => !a.live), all = free.length > 0 && free.every((a) => picked.includes(a.id));
  const done = (r: { moved: number; kept: number; key?: string; title?: string; error?: string }, made: boolean) => {
    setAsking(null); setPicked([]); setOpen(null);
    if (r.error) { setNote({ text: r.error, bad: true }); return; }
    if (made && r.key) { router.push(`${base}/campaigns/${encodeURIComponent(r.key)}`); return; }
    setNote({ text: `${r.moved} ${r.moved === 1 ? "ad" : "ads"} added to ${r.title ?? "the campaign"}${r.kept ? ` · ${r.kept} on Meta stayed` : ""}`, href: r.key ? `${base}/campaigns/${encodeURIComponent(r.key)}` : undefined, link: "Open campaign" });
    router.refresh();
  };

  const stats: [string, string, Tab | null, string | null][] = [
    [String(ads.length), "ads", "all", null],
    [String(loose.length), "unassigned", "loose", loose.length ? "var(--amber)" : null],
    [String(ads.length - loose.length), "in campaigns", "in", null],
    [String(ads.filter((a) => a.status === "review").length), "to review", null, null],
  ];

  return (
    <div className="scroll" style={{ padding: "22px 24px 96px" }}>
      <div className="col g16">
        <div className="row between g12" style={{ flexWrap: "wrap" }}>
          <div className="col g2">
            <h1 className="h2" style={{ fontWeight: 600 }}>Ads</h1>
            <div className="row" style={{ marginTop: 6, flexWrap: "wrap", rowGap: 6 }}>
              {stats.map(([v, l, t, color], i) => {
                const body = <><span className="tnum" style={{ fontSize: 15, fontWeight: 600, color: color ?? "var(--ink)" }}>{v}</span><span className="xs i3">{l}</span></>;
                const box = { display: "inline-flex", alignItems: "baseline", gap: 6, padding: i ? "0 14px" : "0 14px 0 0", borderLeft: i ? "1px solid var(--line)" : undefined } as const;
                return t ? <button key={l} type="button" onClick={() => setTab(t)} style={{ ...box, background: "none", border: 0, borderLeft: box.borderLeft, cursor: "pointer" }}>{body}</button> : <span key={l} style={box}>{body}</span>;
              })}
            </div>
          </div>
          <Link className="btn dark" href={`${base}/campaigns/new`}><Icon name="plus" size={13} color="#fff" />Make ads</Link>
        </div>

        {groups.length > 0 && tab !== "in" && (
          <div className="card col" style={{ overflow: "hidden" }}>
            {groups.map((g, i) => (
              <div key={g.product} className="row g10" style={{ padding: "10px 14px", borderTop: i ? "1px solid var(--line)" : undefined, flexWrap: "wrap" }}>
                <AgentFace kind="builder" size={20} />
                <span className="sm"><span className="w5 tnum">{g.list.length}</span> unassigned · <span className="w5">{g.product || "No product"}</span></span>
                {g.fits && <span className="xs i3 ell" style={{ maxWidth: 320 }}>fits {g.fits.title}</span>}
                <span className="fill" />
                <button type="button" className="btn sm" onClick={() => setAsking({ kind: "add", ids: g.list.map((a) => a.id) })}>Add to campaign</button>
                <button type="button" className="btn dark sm" onClick={() => setAsking({ kind: "new", ids: g.list.map((a) => a.id) })}><Icon name="plus" size={11} color="#fff" />New campaign</button>
              </div>))}
          </div>)}

        <div className="card" style={{ overflow: "hidden" }}>
          <div className="row g10" style={{ padding: "10px 12px", borderBottom: "1px solid var(--line)", flexWrap: "wrap" }}>
            <div className="seg" role="tablist" aria-label="Which ads">
              {TABS.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={`o${tab === k ? " on" : ""}`} onClick={() => setTab(k)}>{label}<span className="tnum" style={{ color: "var(--ink-3)" }}>{ads.filter((a) => inTab(a, k)).length}</span></button>)}
            </div>
            <span className="fill" />
            {free.length > 0 && <button type="button" className="btn quiet sm" onClick={() => setPicked(all ? [] : free.map((a) => a.id))}>{all ? "Clear" : `Pick all ${free.length}`}</button>}
            <Select size="sm" label="Product" value={product} onChange={setProduct} width={260}
              items={[{ value: "", label: "All products", icon: "box" }, ...[...new Set(ads.map((a) => a.product).filter((p): p is string => Boolean(p)))]
                .map((p) => ({ value: p, label: p, image: products.find((x) => x.title === p)?.image ?? null, icon: "box" as const }))]} />
          </div>
          {shown.length ? (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 18, padding: 16 }}>
              {shown.map((a) => {
                const on = picked.includes(a.id), [st, tone] = statusOf(a);
                return (
                  <div key={a.id} className="col g6" style={{ minWidth: 0 }}>
                    <div style={{ position: "relative", aspectRatio: "4 / 5", borderRadius: 12, overflow: "hidden", background: "var(--tray)", boxShadow: on ? "0 0 0 2px var(--ink)" : "0 0 0 1px var(--line)" }}>
                      <button type="button" onClick={() => setOpen(a)} aria-label={`Open ${a.headline || a.hook}`} style={{ position: "absolute", inset: 0, padding: 0, background: "none", border: 0 }}>
                        {a.picture ? <img src={thumb(a.picture) ?? ""} alt="" loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                          : a.video ? <video src={a.video} muted playsInline preload="metadata" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                            : <span className="col" style={{ height: "100%", alignItems: "center", justifyContent: "center" }}><Icon name="image" size={20} color="#B5B2AC" /></span>}
                      </button>
                      <button type="button" aria-pressed={on} disabled={a.live} onClick={() => toggle(a)} title={a.live ? "On Meta — it stays in its campaign" : on ? "Picked" : "Pick"}
                        style={{ position: "absolute", left: 8, top: 8, width: 22, height: 22, borderRadius: 7, background: on ? "var(--ink)" : "rgba(255,255,255,.92)", boxShadow: on ? "none" : "0 0 0 1px var(--line-2)", display: "flex", alignItems: "center", justifyContent: "center", cursor: a.live ? "default" : "pointer" }}>
                        {on ? <Icon name="check" size={12} color="#fff" /> : a.live ? <Icon name="lock" size={11} color="var(--ink-3)" /> : null}</button>
                      {a.format !== "static" && <span className="row g4" style={{ position: "absolute", right: 8, top: 8, height: 20, padding: "0 7px", borderRadius: 6, background: "rgba(18,18,18,.78)", color: "#fff", fontSize: 10.5 }}>
                        <Icon name={a.format === "carousel" ? "copy" : "video"} size={10} color="#fff" />{a.format === "carousel" ? `${a.cards || 3} cards` : "Video"}</span>}
                    </div>
                    <span className="sm w5 i1 ell" title={a.headline || a.hook}>{a.headline || a.hook}</span>
                    <span className="row g6" style={{ minWidth: 0 }}>
                      {a.home ? <Link className="lnk xs i2 ell" href={`${base}/campaigns/${encodeURIComponent(a.home.key)}`} title={a.home.title} style={{ minWidth: 0 }}>{a.home.title}</Link>
                        : <span className="pill amber" style={{ height: 20, fontSize: 11 }}>Unassigned</span>}
                      <span className="fill" />
                      <span className={`pill ${tone}`} style={{ height: 20, fontSize: 11, flexShrink: 0 }}>{st}</span>
                    </span>
                  </div>);
              })}
            </div>
          ) : (
            <div className="col g8" style={{ padding: "36px 16px", alignItems: "center", textAlign: "center" }}>
              <span className="sm i3">{tab === "loose" ? "Every ad is in a campaign" : "No ads yet"}</span>
              {tab !== "in" && <Link className="btn sm" href={`${base}/campaigns/new`}><Icon name="plus" size={12} />Make ads</Link>}
            </div>)}
        </div>
      </div>

      {picked.length > 0 && (
        <div className="row g8" role="toolbar" aria-label="Picked ads" style={{ position: "fixed", left: "50%", bottom: 22, transform: "translateX(-50%)", zIndex: 50, padding: "8px 8px 8px 16px", borderRadius: 14, background: "#121212", color: "#fff", boxShadow: "0 18px 50px rgba(18,18,18,.32)", flexWrap: "wrap", maxWidth: "calc(100vw - 32px)" }}>
          <span className="sm w5 tnum">{picked.length} picked</span>
          <span className="fill" style={{ minWidth: 12 }} />
          <button type="button" className="btn sm" onClick={() => setAsking({ kind: "add", ids: picked })}>Add to campaign</button>
          <button type="button" className="btn sm" onClick={() => setAsking({ kind: "new", ids: picked })}><Icon name="plus" size={11} />New campaign</button>
          {pickedAds.some((a) => a.home) && <button type="button" className="btn sm" disabled={busy} onClick={() => remove(picked)}>Take out of campaign</button>}
          <button type="button" className="btn sm" onClick={() => setDel(picked)}><Icon name="trash" size={12} />Delete</button>
          <button type="button" className="btn quiet sm" style={{ color: "rgba(255,255,255,.7)" }} onClick={() => setPicked([])}>Clear</button>
        </div>)}

      {note && <Toast note={note} onClose={() => setNote(null)} />}
      {open && <Sheet key={open.id} slug={slug} usd={usd} ad={open} base={base} busy={busy} onClose={() => setOpen(null)} onAdd={() => setAsking({ kind: "add", ids: [open.id] })} onNew={() => setAsking({ kind: "new", ids: [open.id] })} onRemove={() => remove([open.id])} onDelete={() => setDel([open.id])} />}
      {del && (
        <Modal icon={<Icon name="trash" size={16} />} title={`Delete ${del.length} ${del.length === 1 ? "ad" : "ads"}?`} onClose={() => setDel(null)} width={460}
          footer={<><span className="fill" /><button type="button" className="btn" onClick={() => setDel(null)}>Cancel</button>
            <button type="button" className="btn dark" style={{ background: "var(--red)", borderColor: "var(--red)" }} disabled={busy} onClick={() => drop(del)}>
              {busy && <Icon name="spinner" size={12} className="spin" color="#fff" />}Delete {del.length === 1 ? "it" : del.length}</button></>}>
          <div className="col g8">
            {[["blocked", "Can’t be undone"], ["image", "Their pictures stay in Brand assets"], ["megaphone", "Ads on Meta stay in their campaign"]].map(([ic, t]) => (
              <span key={t} className="row g8 sm"><Icon name={ic as "blocked"} size={14} color="var(--ink-3)" />{t}</span>))}
          </div>
        </Modal>)}
      {asking && <File key={`${asking.kind}:${asking.ids.join(",")}`} slug={slug} ask={asking} ads={ads} homes={homes} products={products} audiences={audiences} minBudget={minBudget} usd={usd}
        onClose={() => setAsking(null)} onDone={done} />}
    </div>
  );
}

/** One ad, large: its picture (against the style it was recreated from), how it did on Meta, its words, where it is, and where it can go. */
function Sheet({ slug, usd, ad, base, busy, onClose, onAdd, onNew, onRemove, onDelete }: {
  slug: string; usd: (v: number) => string; ad: AdRow; base: string; busy: boolean; onClose: () => void; onAdd: () => void; onNew: () => void; onRemove: () => void; onDelete: () => void;
}) {
  const [st, tone] = statusOf(ad);
  const [d, setD] = useState<AdDetail | null>(null);
  useEffect(() => { let live = true; adDetail(slug, ad.id).then((x) => { if (live) setD(x); }, () => undefined); return () => { live = false; }; }, [slug, ad.id]);
  const r = d?.results ?? null, n = (v: number) => Math.round(v).toLocaleString("en-US");
  const tiles: [string, string][] = r ? [
    [usd(r.spend), "spent"], [n(r.impressions), "shown"], [`${n(r.clicks)}${r.ctr != null ? ` · ${(r.ctr * 100).toFixed(1)}%` : ""}`, "clicks"],
    [n(r.orders), "orders"], [usd(r.revenue), "sales"], [r.roas != null ? `${r.roas.toFixed(1)}×` : "—", "back per $1"],
  ] : [];
  return (
    <Modal icon={<Icon name="image" size={16} />} title={ad.headline || ad.hook || "Ad"} sub={ad.product ?? undefined} onClose={onClose} width={860}
      footer={<>
        {!ad.live && <button type="button" className="btn quiet ic" disabled={busy} onClick={onDelete} title="Delete" aria-label="Delete"><Icon name="trash" size={14} /></button>}
        {ad.home && !ad.live && <button type="button" className="btn quiet" disabled={busy} onClick={onRemove}>Take out of campaign</button>}
        <span className="fill" />
        {ad.live ? <Link className="btn dark" href={`${base}/campaigns/${encodeURIComponent(ad.home!.key)}`}>Open campaign<Icon name="arrow-r" size={12} color="#fff" /></Link> : <>
          <button type="button" className="btn" onClick={onNew}><Icon name="plus" size={12} />New campaign</button>
          <button type="button" className="btn dark" onClick={onAdd}>{ad.home ? "Move to another campaign" : "Add to campaign"}</button>
        </>}
      </>}>
      <div className="row top g20" style={{ flexWrap: "wrap" }}>
        <div className="col g6" style={{ width: 320, flexShrink: 0 }}>
          {d?.before && ad.picture && !ad.video ? <Compare before={d.before.image} after={ad.picture} labels={["Template", "Yours"]} />
            : <div style={{ aspectRatio: "4 / 5", borderRadius: 14, overflow: "hidden", background: "var(--tray)", boxShadow: "0 0 0 1px var(--line)" }}>
              {ad.video ? <video src={ad.video} controls playsInline style={{ width: "100%", height: "100%", objectFit: "cover", display: "block", background: "#000" }} />
                : ad.picture ? <img src={ad.picture} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} /> : null}
            </div>}
          {d?.before && !ad.video && <span className="xs i3">Drag to compare with “{d.before.name}”</span>}
        </div>
        <div className="col g16 fill" style={{ minWidth: 260 }}>
          <div className="row g8" style={{ flexWrap: "wrap" }}>
            {ad.home ? <Link className="lnk sm" href={`${base}/campaigns/${encodeURIComponent(ad.home.key)}`}>{ad.home.title}</Link> : <span className="pill amber">Unassigned</span>}
            <span className={`pill ${tone}`}>{st}</span>
            {r?.status && <span className={`pill ${r.status === "ACTIVE" ? "green" : ""}`}>{r.status === "ACTIVE" ? "Running" : r.status.charAt(0) + r.status.slice(1).toLowerCase().replace(/_/g, " ")}</span>}
          </div>
          <div className="col g8">
            <span className="xs i3">Results on Meta</span>
            {!d ? <span className="row g6 xs i3"><Icon name="spinner" size={12} className="spin" />Reading them…</span>
              : r ? <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
                {tiles.map(([v, l]) => <div key={l} className="col" style={{ padding: "8px 10px", borderRadius: 10, background: "var(--tray)" }}>
                  <span className="tnum" style={{ fontSize: 15, fontWeight: 600 }}>{v}</span><span className="xs i3">{l}</span></div>)}
              </div>
                : <span className="sm i2">{d.live ? "On Meta — no results yet" : "Not on Meta yet"}{d.score != null ? <> · Otto <span className={`w5 ${d.passed ? "c-green" : "c-amber"}`}>{d.score} of 100</span></> : null}</span>}
            {r && d?.score != null && <span className="xs i3">Otto scored the picture {d.score} of 100</span>}
          </div>
          {ad.text && <div className="col g4"><span className="xs i3">Text above the ad</span><span className="sm" style={{ whiteSpace: "pre-wrap" }}>{ad.text}</span></div>}
          <div className="row g20">
            <div className="col g4 fill"><span className="xs i3">Headline</span><span className="sm w5">{ad.headline || "—"}</span></div>
            <div className="col g4"><span className="xs i3">Button</span><span className="sm">{ad.cta}</span></div>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/** Add ads to a campaign (Remy's pick first) or set up a new one for them (Remy fills it in; the brand can change anything). */
function File({ slug, ask, ads, homes, products, audiences, minBudget, usd, onClose, onDone }: {
  slug: string; ask: Ask; ads: AdRow[]; homes: Home[]; products: { title: string; image: string | null }[]; audiences: { key: string; label: string }[]; minBudget: number;
  usd: (v: number) => string; onClose: () => void; onDone: (r: { moved: number; kept: number; key?: string; title?: string; error?: string }, made: boolean) => void;
}) {
  const [advice, setAdvice] = useState<HomeAdvice | null>(null);
  const [failed, setFailed] = useState(false);
  const [key, setKey] = useState("");
  const [form, setForm] = useState<{ name: string; product: string; audience: string; budget: number; days: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    adHome(slug, ask.ids).then((r) => { if (!live) return; setAdvice(r); setKey(r.best?.key ?? ""); if (r.fresh) setForm({ name: r.fresh.name, product: r.fresh.product, audience: r.fresh.audience, budget: r.fresh.budget, days: r.fresh.days }); },
      () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [slug, ask.ids]);
  const these = useMemo(() => ads.filter((a) => ask.ids.includes(a.id)), [ads, ask.ids]), n = these.length;
  const list = useMemo(() => {
    const already = new Set(these.map((a) => a.home?.key).filter(Boolean));
    const ok = homes.filter((h) => !(already.size === 1 && already.has(h.key)));
    const best = advice?.best ? ok.find((h) => h.key === advice.best!.key) : null;
    const prods = new Set(these.map((a) => a.product));
    return [...(best ? [best] : []), ...ok.filter((h) => h !== best && prods.has(h.product)), ...ok.filter((h) => h !== best && !prods.has(h.product))];
  }, [homes, advice, these]);
  const pick = key || list[0]?.key || "";
  const go = async () => {
    setSaving(true); setErr(null);
    const r = await moveAds(slug, ask.ids, ask.kind === "add" ? { key: pick } : { make: form! }).catch((e: Error) => ({ moved: 0, kept: 0, error: e.message.slice(0, 160) }));
    setSaving(false);
    if (r.error && !r.moved) { setErr(r.error); return; }
    onDone(r, ask.kind === "new");
  };
  const field = { height: 34, padding: "0 10px", borderRadius: 8, border: "1px solid var(--line-2)", background: "#fff", font: "inherit", width: "100%" } as const;

  return (
    <Modal icon={<Icon name={ask.kind === "add" ? "megaphone" : "plus"} size={16} />} title={ask.kind === "add" ? `Add ${n} ${n === 1 ? "ad" : "ads"} to a campaign` : `New campaign for ${n} ${n === 1 ? "ad" : "ads"}`}
      sub={ask.kind === "new" ? "Nothing is spent until you approve the budget and publish it" : undefined} onClose={onClose} width={560}
      footer={<>
        <span className="fill" />
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn dark" disabled={saving || !advice || (ask.kind === "add" ? !pick : !form?.product || !form.audience)} onClick={go}>
          {saving && <Icon name="spinner" size={12} className="spin" color="#fff" />}{ask.kind === "add" ? `Add ${n === 1 ? "it" : `${n} ads`}` : "Create campaign"}</button>
      </>}>
      <div className="col g14">
        <div className="row g6" style={{ flexWrap: "wrap" }}>
          {these.slice(0, 6).map((a) => <span key={a.id} style={{ width: 44, height: 55, borderRadius: 7, overflow: "hidden", background: "var(--tray)", boxShadow: "0 0 0 1px var(--line)" }}>
            {a.picture && <img src={thumb(a.picture) ?? ""} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />}</span>)}
          {n > 6 && <span className="xs i3" style={{ alignSelf: "center" }}>+{n - 6}</span>}
        </div>
        {!advice && !failed && <span className="row g8 sm i2"><Icon name="spinner" size={13} className="spin" />Remy is reading the ads…</span>}
        {failed && <span className="sm c-amber">Remy couldn’t read them — try again.</span>}
        {advice && ask.kind === "add" && (list.length ? (
          <div className="col" role="radiogroup" aria-label="Campaign" style={{ borderRadius: 12, boxShadow: "0 0 0 1px var(--line)", overflow: "hidden", maxHeight: 320, overflowY: "auto" }}>
            {list.map((h, i) => {
              const on = h.key === pick, best = advice.best?.key === h.key;
              return (
                <button key={h.key} type="button" role="radio" aria-checked={on} onClick={() => setKey(h.key)} className="row g10"
                  style={{ padding: "10px 12px", textAlign: "left", background: on ? "var(--tray)" : "#fff", borderTop: i ? "1px solid var(--line)" : undefined }}>
                  <span style={{ width: 16, height: 16, borderRadius: 99, flexShrink: 0, boxShadow: on ? "inset 0 0 0 5px var(--ink)" : "inset 0 0 0 1.5px var(--line-2)" }} />
                  <span className="col fill" style={{ minWidth: 0 }}>
                    <span className="row g6"><span className="sm w5 ell">{h.title}</span>{best && <span className="pill blue" style={{ height: 20, fontSize: 11, flexShrink: 0 }}><AgentFace kind="builder" size={12} />Remy’s pick</span>}</span>
                    <span className="xs i3 ell">{best && advice.best?.why ? advice.best.why : [h.product, h.who, `${h.ads} ads`, h.onMeta ? "on Meta" : null].filter(Boolean).join(" · ")}</span>
                  </span>
                </button>);
            })}
          </div>
        ) : <span className="sm i3">No campaign yet — make a new one for them.</span>)}
        {advice && ask.kind === "new" && form && (
          <div className="col g12">
            <span className="row g8 xs i2" style={{ padding: "8px 10px", borderRadius: 10, background: "var(--tray)" }}><AgentFace kind="builder" size={16} />{advice.fresh?.why}</span>
            <label className="col g6"><span className="sm w5">Name</span><input value={form.name} maxLength={80} onChange={(e) => setForm({ ...form, name: e.target.value })} style={field} /></label>
            <label className="col g6"><span className="sm w5">Product</span>
              <Select label="Product" value={form.product} onChange={(product) => setForm({ ...form, product })} width="100%" items={products.map((p) => ({ value: p.title, label: p.title, image: p.image, icon: "box" as const }))} /></label>
            <label className="col g6"><span className="sm w5">Who sees it</span>
              <Select label="Who sees it" value={form.audience} onChange={(audience) => setForm({ ...form, audience })} width="100%" items={audiences.map((a) => ({ value: a.key, label: a.label, icon: "users" as const }))} /></label>
            <div className="row g12">
              <label className="col g6 fill"><span className="sm w5">Budget in all</span>
                <input type="number" min={50} step={10} value={form.budget} onChange={(e) => setForm({ ...form, budget: Number(e.target.value) })} style={field} /></label>
              <label className="col g6 fill"><span className="sm w5">Days</span>
                <input type="number" min={3} max={90} value={form.days} onChange={(e) => setForm({ ...form, days: Number(e.target.value) })} style={field} /></label>
            </div>
            <span className="xs i3 tnum">{form.days > 0 ? `${usd(form.budget / form.days)} a day` : ""}{form.budget < minBudget ? ` · Meta learns which ads work from about ${usd(minBudget)}` : ""}</span>
          </div>)}
        {err && <span className="sm c-amber">{err}</span>}
      </div>
    </Modal>
  );
}

function Toast({ note, onClose }: { note: Note; onClose: () => void }) {
  useEffect(() => { const t = setTimeout(onClose, note.bad ? 9000 : 7000); return () => clearTimeout(t); }, [note, onClose]);
  const root = dockRoot();
  if (!root) return null;
  return createPortal(
    <div role="status" aria-live="polite" className="row g10 rise" style={{ padding: "12px 16px", borderRadius: 16, background: "#121212", color: "#fff", boxShadow: "0 18px 50px rgba(18,18,18,.32)" }}>
      <Icon name={note.bad ? "warning-circle" : "check-circle"} size={16} weight="fill" color={note.bad ? "#FF9B73" : "#6EE7A8"} />
      <span className="sm">{note.text}</span>
      {note.href && <Link className="sm w5" href={note.href} style={{ color: "#fff", textDecoration: "underline" }}>{note.link ?? "Open"}</Link>}
      <button type="button" onClick={onClose} aria-label="Dismiss" style={{ color: "rgba(255,255,255,.6)" }}><Icon name="x" size={13} /></button>
    </div>, root);
}
