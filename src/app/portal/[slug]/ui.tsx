"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { Modal } from "@/components/modal";
import { Select } from "@/components/select";
import { Icon, type IconName } from "@/components/icon";
import { AgentFace } from "@/components/agent";
import { FIELDS, FIELD_LABEL, itemsOf, type Field, type Item, type Mapping, type Table } from "@/lib/portal/items";
import type { Step, StepKey } from "@/lib/portal/setup";
import type { NoCost } from "@/lib/portal/products";
import type { BrandGoals } from "@/lib/db/schema";
import type { Scan, Voice } from "@/lib/portal/scan";
import type { ShopifyStart } from "@/lib/shopify/apps";
import { addSocial, askIris, checkSite, importFound, keepPhotos, saveVoice, readSheet, readSite, readSocialAgain, removeMaterial, removeSocial, saveCostList, saveGoals, saveSheet, saveSite, uploadMaterials } from "./actions";
import { compact, detect, platformOf, type Social, shownHandle } from "@/lib/portal/socials";
import { SocialMark } from "./social-mark";

type Way = "shopify" | "sheet" | "site";
export type Shop = { connected: boolean; shop: string | null; products: number; start: ShopifyStart };
export type Files = { logos: number; books: number; photos: number; videos: number; logo?: string | null; logoFrom?: string | null; photosFromSite?: number };
type Ctx = { slug: string; brand: string; currency: string; website: string | null; shopify: Shop; noCost: NoCost[]; files: Files; goals: BrandGoals | null; socials: Social[]; scan: Scan | null; voice: Voice | null };

const fmt = (v: number | null | undefined, currency: string) => v == null ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: v % 1 ? 2 : 0 }).format(v);
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------- Today: setup

const STEP_ICON: Record<StepKey, IconName> = { products: "box", costs: "receipt", voice: "msg", materials: "image", socials: "users", goals: "target" };

export type PortalCtx = Ctx;
export function Setup({ steps, ...ctx }: Ctx & { steps: Step[] }) {
  const [open, setOpen] = useState<StepKey | Way | null>(null);
  const [busy, start] = useTransition();
  const [doing, setDoing] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const done = steps.filter((s) => s.done).length;
  const products = steps.find((s) => s.key === "products")?.done;
  const { scan } = ctx;
  const host = scan ? new URL(scan.site).hostname.replace(/^www\./, "") : null;
  const running = Boolean(scan && [scan.info, scan.products, scan.photos, scan.voice].some((p) => p?.status === "running"));
  const facts = scan ? [scan.info.category, scan.info.markets.join(", "), scan.info.currency, scan.products.shopify ? "Shopify store" : scan.info.platform].filter(Boolean) : [];
  const run = (key: string, fn: () => Promise<{ error?: string }>) => { setErr(null); setDoing(key); start(async () => { const r = await fn(); if (r.error) setErr(r.error); setDoing(null); }); };
  const spin = (text: string) => <span className="row g6"><Icon name="spinner" size={12} className="spin" />{text}</span>;
  const assets = `/portal/${ctx.slug}/assets`;
  const reading = ctx.socials.filter((x) => x.status === "reading");

  // What Cleo found changes a step's line and its buttons: the suggested way first.
  const row = (s: Step): { status: React.ReactNode; actions: React.ReactNode } | null => {
    if (!scan) return null;
    if (s.key === "products" && !s.done) {
      const p = scan.products;
      if (p.status === "running") return { status: spin(`Looking for products on ${host}`), actions: null };
      if (p.status === "done" && p.shopify) return { status: `Shopify store · ${plural(p.count, "product")} on ${host}`, actions: <>
        <button className="btn sm" disabled={busy} onClick={() => run("import", () => importFound(ctx.slug))}>{doing === "import" ? "Importing…" : "Import from website"}</button>
        <button className="btn sm dark" onClick={() => setOpen("shopify")}><Icon name="bag" size={13} />Connect Shopify</button>
      </> };
      if (p.status === "done") return { status: `${plural(p.count, "product")} found on ${host}`, actions: <>
        <button className="btn sm" onClick={() => setOpen("products")}>Other ways</button>
        <button className="btn sm dark" disabled={busy} onClick={() => run("import", () => importFound(ctx.slug))}>{doing === "import" ? "Importing…" : `Import ${plural(p.count, "product")}`}</button>
      </> };
      if (p.brands?.length) return { status: `${host} lists ${plural(p.brands.length, "brand")} (${p.brands.slice(0, 3).join(", ")}${p.brands.length > 3 ? "…" : ""}), not products`, actions: <>
        <button className="btn sm" onClick={() => setOpen("products")}>Other ways</button>
        <button className="btn sm dark" onClick={() => setOpen("sheet")}><Icon name="rows" size={13} />Upload a line sheet</button>
      </> };
      return { status: `No products found on ${host} · Shopify, line sheet or website`, actions: null };
    }
    if (s.key === "products" && s.done && scan.products.imported) return { status: <>{s.status} · <Link className="lnk" href={`${assets}?tab=products`}>See products</Link></>, actions: null };
    if (s.key === "voice" && !s.done && scan.voice?.status === "running") return { status: spin(`Iris is reading ${host}`), actions: null };
    if (s.key === "materials" && !ctx.files.photos && scan.photos.urls.length && !scan.photos.kept) return { status: `${plural(scan.photos.urls.length, "product photo")} found on ${host}`, actions: <>
      <button className="btn sm" onClick={() => setOpen("materials")}>Upload</button>
      <button className="btn sm dark" disabled={busy} onClick={() => run("photos", () => keepPhotos(ctx.slug))}>{doing === "photos" ? "Saving…" : `Keep ${scan.photos.urls.length} photos`}</button>
    </> };
    if (s.key === "materials" && scan.photos.kept) return { status: <>{s.status} · <Link className="lnk" href={`${assets}?tab=files`}>See files</Link></>, actions: null };
    if (s.key === "socials" && reading.length) return { status: spin(`Reading ${reading.map((x) => shownHandle(x.handle) || platformOf(x.platform).name).join(", ")}`), actions: null };
    return null;
  };

  return (
    <div className="card">
      {scan && (
        <div className="row g12" style={{ padding: "14px 16px", borderBottom: "1px solid var(--line)", background: "var(--tray)" }}>
          <AgentFace kind="catalog" size={28} />
          <div className="col g2 fill" style={{ minWidth: 0 }}>
            <span className="sm w5 i1">{running ? `Cleo is checking ${host}` : `Cleo checked ${host}`}</span>
            <span className="xs i3 ell">{facts.join(" · ") || (running ? "Products, photos, voice and socials" : "Pick a way for each step below")}</span>
          </div>
          {running ? <span className="row g6 xs i3"><Icon name="spinner" size={13} className="spin" />Checking</span>
            : <button className="btn quiet sm" disabled={busy} onClick={() => run("check", () => checkSite(ctx.slug))}><Icon name="refresh" size={13} />Check again</button>}
          <Link className="btn sm" href={`/portal/setup/${ctx.slug}`}>Step by step</Link>
        </div>
      )}
      {steps.map((s) => {
        const r = row(s);
        return (
          <div key={s.key} className="today-row" style={{ gridTemplateColumns: "28px minmax(0, 1fr) auto" }}>
            {s.done ? <Icon name="check-circle" size={22} weight="fill" color="var(--green)" /> : <span className="row center" style={{ width: 22, height: 22, borderRadius: 99, border: "1.5px solid var(--line-2)" }}><Icon name={STEP_ICON[s.key]} size={12} color="var(--ink-3)" /></span>}
            <div className="col g2" style={{ minWidth: 0 }}>
              <span className="sm w5 i1">{s.title}</span>
              <span className="xs i3 ell">{r?.status ?? s.status}</span>
            </div>
            <div className="row g8">
              {r?.actions ?? (
                <button className={`btn sm${s.done ? "" : " dark"}`} disabled={s.key === "costs" && !products} onClick={() => setOpen(s.key)}>
                  {s.done ? (s.key === "goals" || s.key === "voice" ? "Edit" : "Add more") : s.key === "products" ? "Add products" : s.key === "voice" ? "Review" : "Add"}
                </button>
              )}
            </div>
          </div>
        );
      })}
      {err && <div className="xs" style={{ padding: "8px 16px", color: "var(--red)", borderTop: "1px solid var(--line)" }}>{err}</div>}
      <div className="row between" style={{ padding: "10px 16px", borderTop: "1px solid var(--line)" }}>
        <span className="xs i3">{done === steps.length ? "Set up" : `${done} of ${steps.length}`}</span>
        <div className="steps" style={{ width: 120 }}>{steps.map((s) => <span key={s.key} className={`s${s.done ? " done" : ""}`} />)}</div>
      </div>
      {open === "products" && <AddProducts {...ctx} onClose={() => setOpen(null)} />}
      {(open === "shopify" || open === "sheet" || open === "site") && <AddProducts {...ctx} start={open} onClose={() => setOpen(null)} />}
      {open === "costs" && <Costs {...ctx} onSheet={() => setOpen("sheet")} onClose={() => setOpen(null)} />}
      {open === "voice" && <VoiceModal {...ctx} onClose={() => setOpen(null)} />}
      {open === "materials" && <Materials {...ctx} onClose={() => setOpen(null)} />}
      {open === "socials" && <Socials {...ctx} onClose={() => setOpen(null)} />}
      {open === "goals" && <Goals {...ctx} onClose={() => setOpen(null)} />}
    </div>
  );
}

