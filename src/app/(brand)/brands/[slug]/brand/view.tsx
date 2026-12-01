"use client";
/* eslint-disable @next/next/no-img-element -- the brand's logo and product photo */
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { AgentFace } from "@/components/agent";
import { Modal } from "@/components/modal";
import { Working, type Work } from "@/components/working";
import { hexOf, ROLES, type Identity } from "@/lib/brand/identity-rules";
import { readBrand, saveBrand, uploadLogo } from "./actions";

/**
 * Brand: who the brand is and how it looks, the two things every ad is made from. Iris reads it from what the brand is connected to —
 * its Shopify store and storefront, Instagram, market research — and the brand corrects anything here. One topic a tab, one calm column:
 * a heading, one grey line, and the fields.
 */
export type BrandTab = "company" | "voice" | "category" | "audiences" | "kit";
type Props = { slug: string; name: string; initial: Identity | null; hero: { title: string; image: string } | null; tab: BrandTab };
const TABS: [BrandTab, string][] = [["company", "Company"], ["voice", "Voice"], ["category", "Category"], ["audiences", "Audiences"], ["kit", "Kit"]];
const ago = (iso: string, now: number) => { const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60000)); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
const bare = { border: 0, outline: 0, background: "transparent", font: "inherit", width: "100%", color: "inherit" } as const;
// Fields in the Cuttable manner: a soft filled box, roomy, readable text.
const box: React.CSSProperties = { background: "var(--tray)", border: "1px solid var(--line)", borderRadius: 10, fontSize: 14, lineHeight: "22px", color: "var(--ink)" };