// ---------------------------------------------------------------- Brand voice: Iris's read of the website, the brand edits it

const VOICE_FIELDS: { key: keyof Voice; label: string; rows: number }[] = [
  { key: "tone", label: "Tone of voice", rows: 2 }, { key: "audience", label: "Audience", rows: 2 }, { key: "positioning", label: "Positioning", rows: 2 },
  { key: "tagline", label: "Tagline", rows: 1 }, { key: "heroProducts", label: "Hero products", rows: 1 },
];

const EMPTY_VOICE: Voice = { tone: "", audience: "", positioning: "", tagline: "", heroProducts: "" };

/** The brand's voice. Opened empty, Iris drafts it straight away from what Kaviar already has; the brand edits and saves. */
function VoiceModal({ slug, voice, onClose }: Ctx & { onClose: () => void }) {
  const [v, setV] = useState<Voice>(voice ?? EMPTY_VOICE);
  const [busy, start] = useTransition();
  const [drafting, setDrafting] = useState(!voice);
  const [from, setFrom] = useState<string[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const draft = () => { setErr(null); setDrafting(true); void askIris(slug).then((r) => { if (r.voice) { setV(r.voice); setFrom(r.from ?? []); } else setErr(r.error ?? "Iris couldn’t read it. Try again."); setDrafting(false); }); };
  const asked = useRef(false);
  useEffect(() => { if (!voice && !asked.current) { asked.current = true; draft(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const save = () => start(async () => { const r = await saveVoice(slug, v); if (r.error) setErr(r.error); else onClose(); });
  return (
    <Modal icon={<Icon name="msg" size={17} />} title="Brand voice" onClose={onClose} width={560}
      footer={<>
        <button className="btn" disabled={drafting || busy} onClick={draft}><Icon name={drafting ? "spinner" : "sparkle"} size={13} className={drafting ? "spin" : undefined} />{drafting ? "Iris is reading…" : "Ask Iris again"}</button>
        <span className="fill" /><button className="btn" onClick={onClose}>Cancel</button><button className="btn dark" disabled={busy || drafting} onClick={save}>{busy ? "Saving…" : "Save"}</button>
      </>}>
      <div className="col g14">
        <div className="row g8 xs i3"><AgentFace kind="catalog" size={16} />
          {drafting ? "Iris is reading your website, products, socials and brand book" : from ? `Drafted by Iris from your ${from.join(", ")} · edit anything` : voice ? "Your brand voice · edit anything" : "Write it, or ask Iris"}
        </div>
        {VOICE_FIELDS.map((f) => (
          <label key={f.key} className="col g6">
            <span className="label">{f.label}</span>
            {drafting && !v[f.key] ? <div className="skel" style={{ height: f.rows > 1 ? 58 : 38, borderRadius: 8 }} />
              : <textarea className="input" rows={f.rows} value={v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} style={{ height: "auto", padding: "8px 10px", resize: "vertical", lineHeight: "20px" }} />}
          </label>
        ))}
        {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
      </div>
    </Modal>
  );
}

/** A button that opens one of the setup modals — used on Brand assets. */
export function OpenButton({ what, label, dark, ...ctx }: Ctx & { what: "products" | "shopify" | "costs" | "materials" | "socials"; label: string; dark?: boolean }) {
  const [open, setOpen] = useState<"products" | "shopify" | "costs" | "materials" | "socials" | "sheet" | null>(null);
  return (
    <>
      <button className={`btn sm${dark ? " dark" : ""}`} onClick={() => setOpen(what)}><Icon name={what === "materials" ? "upload" : what === "costs" ? "receipt" : what === "socials" ? "users" : what === "shopify" ? "bag" : "plus"} size={14} />{label}</button>
      {(open === "products" || open === "sheet" || open === "shopify") && <AddProducts {...ctx} start={open === "products" ? undefined : open} onClose={() => setOpen(null)} />}
      {open === "costs" && <Costs {...ctx} onSheet={() => setOpen("sheet")} onClose={() => setOpen(null)} />}
      {open === "materials" && <Materials {...ctx} onClose={() => setOpen(null)} />}
      {open === "socials" && <Socials {...ctx} onClose={() => setOpen(null)} />}
    </>
  );
}

// ---------------------------------------------------------------- Products: three ways, and Cleo

const WAYS: { key: Way; icon: IconName; title: string; sub: string }[] = [
  { key: "shopify", icon: "bag", title: "Shopify", sub: "Products, stock and orders, kept in sync" },
  { key: "sheet", icon: "rows", title: "Line sheet", sub: "CSV, Excel, PDF or a photo" },
  { key: "site", icon: "globe", title: "Website", sub: "Read from your site" },
];

export function AddProducts({ start, onClose, ...ctx }: Ctx & { start?: Way; onClose: () => void }) {
  const [view, setView] = useState<Way | null>(start ?? null);
  const [handed, setHanded] = useState<File | null>(null);
  const back = start ? undefined : () => { setView(null); setHanded(null); };
  if (view === "shopify") return <ShopifyConnect {...ctx} onBack={back} onClose={onClose} />;
  if (view === "sheet") return <LineSheet {...ctx} initial={handed} onBack={back} onClose={onClose} />;
  if (view === "site") return <Website {...ctx} onBack={back} onClose={onClose} />;
  return (
    <Modal icon={<Icon name="box" size={17} />} title="Add your products" onClose={onClose} width={560}>
      <div className="col g8">
        {WAYS.map((w) => (
          <button key={w.key} className="pt-way" onClick={() => setView(w.key)}>
            <span className="ic"><Icon name={w.icon} size={18} /></span>
            <span className="col g2" style={{ minWidth: 0 }}>
              <span className="sm w5 i1">{w.title}</span>
              <span className="xs i3 ell">{w.key === "shopify" && ctx.shopify.connected ? ctx.shopify.shop : w.sub}</span>
            </span>
            {w.key === "shopify" && ctx.shopify.connected ? <span className="pill green">Connected</span> : <Icon name="chev-r" size={14} color="var(--ink-3)" />}
          </button>
        ))}
      </div>
      <Cleo slug={ctx.slug} onWay={(w, f) => { setHanded(f); setView(w); }} />
    </Modal>
  );
}

const WAY_NAME: Record<Way, string> = { shopify: "Connect Shopify", sheet: "Upload a line sheet", site: "Read my website" };
const CHAT_ACCEPT = ".csv,.tsv,.txt,.xlsx,.pdf,image/png,image/jpeg,image/webp";
type Say = { who: "cleo" | "you"; text: string; file?: string };

/** Cleo, in the Add products modal: her words stream in as she writes them, and a brand can hand her a file. */
export function Cleo({ slug, onWay }: { slug: string; onWay: (w: Way, file: File | null) => void }) {
  const [turns, setTurns] = useState<Say[]>([]);
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [lastFile, setLastFile] = useState<File | null>(null);
  const [way, setWay] = useState<Way | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pickRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight }); }, [turns]);

  const send = async () => {
    const t = text.trim() || (file ? "Here’s our file" : "");
    if (!t || busy) return;
    if (file && file.size > 4 * 1024 * 1024) { setErr("Files up to 4 MB"); return; }
    const mine: Say = { who: "you", text: t, file: file?.name };
    const next = [...turns, mine];
    setTurns([...next, { who: "cleo", text: "" }]); setText(""); setWay(null); setErr(null); setBusy(true);
    if (file) setLastFile(file);
    const fd = new FormData();
    fd.set("turns", JSON.stringify(next));
    if (file) fd.set("file", file);
    setFile(null);
    let got = "";
    const show = (v: string) => setTurns([...next, { who: "cleo", text: v }]);
    try {
      const res = await fetch(`/portal/${slug}/cleo`, { method: "POST", body: fd });
      if (!res.ok || !res.body) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "Cleo didn’t answer. Try again.");
      const reader = res.body.getReader(), dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1);
          if (!line) continue;
          const ev = JSON.parse(line) as { t: "text" | "way"; v: string | null };
          if (ev.t === "text") { got += ev.v ?? ""; show(got); }
          else setWay(ev.v === "website" ? "site" : (ev.v as Way | null));
        }
      }
    } catch (e) {
      setErr((e as Error).message || "Cleo didn’t answer. Try again.");
      if (!got) setTurns(next);
    } finally { setBusy(false); }
  };

  return (
    <div className="col g10" style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--line)" }}>
      <div className="row g8"><AgentFace kind="catalog" size={20} /><span className="sm w5 i1">Cleo</span><span className="xs i3">Not sure which? Ask, or send a file</span></div>
      {turns.length > 0 && (
        <div ref={listRef} className="col g6" style={{ maxHeight: 260, overflowY: "auto" }}>
          {turns.map((t, i) => (
            <div key={i} className={`pt-say ${t.who}`}>
              {t.file && <span className="pt-chip-file"><Icon name="clip" size={12} />{t.file}</span>}
              {t.who === "cleo" && !t.text ? <span className="pt-dots" aria-label="Cleo is writing"><i /><i /><i /></span> : t.text}
              {t.who === "cleo" && busy && i === turns.length - 1 && t.text ? <span className="pt-caret" /> : null}
            </div>
          ))}
        </div>
      )}
      {way && !busy && (
        <button className="btn sm dark" style={{ alignSelf: "flex-start" }} onClick={() => onWay(way, way === "sheet" ? lastFile : null)}>
          {way === "sheet" && lastFile ? `Import ${lastFile.name}` : WAY_NAME[way]}<Icon name="arrow-r" size={13} />
        </button>
      )}
      {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
      {file && (
        <span className="chip" style={{ alignSelf: "flex-start" }}>
          <Icon name={/\.pdf$/i.test(file.name) ? "pdf" : file.type.startsWith("image/") ? "image" : "rows"} size={14} />{file.name}
          <button className="btn quiet sm ic" style={{ width: 20, height: 20 }} onClick={() => setFile(null)} aria-label="Remove file"><Icon name="x" size={11} /></button>
        </span>
      )}
      <form className="input" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <button type="button" className="btn quiet sm ic" onClick={() => pickRef.current?.click()} aria-label="Attach a file" disabled={busy}><Icon name="clip" size={15} /></button>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={file ? "Add a note, or just send" : "We sell on Faire and keep a Google Sheet"} aria-label="Ask Cleo" />
        <button className="btn quiet sm ic" disabled={(!text.trim() && !file) || busy} aria-label="Send">{busy ? <Icon name="spinner" size={14} className="spin" /> : <Icon name="arrow-up" size={14} />}</button>
        <input ref={pickRef} type="file" accept={CHAT_ACCEPT} hidden onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = ""; }} />
      </form>
    </div>
  );
}

/** A brand on the App Store app starts on Shopify, which already knows the store: Kaviar never asks for its address. */
export function FromShopify({ listing }: { listing: string | null }) {
  return listing
    ? <span className="sm i2">Shopify asks you to pick your store and approve. Read-only.</span>
    : <div className="col g6"><span className="row g8 sm w5 i1"><Icon name="clock" size={15} />In review at Shopify</span><span className="sm i2">Your store connects here once Shopify approves Kaviar.</span></div>;
}

function ShopifyConnect({ slug, shopify, onBack, onClose }: Ctx & { onBack?: () => void; onClose: () => void }) {
  const [shop, setShop] = useState("");
  const { typed, listing } = shopify.start;
  const url = `/api/shopify/install?brand=${encodeURIComponent(slug)}&shop=${encodeURIComponent(shop.trim())}&portal=1`;
  const go = () => { if (shop.trim()) window.location.assign(url); };
  return (
    <Modal icon={<Icon name="bag" size={17} />} title="Shopify" onClose={onClose}
      footer={<>{onBack && <button className="btn" onClick={onBack}>Back</button>}<span className="fill" />
        {shopify.connected || (!typed && !listing) ? <button className="btn dark" onClick={onClose}>Done</button>
          : !typed ? <a className="btn dark" href={listing!}>Open Shopify</a>
          : shop.trim() ? <a className="btn dark" href={url}>Connect</a> : <button className="btn dark" disabled>Connect</button>}</>}>
      {shopify.connected ? (
        <div className="col g10">
          <div className="row g8"><Icon name="check-circle" size={18} weight="fill" color="var(--green)" /><span className="sm w5 i1">{shopify.shop}</span></div>
          <span className="sm i2">{plural(shopify.products, "product")} · syncs by itself</span>
          <Link href={`/portal/${slug}/assets?tab=products`} className="lnk sm w5" onClick={onClose}>See products →</Link>
        </div>
      ) : !typed ? <FromShopify listing={listing} /> : (
        <form className="col g8" onSubmit={(e) => { e.preventDefault(); go(); }}>
          <span className="label">Store address</span>
          <div className="input"><Icon name="bag" size={14} color="#8B8883" /><input value={shop} onChange={(e) => setShop(e.target.value)} placeholder="your-store.myshopify.com" autoFocus /></div>
          <span className="xs i3">Shopify asks you to approve. Read-only.</span>
        </form>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- Line sheet: any file → columns mapped by Kaviar AI → the brand checks → saved

const STANDARD_LINESHEET = "https://docs.google.com/spreadsheets/d/1fBKpuaQEQtDrbcqXz3ooMl-URtbwn1I6vuAspmMTsO4/export?format=xlsx&gid=1125712056";
const FIELD_ITEMS = [{ value: "skip", label: "Not used" }, ...FIELDS.map((f) => ({ value: f, label: FIELD_LABEL[f] }))];

export function LineSheet({ slug, currency, initial, onBack, onClose }: { slug: string; currency: string; initial?: File | null; onBack?: () => void; onClose: () => void }) {
  const [busy, start] = useTransition();
  const [file, setFile] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [read, setRead] = useState<{ fileId: string; file: string; table: Table; tab: string | null; tabs: string[]; note?: string } | null>(null);
  const [mapping, setMapping] = useState<Mapping>([]);
  const [saved, setSaved] = useState<number | null>(null);
  const [over, setOver] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [link, setLink] = useState("");
  const [source, setSource] = useState<{ file?: File; link?: string } | null>(null);
  const items = useMemo(() => (read ? itemsOf(read.table, mapping) : []), [read, mapping]);

  // Reads the file or link; a workbook can be read again from another tab, keeping the file already stored.
  const run = (src: { file?: File; link?: string }, tab?: string) => {
    setErr(null); setFile(src.file?.name ?? "Google Sheet"); setSource(src);
    const fd = new FormData();
    if (src.file) fd.set("file", src.file);
    if (src.link) fd.set("link", src.link);
    if (tab && read) { fd.set("tab", tab); fd.set("fileId", read.fileId); }
    start(async () => {
      const r = await readSheet(slug, fd);
      if ("error" in r) { setErr(r.error); if (!tab) setFile(null); return; }
      setRead({ fileId: r.fileId, file: r.file, table: r.table, tab: r.tab, tabs: r.tabs, note: r.note }); setMapping(r.mapping);
    });
  };
  const ready = downloaded && confirmed;
  const pick = (f: File | undefined) => ready && f && run({ file: f });
  // A file the brand gave Cleo is read as soon as this opens.
  const handed = useRef(false);
  useEffect(() => {
    if (!initial || handed.current) return;
    handed.current = true;
    run({ file: initial });
  }, [initial]); // eslint-disable-line react-hooks/exhaustive-deps
  // A field goes on one column only: choosing it here frees it elsewhere.
  const setCol = (i: number, v: string) => setMapping((m) => m.map((f, j) => (j === i ? (v === "skip" ? null : (v as Field)) : f === v ? null : f)));
  const save = () => {
    if (!read) return;
    setErr(null);
    start(async () => {
      const r = await saveSheet(slug, { fileId: read.fileId, file: read.file, columns: read.table.columns, rows: read.table.rows, mapping });
      if (r.error) setErr(r.error); else setSaved(r.saved ?? 0);
    });
  };

  if (saved != null) return (
    <Modal icon={<Icon name="rows" size={17} />} title="Line sheet saved" onClose={onClose}
      footer={<><span className="fill" /><Link href={`/portal/${slug}/assets?tab=products`} className="btn" onClick={onClose}>See products</Link><button className="btn dark" onClick={onClose}>Done</button></>}>
      <div className="row g10"><Icon name="check-circle" size={22} weight="fill" color="var(--green)" /><span className="t w5 i1">{plural(saved, "product")}</span><span className="sm i3">{read?.file}</span></div>
    </Modal>
  );

  if (read) {
    const sample = (i: number) => { const v = read.table.rows.map((r) => r[i]).filter(Boolean); const pics = v.filter((x) => x.startsWith("xlsx-image:")).length; return pics ? plural(pics, "picture") : v.slice(0, 2).join(" · "); };
    const shown = FIELDS.filter((f) => mapping.includes(f));
    const need = (["brandName", "name", "barcode"] as const).filter((f) => !mapping.includes(f));
    const blank = items.filter((it) => !it.brandName?.trim() || !it.name.trim() || !it.barcode?.trim()).length;
    const ok = need.length === 0 && blank === 0 && items.length > 0;
    return (
      <Modal icon={<Icon name="rows" size={17} />} title="Check the columns" sub={`${read.file}${read.tab ? ` · ${read.tab}` : ""} · ${plural(items.length, "product")}`} onClose={onClose} width={720}
        footer={<><button className="btn" onClick={() => { setRead(null); setFile(null); }}>Another file</button><span className="fill" />
          <button className="btn dark" disabled={!ok || !items.length || busy} onClick={save}>{busy ? "Saving…" : `Save ${plural(items.length, "product")}`}</button></>}>
        <div className="col g16">
          {read.tabs.length > 1 && source && (
            <div className="row g10">
              <span className="sm i2">Tab</span>
              <Select label="Tab" items={read.tabs.map((t) => ({ value: t, label: t }))} value={read.tab ?? undefined} onChange={(t) => run(source, t)} size="sm" width={220} disabled={busy} />
              {busy && <span className="spin" style={{ width: 14, height: 14 }} />}
            </div>
          )}
          {read.note && <div className="notice amber">{read.note}</div>}
          <div className="col">
            <div className="pt-map" style={{ paddingTop: 0 }}><span className="xs i3">Your column</span><span /><span className="xs i3">Kaviar field</span></div>
            {read.table.columns.map((c, i) => (
              <div key={i} className="pt-map">
                <span className="col g2" style={{ minWidth: 0 }}><span className="sm w5 i1 ell">{c}</span><span className="xs i3 ell">{sample(i) || "Empty"}</span></span>
                <Icon name="arrow-r" size={13} color="var(--ink-4)" />
                <Select label={`Field for ${c}`} items={FIELD_ITEMS} value={mapping[i] ?? "skip"} onChange={(v) => setCol(i, v)} size="sm" />
              </div>
            ))}
          </div>
          {need.length > 0 && <div className="notice amber">The KAVIAR Standard Linesheet needs a Brand, Product Name and Barcode column.</div>}
          {need.length === 0 && blank > 0 && <div className="notice amber">{blank} {blank === 1 ? "row is" : "rows are"} missing a brand, product name, or barcode. Fill those cells and upload the file again.</div>}
          {ok && items.length > 0 && (
            <div className="col g6">
              <span className="xs i3">Preview</span>
              <div className="card" style={{ overflowX: "auto" }}>
                <table className="sm" style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead><tr>{shown.map((f) => <th key={f} className="xs i3" style={{ textAlign: "left", fontWeight: 400, padding: "8px 12px", whiteSpace: "nowrap" }}>{FIELD_LABEL[f]}</th>)}</tr></thead>
                  <tbody>{items.slice(0, 4).map((it, n) => (
                    <tr key={n} style={{ borderTop: "1px solid var(--line)" }}>{shown.map((f) => {
                      const v = it[f as keyof Item];
                      if (f === "image") return <td key={f} style={{ padding: "6px 12px" }}>{typeof v !== "string" ? "—" : v.startsWith("xlsx-image:")
                        ? <span className="row g6 xs i2"><Icon name="image" size={14} color="var(--ink-3)" />Picture</span>
                        : /* eslint-disable-next-line @next/next/no-img-element */ <img src={v} alt="" width={28} height={28} style={{ borderRadius: 6, objectFit: "cover", border: "1px solid var(--line)" }} />}</td>;
                      return <td key={f} className="i1" style={{ padding: "8px 12px", whiteSpace: "nowrap", maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis" }}>{v == null ? "—" : ["cost", "wholesale", "retail"].includes(f) ? fmt(v as number, currency) : String(v)}</td>;
                    })}</tr>
                  ))}</tbody>
                </table>
              </div>
            </div>
          )}
          {err && <div className="notice red" role="alert">{err}</div>}
        </div>
      </Modal>
    );
  }

  return (
    <Modal icon={<Icon name="rows" size={17} />} title="Line sheet" onClose={onClose}
      footer={<>{onBack && <button className="btn" onClick={onBack}>Back</button>}<span className="fill" /><a className="btn dark" href={STANDARD_LINESHEET} onClick={() => setDownloaded(true)}><Icon name="download" size={14} color="#fff" />{downloaded ? "Download again" : "Download the standard linesheet"}</a></>}>
      <div className="col g10">
        <div className="notice">Download the KAVIAR Standard Linesheet and confirm it before uploading. Brand, Product Name and Barcode are required on every row.</div>
        <label className="row g8" style={{ alignItems: "flex-start", opacity: downloaded ? 1 : 0.45, cursor: downloaded ? "pointer" : "default" }}>
          <input type="checkbox" checked={confirmed} disabled={!downloaded} onChange={(e) => setConfirmed(e.target.checked)} style={{ marginTop: 2 }} />
          <span className="col g2"><span className="sm w5">I checked the standard file</span><span className="xs i3">I will fill this sheet. A different workbook is refused.</span></span>
        </label>
        <label className={`pt-drop${over ? " over" : ""}`} style={{ opacity: ready ? 1 : 0.55, cursor: ready ? "pointer" : "not-allowed" }} onDragOver={(e) => { if (!ready) return; e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files[0]); }}>
          <input type="file" accept=".csv,.tsv,.xlsx" onChange={(e) => pick(e.target.files?.[0])} disabled={!ready || busy} />
          {busy ? <>
            <span className="spin" style={{ width: 18, height: 18 }} />
            <span className="sm w5 i1">Reading {file}</span>
            <span className="xs i3">Checking it against the standard linesheet</span>
          </> : <>
            <Icon name="upload" size={22} color="var(--ink-3)" />
            <span className="sm w5 i1">{ready ? "Upload the filled standard linesheet" : "Download and confirm the standard file first"}</span>
            <span className="xs i3">.xlsx or CSV from the KAVIAR Standard Linesheet · up to 4 MB</span>
          </>}
        </label>
        <form className="row g8" onSubmit={(e) => { e.preventDefault(); if (ready && link.trim()) run({ link: link.trim() }); }}>
          <div className="input fill"><Icon name="link" size={14} color="#8B8883" /><input value={link} onChange={(e) => setLink(e.target.value)} placeholder="Or paste a Google Sheets link" disabled={!ready || busy} aria-label="Google Sheets link" /></div>
          <button className="btn" disabled={!ready || busy || !link.trim()}>Read</button>
        </form>
        {err && <div className="notice red" role="alert">{err}</div>}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- Website

function Website({ slug, currency, website, onBack, onClose }: Ctx & { onBack?: () => void; onClose: () => void }) {
  const [url, setUrl] = useState(website?.replace(/^https?:\/\//, "") ?? "");
  const [busy, start] = useTransition();
  const [found, setFound] = useState<{ items: Item[]; site: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const read = () => { setErr(null); start(async () => { const r = await readSite(slug, url); if (r.error || !r.items) setErr(r.error ?? "No products found"); else setFound({ items: r.items, site: r.site ?? url }); }); };
  const save = () => found && start(async () => { const r = await saveSite(slug, found.site, found.items); if (r.error) setErr(r.error); else setSaved(r.saved ?? 0); });

  if (saved != null) return (
    <Modal icon={<Icon name="globe" size={17} />} title="Products saved" onClose={onClose}
      footer={<><span className="fill" /><Link href={`/portal/${slug}/assets?tab=products`} className="btn" onClick={onClose}>See products</Link><button className="btn dark" onClick={onClose}>Done</button></>}>
      <div className="row g10"><Icon name="check-circle" size={22} weight="fill" color="var(--green)" /><span className="t w5 i1">{plural(saved, "product")}</span><span className="sm i3">{found?.site.replace(/^https?:\/\//, "")}</span></div>
    </Modal>
  );
  return (
    <Modal icon={<Icon name="globe" size={17} />} title="Website" sub={found ? `${plural(found.items.length, "product")} found` : undefined} onClose={onClose} width={found ? 600 : 520}
      footer={<>{(onBack || found) && <button className="btn" onClick={found ? () => setFound(null) : onBack}>Back</button>}<span className="fill" />
        {found ? <button className="btn dark" disabled={busy || !found.items.length} onClick={save}>{busy ? "Saving…" : `Save ${plural(found.items.length, "product")}`}</button>
          : <button className="btn dark" disabled={busy || !url.trim()} onClick={read}>{busy ? "Reading…" : "Read products"}</button>}</>}>
      {found ? (
        <div className="col" style={{ maxHeight: 360, overflowY: "auto" }}>
          {found.items.map((it, i) => (
            <div key={i} className="row between" style={{ padding: "8px 0", borderTop: i ? "1px solid var(--line)" : undefined }}>
              <span className="sm i1 ell">{it.name}</span><span className="sm i3 tnum">{fmt(it.retail, currency)}</span>
            </div>
          ))}
        </div>
      ) : (
        <form className="col g8" onSubmit={(e) => { e.preventDefault(); read(); }}>
          <span className="label">Website</span>
          <div className="input"><Icon name="globe" size={14} color="#8B8883" /><input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="brand.com" autoFocus /></div>
          {busy && <span className="xs i3">Reading pages · up to a minute</span>}
        </form>
      )}
      {err && <div className="notice red" role="alert" style={{ marginTop: 12 }}>{err}</div>}
    </Modal>
  );
}

// ---------------------------------------------------------------- Costs

export function Costs({ slug, currency, noCost, onSheet, onClose }: Ctx & { onSheet: () => void; onClose: () => void }) {
  const [vals, setVals] = useState<Record<string, string>>({});
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const filled = Object.entries(vals).map(([ref, v]) => ({ ref, cost: Number(v) })).filter((c) => c.cost > 0);
  const save = () => { setErr(null); start(async () => { const r = await saveCostList(slug, filled); if (r.error) setErr(r.error); else setSaved(r.saved ?? 0); }); };
  if (saved != null) return (
    <Modal icon={<Icon name="receipt" size={17} />} title="Costs saved" onClose={onClose} footer={<><span className="fill" /><button className="btn dark" onClick={onClose}>Done</button></>}>
      <div className="row g10"><Icon name="check-circle" size={22} weight="fill" color="var(--green)" /><span className="t w5 i1">{plural(saved, "cost")}</span>{noCost.length - saved > 0 && <span className="sm i3">{noCost.length - saved} still open</span>}</div>
    </Modal>
  );
  return (
    <Modal icon={<Icon name="receipt" size={17} />} title="Product costs" sub={noCost.length ? `${plural(noCost.length, "product")} without a cost` : undefined} onClose={onClose} width={600}
      footer={<><button className="btn" onClick={onSheet}><Icon name="rows" size={14} />Line sheet</button><span className="fill" />
        <button className="btn dark" disabled={!filled.length || busy} onClick={save}>{busy ? "Saving…" : filled.length ? `Save ${plural(filled.length, "cost")}` : "Save"}</button></>}>
      {noCost.length ? (
        <div className="col" style={{ maxHeight: 400, overflowY: "auto" }}>
          <div className="pt-cost" style={{ paddingTop: 0 }}><span className="xs i3">Product</span><span className="xs i3" style={{ textAlign: "right" }}>Price</span><span className="xs i3">Cost per unit</span></div>
          {noCost.map((r) => (
            <div key={r.ref} className="pt-cost">
              <span className="col g2" style={{ minWidth: 0 }}><span className="sm i1 ell">{r.product}</span>{(r.variant || r.sku) && <span className="xs i3 ell">{[r.variant, r.sku].filter(Boolean).join(" · ")}</span>}</span>
              <span className="sm i3 tnum" style={{ textAlign: "right" }}>{fmt(r.price, currency)}</span>
              <div className="input" style={{ height: 32 }}><input inputMode="decimal" value={vals[r.ref] ?? ""} onChange={(e) => setVals({ ...vals, [r.ref]: e.target.value.replace(/[^\d.]/g, "") })} placeholder="0.00" aria-label={`Cost of ${r.product}`} /></div>
            </div>
          ))}
        </div>
      ) : <div className="row g8"><Icon name="check-circle" size={18} weight="fill" color="var(--green)" /><span className="sm i1">Every product has a cost</span></div>}
      {err && <div className="notice red" role="alert" style={{ marginTop: 12 }}>{err}</div>}
    </Modal>
  );
}

// ---------------------------------------------------------------- Materials

const KINDS: { kind: "logo" | "guidelines" | "imagery" | "video"; title: string; icon: IconName; accept: string; key: "logos" | "books" | "photos" | "videos" }[] = [
  { kind: "logo", title: "Logo", icon: "palette", accept: "image/*,.svg,.pdf", key: "logos" },
  { kind: "guidelines", title: "Brand book", icon: "file", accept: ".pdf,image/*", key: "books" },
  { kind: "imagery", title: "Photos", icon: "image", accept: "image/*", key: "photos" },
  { kind: "video", title: "Videos", icon: "video", accept: "video/*", key: "videos" },
];

/** Logo, brand book, photos and videos: what the brand has (and what came from its website), with Upload or Replace. */
export function MaterialsRows({ slug, files }: { slug: string; files: Files }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [added, setAdded] = useState<Record<string, number>>({});
  const upload = (kind: (typeof KINDS)[number]["kind"], list: FileList | null) => {
    if (!list?.length) return;
    const fd = new FormData(); for (const f of Array.from(list)) fd.append("files", f);
    setErr(null); setBusy(kind);
    start(async () => {
      const r = await uploadMaterials(slug, kind, fd);
      setBusy(null);
      if (r.error) setErr(r.error);
      if (r.saved) setAdded((a) => ({ ...a, [kind]: (a[kind] ?? 0) + r.saved! }));
    });
  };
  // What Cleo brought in from the website says so; the brand's own uploads just count.
  const fromSite = (kind: string, n: number) => {
    if (!n) return "—";
    if (kind === "logo" && files.logoFrom === "website" && !added.logo) return "From your website";
    if (kind === "imagery" && files.photosFromSite && !added.imagery) return files.photosFromSite === n ? `${plural(n, "photo")} from your website` : `${plural(n, "file")} · ${files.photosFromSite} from your website`;
    return plural(n, "file");
  };
  return (
    <div className="col">
        {KINDS.map((k, i) => {
          const n = files[k.key] + (added[k.kind] ?? 0);
          return (
            <div key={k.kind} className="row g12" style={{ padding: "10px 0", borderTop: i ? "1px solid var(--line)" : undefined }}>
              {k.kind === "logo" && files.logo && !added.logo
                ? <span className="row center" style={{ width: 32, height: 32, borderRadius: 8, border: "1px solid var(--line)", background: "#fff", overflow: "hidden" }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/assets/${files.logo}`} alt="" style={{ width: 26, height: 26, objectFit: "contain" }} /></span>
                : <span className="row center" style={{ width: 32, height: 32, borderRadius: 8, background: "var(--tray)" }}><Icon name={k.icon} size={16} color="var(--ink-2)" /></span>}
              <span className="col g2 fill"><span className="sm w5 i1">{k.title}</span><span className="xs i3">{fromSite(k.kind, n)}</span></span>
              {n > 0 && <Icon name="check-circle" size={16} weight="fill" color="var(--green)" />}
              <label className="btn sm" style={{ cursor: "pointer" }}>
                <input type="file" multiple={k.kind !== "logo"} accept={k.accept} hidden onChange={(e) => upload(k.kind, e.target.files)} disabled={Boolean(busy)} />
                {busy === k.kind ? <><span className="spin" style={{ width: 12, height: 12 }} />Uploading</> : <><Icon name="upload" size={13} />{k.kind === "logo" && n ? "Replace" : "Upload"}</>}
              </label>
            </div>
          );
        })}
        <span className="xs i3" style={{ paddingTop: 6 }}>Up to 4 MB a file</span>
        {err && <div className="notice red" role="alert" style={{ marginTop: 8 }}>{err}</div>}
      </div>
  );
}

export function Materials({ slug, files, onClose }: Ctx & { onClose: () => void }) {
  return (
    <Modal icon={<Icon name="image" size={17} />} title="Brand materials" onClose={onClose}
      footer={<><span className="fill" /><Link href={`/portal/${slug}/assets?tab=files`} className="btn" onClick={onClose}>All files</Link><button className="btn dark" onClick={onClose}>Done</button></>}>
      <MaterialsRows slug={slug} files={files} />
    </Modal>
  );
}

/** Removes a file the brand gave — asked first, in a modal. */
export function RemoveFile({ slug, id, name }: { slug: string; id: string; name: string }) {
  const [open, setOpen] = useState(false);
  const [busy, start] = useTransition();
  return (
    <>
      <button className="btn sm ic rm" onClick={() => setOpen(true)} aria-label={`Remove ${name}`} title="Remove"><Icon name="trash" size={13} /></button>
      {open && (
        <Modal icon={<Icon name="trash" size={17} />} title="Remove this file?" sub={name} onClose={() => setOpen(false)}
          footer={<><span className="fill" /><button className="btn" onClick={() => setOpen(false)}>Cancel</button><button className="btn dark" disabled={busy} onClick={() => start(async () => { await removeMaterial(slug, id); setOpen(false); })}>{busy ? "Removing…" : "Remove"}</button></>}>
          <span className="sm i2">Kaviar stops using it in your ads.</span>
        </Modal>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Socials: any profile link; the icon from the link, the profile read by Kaviar AI

function SocialRow({ s, slug, brand, first }: { s: Social; slug: string; brand: string; first: boolean }) {
  const [busy, start] = useTransition();
  const p = platformOf(s.platform);
  return (
    <div className="row g12" style={{ padding: "10px 0", borderTop: first ? undefined : "1px solid var(--line)", alignItems: "flex-start" }}>
      <SocialMark platform={s.platform} size={32} />
      <div className="col g2 fill" style={{ minWidth: 0 }}>
        <span className="row g6"><a className="sm w5 i1 ell lnk" href={s.url} target="_blank" rel="noreferrer">{s.read?.name || shownHandle(s.handle) || p.name}</a>{shownHandle(s.handle) && s.read?.name && <span className="xs i3 ell">{s.handle}</span>}</span>
        {s.status === "reading" ? <span className="row g6 xs i3"><Icon name="spinner" size={12} className="spin" />Reading the profile…</span> : s.status === "blocked" ? <span className="xs i3">{p.name} keeps this profile behind a login</span> : s.status === "other" ? <span className="xs" style={{ color: "var(--amber)" }}>Doesn’t look like {brand}’s profile</span> : <>
          <span className="xs i2 tnum">{[s.read?.followers != null ? `${compact(s.read.followers)} followers` : null, s.read?.posts != null ? `${compact(s.read.posts)} posts` : null].filter(Boolean).join(" · ") || p.name}</span>
          {s.read?.audience && <span className="xs i3">{s.read.audience.who}</span>}
        </>}
      </div>
      <button className="btn quiet sm ic" title="Read again" aria-label="Read again" disabled={busy} onClick={() => start(async () => { await readSocialAgain(slug, s.url); })}><Icon name={busy ? "spinner" : "refresh"} size={13} className={busy ? "spin" : undefined} /></button>
      <button className="btn quiet sm ic" title="Remove" aria-label={`Remove ${p.name}`} disabled={busy} onClick={() => start(async () => { await removeSocial(slug, s.url); })}><Icon name="x" size={13} /></button>
    </div>
  );
}

export function Socials({ slug, brand, socials, onClose }: Ctx & { onClose: () => void }) {
  const [link, setLink] = useState("");
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const d = detect(link);
  const p = d ? platformOf(d.platform) : null;
  const add = () => { if (!d) return; setErr(null); start(async () => { const r = await addSocial(slug, link); if (r.error) setErr(r.error); else setLink(""); }); };
  return (
    <Modal icon={<Icon name="users" size={17} />} title="Socials" onClose={onClose} width={560} footer={<><span className="fill" /><button className="btn dark" onClick={onClose}>Done</button></>}>
      <div className="col g12">
        <form className="row g8" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <div className="input fill">
            <Icon name={p?.icon ?? "link"} size={15} color={p && d?.platform !== "other" ? "var(--ink)" : "#8B8883"} />
            <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="Paste a profile link" autoFocus disabled={busy} aria-label="Profile link" />
            {p && d?.platform !== "other" && <span className="xs i3 nowrap">{p.name}</span>}
          </div>
          <button className="btn dark" disabled={!d || busy}>{busy ? "Reading…" : "Add"}</button>
        </form>
        {busy && <span className="xs i3">Reading the profile · followers, posts, who follows</span>}
        {err && <div className="notice red" role="alert">{err}</div>}
        {socials.length > 0 && <div className="col">{socials.map((s, i) => <SocialRow key={s.url} s={s} slug={slug} brand={brand} first={i === 0} />)}</div>}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- Goals

function Goals({ slug, currency, goals, onClose }: Ctx & { onClose: () => void }) {
  const [revenue, setRevenue] = useState(goals?.revenue ? String(goals.revenue) : "");
  const [budget, setBudget] = useState(goals?.budget ? String(goals.budget) : "");
  const [date, setDate] = useState(goals?.date ?? "");
  const [label, setLabel] = useState(goals?.dateLabel ?? "");
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const n = (v: string) => (Number(v) > 0 ? Number(v) : null);
  const save = () => { setErr(null); start(async () => { const r = await saveGoals(slug, { revenue: n(revenue), budget: n(budget), date: date || null, dateLabel: label.trim() || null }); if (r.error) setErr(r.error); else onClose(); }); };
  const money = (v: string, set: (s: string) => void, label: string) => (
    <label className="col g6"><span className="label">{label}</span>
      <div className="input"><span className="sm i3">{currency}</span><input inputMode="decimal" value={v} onChange={(e) => set(e.target.value.replace(/[^\d.]/g, ""))} placeholder="0" /></div>
    </label>
  );
  return (
    <Modal icon={<Icon name="target" size={17} />} title="Goals" onClose={onClose}
      footer={<><span className="fill" /><button className="btn" onClick={onClose}>Cancel</button><button className="btn dark" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button></>}>
      <form className="col g14" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="row g12" style={{ alignItems: "stretch" }}>
          <div className="fill">{money(revenue, setRevenue, "Sales a month")}</div>
          <div className="fill">{money(budget, setBudget, "Ad budget a month")}</div>
        </div>
        <div className="row g12" style={{ alignItems: "stretch" }}>
          <label className="col g6 fill"><span className="label">Key date · optional</span><div className="input"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div></label>
          <label className="col g6 fill"><span className="label">What’s on</span><div className="input"><input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Launch, sale, season" /></div></label>
        </div>
        {err && <div className="notice red" role="alert">{err}</div>}
      </form>
    </Modal>
  );
}