export function BrandView({ slug, name, initial, hero, tab: first }: Props) {
  const router = useRouter();
  const [saved, setSaved] = useState<Identity | null>(initial);
  const [v, setV] = useState<Identity | null>(initial);
  const [tab, setTab] = useState<BrandTab>(first);
  const [work, setWork] = useState<Work | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ask, setAsk] = useState(false);
  const [now] = useState(() => Date.now());
  const clear = useCallback(() => setWork(null), []);
  const dirty = JSON.stringify(v) !== JSON.stringify(saved);
  const set = (p: Partial<Identity>) => setV((x) => (x ? { ...x, ...p } : x));

  const read = useCallback(() => {
    setAsk(false); setBusy(true); setErr(null);
    setWork({ who: "analyst", what: "Iris is reading your store, website, Instagram and research", usually: "About a minute", since: Date.now() });
    readBrand(slug).then((r) => {
      if (r.error || !r.identity) { setErr(r.error ?? "Iris couldn’t read the brand"); setWork({ done: r.error ?? "Iris couldn’t read the brand", bad: true }); }
      else { setSaved(r.identity); setV(r.identity); setWork({ done: "Your brand is read — check it and change anything" }); router.refresh(); }
    }).catch((e: Error) => { setErr(e.message); setWork(null); }).finally(() => setBusy(false));
  }, [slug, router]);
  const started = useRef(false);
  // The first visit reads the brand straight away: there is nothing to type.
  useEffect(() => { if (!initial && !started.current) { started.current = true; read(); } }, [initial, read]);
  const save = () => { if (!v) return; setBusy(true); setErr(null); saveBrand(slug, v).then((r) => { if (r.identity) { setSaved(r.identity); setV(r.identity); setWork({ done: "Saved — new ads use it" }); } else setErr(r.error ?? "Couldn’t save"); }).finally(() => setBusy(false)); };
  const done: Record<BrandTab, boolean> = { company: Boolean(v?.what), voice: Boolean(v?.tone), category: Boolean(v?.needs.length), audiences: Boolean(v?.audiences.length), kit: Boolean(v?.colors.length) };

  return (
    <div className="scroll">
      <div style={{ padding: "28px 32px 120px" }}>
        <div className="row between g12" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
          <div className="col g4">
            <h1 style={{ fontSize: 26, lineHeight: "32px", fontWeight: 600, letterSpacing: "-0.015em" }}>Brand</h1>
            <span className="sm i3">{v ? <>Read from {v.sources.join(", ") || "your store"} · {ago(v.at, now)}{v.edited ? " · edited by you" : ""}</> : "Read from your store, website, Instagram and research"}</span>
          </div>
          <button type="button" className="btn" disabled={busy} onClick={() => (saved?.edited ? setAsk(true) : read())}>{busy ? <Icon name="spinner" size={13} className="spin" /> : <AgentFace kind="analyst" size={16} />}Read again</button>
        </div>

        {/* one topic a tab, underlined like a document's sections */}
        <div className="row g24" role="tablist" style={{ marginTop: 20, borderBottom: "1px solid var(--line)" }}>
          {TABS.map(([k, t]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className="row g6"
              style={{ height: 40, fontSize: 14, fontWeight: tab === k ? 600 : 500, color: tab === k ? "var(--ink)" : "var(--ink-3)", boxShadow: tab === k ? "inset 0 -2px 0 var(--ink)" : "none" }}>
              {t}{v && !done[k] && <span title="Empty" style={{ width: 6, height: 6, borderRadius: 99, background: "#E9B949" }} />}</button>))}
        </div>

        {err && <div className="row g8 sm" style={{ marginTop: 16, padding: "10px 14px", borderRadius: 12, background: "#FBEDE6", color: "#B4532A" }}><Icon name="warning-circle" size={14} weight="fill" color="#B4532A" />{err}</div>}

        {!v ? (
          <div className="col g12" style={{ padding: "64px 0", alignItems: "center", textAlign: "center" }}>
            <AgentFace kind="analyst" size={44} mood={busy ? "focus" : "happy"} />
            <span style={{ fontSize: 18, fontWeight: 600 }}>{busy ? "Iris is reading your brand" : "Your brand isn’t read yet"}</span>
            <span className="sm i3">About a minute</span>
            {!busy && <button type="button" className="btn dark" onClick={read}>Read my brand</button>}
          </div>
        ) : tab === "kit" ? (
          <div className="row top g40" style={{ marginTop: 8, flexWrap: "wrap" }}>
            <div className="col fill" style={{ minWidth: 360, flexBasis: 600 }}>
              <Section title="Logo" desc="A simple version of your logo. It sits small at the top of your ads.">
                <Logo slug={slug} id={v.logo} name={name} onChange={(logo) => set({ logo })} />
              </Section>
              <Section title="Colours" desc="Your ads are built from these. The role says where each one goes.">
                {v.colors.map((c, i) => (
                  <div key={i} className="row g10" style={{ ...box, padding: "8px 8px 8px 10px" }}>
                    <label style={{ width: 32, height: 32, borderRadius: 8, background: c.hex, boxShadow: "inset 0 0 0 1px rgba(18,18,18,.12)", flexShrink: 0, cursor: "pointer", position: "relative", overflow: "hidden" }} title="Pick a colour">
                      <input type="color" value={c.hex} onChange={(e) => set({ colors: v.colors.map((x, j) => (j === i ? { ...x, hex: e.target.value.toUpperCase() } : x)) })} style={{ opacity: 0, position: "absolute", inset: 0, cursor: "pointer" }} /></label>
                    <input value={c.hex} onChange={(e) => { const h = hexOf(e.target.value); set({ colors: v.colors.map((x, j) => (j === i ? { ...x, hex: h ?? e.target.value.slice(0, 7) } : x)) }); }} aria-label="Hex" style={{ ...bare, width: 90, fontFamily: "ui-monospace, monospace", fontSize: 13 }} />
                    <select value={c.role} onChange={(e) => set({ colors: v.colors.map((x, j) => (j === i ? { ...x, role: e.target.value } : x)) })} aria-label="Role" style={{ ...bare, width: "auto", flex: 1, fontSize: 13, color: "var(--ink-2)" }}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select>
                    <Bin onClick={() => set({ colors: v.colors.filter((_, j) => j !== i) })} />
                  </div>))}
                {v.colors.length < 8 && <AddRow label="Add a colour" onClick={() => set({ colors: [...v.colors, { hex: "#121212", role: "Accent" }] })} />}
              </Section>
              <Section title="Fonts" desc="From your storefront. Leave empty and your ads pick a clean pair.">
                <div className="row g12"><Field label="Headings"><Line value={v.fonts.heading} onChange={(x) => set({ fonts: { ...v.fonts, heading: x } })} placeholder="e.g. Playfair Display" /></Field>
                  <Field label="Body"><Line value={v.fonts.body} onChange={(x) => set({ fonts: { ...v.fonts, body: x } })} placeholder="e.g. Inter" /></Field></div>
              </Section>
            </div>
            <Preview v={v} name={name} hero={hero} />
          </div>
        ) : (
          <div className="col" style={{ marginTop: 8 }}>
            {tab === "company" && <>
              <Section title="What we do" desc="A direct, fluff-free line on what your business does.">
                <Area value={v.what} onChange={(x) => set({ what: x })} rows={2} placeholder="What you sell, to whom, and how it’s different" />
              </Section>
              <Section title="What makes us special" desc="The claims only you can make. Every one must be true.">
                <Rows items={v.claims} onChange={(claims) => set({ claims })} placeholder="Something only you can say" max={8} add="Add a claim" />
              </Section>
            </>}
            {tab === "voice" && <>
              <Section title="Our tone of voice" desc="How your brand sounds. Remy writes every ad in it.">
                <Area value={v.tone} onChange={(x) => set({ tone: x })} rows={5} placeholder="How you sound, in a few sentences" />
              </Section>
              <Section title="Words and phrases we use" desc="Press Enter after each one." aside={v.use.length ? <button type="button" className="xs" style={{ color: "var(--blue)" }} onClick={() => set({ use: [] })}>Clear all</button> : null}>
                <Chips items={v.use} onChange={(use) => set({ use })} placeholder="Add a word or phrase" />
              </Section>
              <Section title="Words and phrases we avoid" desc="Claims and words your ads must never use." aside={<span className="xs i3">Optional</span>}>
                <Chips items={v.avoid} onChange={(avoid) => set({ avoid })} placeholder="Add a word or claim" bad />
              </Section>
            </>}
            {tab === "category" && <>
              <Section title="Category" desc="How your industry is defined for marketing.">
                <Line value={v.category} onChange={(x) => set({ category: x })} placeholder="e.g. Sensitive-skin skincare" />
              </Section>
              <Section title="Category needs" desc="The reasons people buy what you sell. Each need is an advertising opportunity.">
                <Rows items={v.needs} onChange={(needs) => set({ needs })} placeholder="I need …" max={12} add="Add a need" />
              </Section>
            </>}
            {tab === "audiences" && (
              <Section title="Audiences" desc="The people you sell to. Each ad is written for one of them.">
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 380px), 1fr))", gap: 12 }}>
                {v.audiences.map((a, i) => (
                  <div key={i} className="col g10" style={{ padding: 16, borderRadius: 12, border: "1px solid var(--line)", background: "#fff" }}>
                    <span className="row between"><span className="xs i2 w5">Audience name</span><Bin onClick={() => set({ audiences: v.audiences.filter((_, j) => j !== i) })} /></span>
                    <Line value={a.name} onChange={(x) => set({ audiences: v.audiences.map((y, j) => (j === i ? { ...y, name: x.slice(0, 80) } : y)) })} placeholder="e.g. Adult hormonal-acne women" />
                    <span className="xs i2 w5">Additional context <span className="i3" style={{ fontWeight: 400 }}>· optional</span></span>
                    <Area value={a.context} onChange={(x) => set({ audiences: v.audiences.map((y, j) => (j === i ? { ...y, context: x.slice(0, 400) } : y)) })} rows={4} placeholder="Who they are, what they want, how they feel" />
                  </div>))}
                </div>
                {v.audiences.length < 8 && <AddRow label="Add an audience" onClick={() => set({ audiences: [...v.audiences, { name: "", context: "" }] })} />}
              </Section>
            )}
          </div>
        )}
      </div>

      {dirty && v && <div className="row g10" role="status" style={{ position: "fixed", bottom: 22, left: "50%", transform: "translateX(-50%)", zIndex: 50, padding: "8px 8px 8px 16px", borderRadius: 12, background: "#121212", color: "#fff", boxShadow: "0 18px 50px rgba(18,18,18,.3)" }}>
        <span className="row g6 sm"><span style={{ width: 7, height: 7, borderRadius: 99, background: "#FFB020" }} />Not saved yet</span>
        <button type="button" className="btn sm" style={{ background: "transparent", color: "#fff", borderColor: "rgba(255,255,255,.25)" }} onClick={() => setV(saved)}>Undo</button>
        <button type="button" className="btn sm" disabled={busy} onClick={save}>{busy && <Icon name="spinner" size={12} className="spin" />}Save</button>
      </div>}
      {ask && <Modal icon={<AgentFace kind="analyst" size={18} />} title="Read your brand again?" sub="Iris writes it fresh — your edits here are replaced" onClose={() => setAsk(false)} width={420}
        footer={<><button type="button" className="btn quiet" onClick={() => setAsk(false)}>Cancel</button><button type="button" className="btn dark" onClick={read}>Read again</button></>}><span className="sm i2">You last edited it {saved?.edited ? ago(saved.edited, now) : ""}.</span></Modal>}
      <Working work={work} onClear={clear} />
    </div>
  );
}

/** A section as a settings row across the page: its name and one grey line on the left, its fields filling the rest. */
function Section({ title, desc, aside, children }: { title: string; desc: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="row top g40" style={{ padding: "28px 0", borderBottom: "1px solid var(--line)", flexWrap: "wrap" }}>
      <div className="col g4" style={{ width: 300, flexShrink: 0 }}>
        <span style={{ fontSize: 15, lineHeight: "22px", fontWeight: 600 }}>{title}</span>
        <span className="sm i3">{desc}</span>
        {aside && <span style={{ paddingTop: 4 }}>{aside}</span>}
      </div>
      <div className="col g10 fill" style={{ minWidth: 320 }}>{children}</div>
    </section>
  );
}
const Field = ({ label, children }: { label: string; children: React.ReactNode }) => <span className="col g6 fill"><span className="xs i2 w5">{label}</span>{children}</span>;
const Line = ({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) =>
  <span className="row" style={{ ...box, height: 44, padding: "0 14px" }}><input value={value} onChange={(e) => onChange(e.target.value.slice(0, 120))} placeholder={placeholder} style={bare} /></span>;
const Area = ({ value, onChange, rows, placeholder }: { value: string; onChange: (v: string) => void; rows: number; placeholder?: string }) =>
  <textarea value={value} onChange={(e) => onChange(e.target.value.slice(0, 800))} rows={rows} placeholder={placeholder} style={{ ...box, padding: "12px 14px", resize: "vertical", font: "inherit", fontSize: 14, outline: 0 }} />;
const Bin = ({ onClick }: { onClick: () => void }) => <button type="button" aria-label="Remove" title="Remove" onClick={onClick} className="hv-2" style={{ width: 28, height: 28, borderRadius: 7, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Icon name="x" size={13} color="#8B8883" /></button>;
const AddRow = ({ label, onClick }: { label: string; onClick: () => void }) =>
  <button type="button" onClick={onClick} className="row g8 hv" style={{ height: 44, padding: "0 14px", borderRadius: 10, border: "1px dashed var(--line-2)", fontSize: 13, color: "var(--ink-2)" }}><Icon name="plus" size={13} />{label}</button>;

/** A list edited one line at a time — each line a filled box with its own remove, and one more to add. */
function Rows({ items, onChange, placeholder, max, add }: { items: string[]; onChange: (v: string[]) => void; placeholder: string; max: number; add: string }) {
  return <div className="col g8">
    {items.map((x, i) => (
      <div key={i} className="row g6" style={{ ...box, padding: "4px 6px 4px 14px", minHeight: 44 }}>
        <textarea value={x} onChange={(e) => onChange(items.map((y, j) => (j === i ? e.target.value.replace(/\n/g, " ").slice(0, 200) : y)))} placeholder={placeholder} rows={1}
          style={{ ...bare, resize: "none", fontSize: 14, lineHeight: "22px", padding: "7px 0", fieldSizing: "content" } as React.CSSProperties} />
        <Bin onClick={() => onChange(items.filter((_, j) => j !== i))} />
      </div>))}
    {items.length < max && <AddRow label={add} onClick={() => onChange([...items, ""])} />}
  </div>;
}
/** Words as quoted chips: type and press Enter (or a comma) to add one. */
function Chips({ items, onChange, placeholder, bad }: { items: string[]; onChange: (v: string[]) => void; placeholder: string; bad?: boolean }) {
  const [t, setT] = useState("");
  const add = () => { const s = t.replace(/,$/, "").trim(); if (s && !items.includes(s)) onChange([...items, s.slice(0, 60)]); setT(""); };
  return <div className="row g8" style={{ ...box, flexWrap: "wrap", padding: 10, minHeight: 52 }}>
    {items.map((x) => <span key={x} className="row g4" style={{ height: 30, padding: "0 6px 0 11px", borderRadius: 8, fontSize: 13, background: "#fff", color: bad ? "var(--red)" : "var(--ink)", border: `1px solid ${bad ? "#F3D3CF" : "var(--line)"}` }}>“{x}”
      <button type="button" aria-label={`Remove ${x}`} onClick={() => onChange(items.filter((y) => y !== x))} style={{ width: 20, height: 20, borderRadius: 5, display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="x" size={10} color="#8B8883" /></button></span>)}
    <input value={t} onChange={(e) => setT(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(); } }} onBlur={add} placeholder={placeholder} style={{ ...bare, width: "auto", flex: 1, minWidth: 160, fontSize: 13, height: 30 }} />
  </div>;
}
function Logo({ slug, id, name, onChange }: { slug: string; id: string | null; name: string; onChange: (id: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const up = (f?: File) => { if (!f) return; setBusy(true); setErr(null); const fd = new FormData(); fd.set("file", f); uploadLogo(slug, fd).then((r) => (r.id ? onChange(r.id) : setErr(r.error ?? "Couldn’t add it"))).finally(() => setBusy(false)); };
  const tile: React.CSSProperties = { width: 150, height: 110, borderRadius: 12, display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" };
  return <div className="col g8">
    <div className="row g12">
      <span style={{ ...tile, background: "repeating-conic-gradient(#F3F2EF 0% 25%, #fff 0% 50%) 50% / 14px 14px", boxShadow: "inset 0 0 0 1px var(--line)" }}>
        {id ? <img src={`/api/assets/${id}`} alt="" style={{ maxWidth: "80%", maxHeight: "60%", objectFit: "contain" }} /> : <span style={{ fontSize: 20, fontWeight: 700, letterSpacing: "-0.02em" }}>{name}</span>}</span>
      <button type="button" disabled={busy} onClick={() => ref.current?.click()} className="col g6 hv" style={{ ...tile, border: "1px dashed var(--line-2)", fontSize: 13, color: "var(--ink-2)" }}>
        {busy ? <Icon name="spinner" size={16} className="spin" /> : <Icon name="plus" size={16} />}{id ? "Change logo" : "Add logo"}</button>
    </div>
    {!id && <span className="xs i3">Until you add one, ads set your name as a wordmark</span>}
    {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
    <input ref={ref} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden onChange={(e) => { up(e.target.files?.[0]); e.target.value = ""; }} />
  </div>;
}
/** A feed ad in the kit, so the colours and fonts are judged together — a check of the kit, not a finished ad. */
function Preview({ v, name, hero }: { v: Identity; name: string; hero: { title: string; image: string } | null }) {
  const by = (r: string) => v.colors.find((c) => c.role === r)?.hex;
  const bg = by("Background") ?? by("Primary") ?? "#F3F2EF", ink = by("Text") ?? "#121212", accent = by("Accent") ?? by("Primary") ?? ink;
  const head = v.fonts.heading ? `"${v.fonts.heading}", Georgia, serif` : "Georgia, serif", body = v.fonts.body ? `"${v.fonts.body}", Inter, sans-serif` : "Inter, sans-serif";
  const line = v.use[0] ? v.use[0].replace(/^./, (x) => x.toUpperCase()) : v.claims[0]?.split(/[.,—]/)[0] ?? "Your headline";
  return (
    <div className="col g10" style={{ width: 340, maxWidth: "100%", position: "sticky", top: 0 }} title="Your colours and fonts together — a check of the kit, not a finished ad">
      <div style={{ aspectRatio: "4 / 5", borderRadius: 16, background: bg, overflow: "hidden", position: "relative", boxShadow: "0 0 0 1px var(--line), 0 16px 40px rgba(18,18,18,.08)", display: "flex", flexDirection: "column", padding: 24 }}>
        {v.logo ? <img src={`/api/assets/${v.logo}`} alt="" style={{ height: 20, objectFit: "contain", alignSelf: "flex-start" }} /> : <span style={{ fontFamily: head, fontSize: 15, fontWeight: 700, color: ink, letterSpacing: "0.02em" }}>{name}</span>}
        <span style={{ fontFamily: head, fontSize: 32, lineHeight: "36px", color: ink, marginTop: 20, maxWidth: "82%" }}>{line}</span>
        {v.claims[0] && <span style={{ fontFamily: body, fontSize: 12, lineHeight: "17px", color: ink, opacity: 0.75, marginTop: 10, maxWidth: "62%" }}>{v.claims[0].slice(0, 90)}</span>}
        {hero && <img src={hero.image} alt="" style={{ position: "absolute", right: 14, bottom: 14, width: "52%", height: "52%", objectFit: "contain" }} />}
        <span style={{ marginTop: "auto", alignSelf: "flex-start", fontFamily: body, fontSize: 12, fontWeight: 600, padding: "8px 16px", borderRadius: 99, background: accent, color: bg }}>Shop now</span>
      </div>
    </div>
  );
}
