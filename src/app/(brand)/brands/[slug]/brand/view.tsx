"use client";
/* eslint-disable @next/next/no-img-element -- the brand's logo and product photo */
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { AgentFace } from "@/components/agent";
import { Modal } from "@/components/modal";
import { Working, type Work } from "@/components/working";
import { cleanIdentity, filled, hexOf, ROLES, type Identity } from "@/lib/brand/identity-rules";
import { readBrand, saveBrand, uploadLogo } from "./actions";

/**
 * Brand: who the brand is and how it looks, the two things every ad is made from. Iris reads it from what the brand is connected to —
 * its Shopify store and storefront, Instagram, market research — and the brand corrects anything here. Strategy: company, voice,
 * category needs, audiences. Kit: logo, colours, fonts, with a preview of an ad in them.
 */
type Props = { slug: string; name: string; initial: Identity | null; hero: { title: string; image: string } | null; tab: "strategy" | "kit" };
const ago = (iso: string, now: number) => { const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60000)); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
const field = { border: 0, outline: 0, background: "transparent", font: "inherit", width: "100%", color: "inherit" } as const;

export function BrandView({ slug, name, initial, hero, tab: first }: Props) {
  const router = useRouter();
  const [saved, setSaved] = useState<Identity | null>(initial);
  const [v, setV] = useState<Identity | null>(initial);
  const [tab, setTab] = useState(first);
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

  const f = filled(v);
  return (
    <div className="scroll" style={{ padding: "22px 24px 110px" }}>
      <div className="col g16">
        <div className="row between g12" style={{ flexWrap: "wrap" }}>
          <div className="col g2">
            <h1 className="h2" style={{ fontWeight: 600 }}>Brand</h1>
            <span className="xs i3">{v ? <>Read from {v.sources.join(", ") || "your store"}{` · ${ago(v.at, now)}`}{v.edited ? " · changed by you" : ""} · {f.done} of {f.of} parts filled</> : "Iris reads it from your Shopify store, website, Instagram and research"}</span>
          </div>
          <div className="row g8">
            <div className="seg" role="tablist">{([["strategy", "Strategy"], ["kit", "Kit"]] as const).map(([k, t]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={`o${tab === k ? " on" : ""}`} onClick={() => setTab(k)}>{t}</button>)}</div>
            <button type="button" className="btn" disabled={busy} onClick={() => (saved?.edited ? setAsk(true) : read())}>{busy ? <Icon name="spinner" size={13} className="spin" /> : <AgentFace kind="analyst" size={16} />}Read again</button>
          </div>
        </div>
        {err && <div className="row g8 sm" style={{ padding: "10px 14px", borderRadius: 12, background: "#FBEDE6", color: "#B4532A" }}><Icon name="warning-circle" size={14} weight="fill" color="#B4532A" />{err}</div>}

        {!v ? (
          <div className="card col g10" style={{ padding: "40px 20px", alignItems: "center", textAlign: "center" }}>
            <AgentFace kind="analyst" size={40} mood={busy ? "focus" : "happy"} />
            <span className="h3" style={{ fontWeight: 600 }}>{busy ? "Iris is reading your brand" : "Your brand isn’t read yet"}</span>
            <span className="sm i3" style={{ maxWidth: 440 }}>What you sell, how you talk, who buys, your colours — from your Shopify store, website, Instagram and research</span>
            {!busy && <button type="button" className="btn dark" onClick={read}>Read my brand</button>}
          </div>
        ) : tab === "strategy" ? (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 440px), 1fr))", gap: 16, alignItems: "start" }}>
            <Card icon="store" title="Company" sub="What you do and what makes you different">
              <Label t="What we do" /><Area value={v.what} onChange={(x) => set({ what: x })} rows={3} placeholder="One or two plain sentences" />
              <Label t="What makes us special" /><Rows items={v.claims} onChange={(claims) => set({ claims })} placeholder="Something only you can say" max={8} long />
            </Card>
            <Card icon="msg" title="Voice" sub="How every ad talks">
              <Label t="Tone of voice" /><Area value={v.tone} onChange={(x) => set({ tone: x })} rows={4} placeholder="How you sound, in a few sentences" />
              <Label t="Words we use" /><Chips items={v.use} onChange={(use) => set({ use })} placeholder="Add a word or phrase" />
              <Label t="Words we avoid" /><Chips items={v.avoid} onChange={(avoid) => set({ avoid })} placeholder="Add a word or claim to avoid" bad />
            </Card>
            <Card icon="tag" title="Category" sub="The needs your category sells to — each one an ad angle">
              <Label t="Category" /><Line value={v.category} onChange={(x) => set({ category: x })} placeholder="e.g. Sensitive-skin skincare" />
              <Label t="What buyers need" /><Rows items={v.needs} onChange={(needs) => set({ needs })} placeholder="I need …" max={12} />
            </Card>
            <Card icon="users" title="Audiences" sub="Who you sell to — Remy writes for one in each ad">
              {v.audiences.map((a, i) => (
                <div key={i} className="col g4" style={{ padding: 10, borderRadius: 10, background: "var(--tray)" }}>
                  <span className="row g8"><span className="input sm fill" style={{ background: "#fff" }}><input value={a.name} onChange={(e) => set({ audiences: v.audiences.map((x, j) => (j === i ? { ...x, name: e.target.value.slice(0, 80) } : x)) })} placeholder="Audience name" style={{ ...field, fontWeight: 500 }} /></span>
                    <button type="button" className="btn quiet sm ic" aria-label="Remove audience" onClick={() => set({ audiences: v.audiences.filter((_, j) => j !== i) })}><Icon name="x" size={12} /></button></span>
                  <textarea className="input" value={a.context} onChange={(e) => set({ audiences: v.audiences.map((x, j) => (j === i ? { ...x, context: e.target.value.slice(0, 400) } : x)) })} rows={2} placeholder="Who they are and what they want" style={{ height: "auto", padding: "8px 10px", resize: "vertical", font: "inherit", background: "#fff" }} />
                </div>))}
              {v.audiences.length < 8 && <button type="button" className="btn quiet sm" style={{ alignSelf: "flex-start" }} onClick={() => set({ audiences: [...v.audiences, { name: "", context: "" }] })}><Icon name="plus" size={12} />Add audience</button>}
            </Card>
          </div>
        ) : (
          <div className="row top g16" style={{ flexWrap: "wrap" }}>
            <div className="col g16 fill" style={{ minWidth: 320, flexBasis: 480 }}>
              <Card icon="image" title="Logo" sub="Shown small on every ad">
                <Logo slug={slug} id={v.logo} name={name} onChange={(logo) => set({ logo })} />
              </Card>
              <Card icon="swatches" title="Colours" sub="Your ads are built from these">
                {v.colors.map((c, i) => (
                  <div key={i} className="row g8">
                    <label style={{ width: 36, height: 36, borderRadius: 8, background: c.hex, boxShadow: "inset 0 0 0 1px rgba(18,18,18,.12)", flexShrink: 0, cursor: "pointer", position: "relative", overflow: "hidden" }} title="Pick a colour">
                      <input type="color" value={c.hex} onChange={(e) => set({ colors: v.colors.map((x, j) => (j === i ? { ...x, hex: e.target.value.toUpperCase() } : x)) })} style={{ opacity: 0, position: "absolute", inset: 0, cursor: "pointer" }} /></label>
                    <span className="input sm" style={{ width: 110 }}><input value={c.hex} onChange={(e) => { const h = hexOf(e.target.value); set({ colors: v.colors.map((x, j) => (j === i ? { ...x, hex: h ?? e.target.value.slice(0, 7) } : x)) }); }} style={{ ...field, fontFamily: "ui-monospace, monospace" }} aria-label="Hex" /></span>
                    <select className="input sm" value={c.role} onChange={(e) => set({ colors: v.colors.map((x, j) => (j === i ? { ...x, role: e.target.value } : x)) })} style={{ width: 140 }} aria-label="Role">{ROLES.map((r) => <option key={r}>{r}</option>)}</select>
                    <button type="button" className="btn quiet sm ic" aria-label="Remove colour" onClick={() => set({ colors: v.colors.filter((_, j) => j !== i) })}><Icon name="x" size={12} /></button>
                  </div>))}
                {v.colors.length < 8 && <button type="button" className="btn quiet sm" style={{ alignSelf: "flex-start" }} onClick={() => set({ colors: [...v.colors, { hex: "#121212", role: "Accent" }] })}><Icon name="plus" size={12} />Add colour</button>}
              </Card>
              <Card icon="pen" title="Fonts" sub="From your storefront">
                <div className="row g10"><span className="col g4 fill"><Label t="Headings" /><Line value={v.fonts.heading} onChange={(x) => set({ fonts: { ...v.fonts, heading: x } })} placeholder="e.g. Playfair Display" /></span>
                  <span className="col g4 fill"><Label t="Body" /><Line value={v.fonts.body} onChange={(x) => set({ fonts: { ...v.fonts, body: x } })} placeholder="e.g. Inter" /></span></div>
              </Card>
            </div>
            <Preview v={v} name={name} hero={hero} />
          </div>
        )}
      </div>

      {dirty && v && <div className="row g10" role="status" style={{ position: "fixed", bottom: 22, left: "50%", transform: "translateX(-50%)", zIndex: 50, padding: "8px 8px 8px 16px", borderRadius: 12, background: "#121212", color: "#fff", boxShadow: "0 18px 50px rgba(18,18,18,.3)" }}>
        <span className="row g6 sm"><span style={{ width: 7, height: 7, borderRadius: 99, background: "#FFB020" }} />Not saved yet</span>
        <button type="button" className="btn sm" style={{ background: "transparent", color: "#fff", borderColor: "rgba(255,255,255,.25)" }} onClick={() => setV(saved)}>Undo</button>
        <button type="button" className="btn sm" disabled={busy} onClick={save}>{busy && <Icon name="spinner" size={12} className="spin" />}Save</button>
      </div>}
      {ask && <Modal icon={<AgentFace kind="analyst" size={18} />} title="Read your brand again?" sub="Iris writes it fresh from your store, website, Instagram and research — your changes here are replaced" onClose={() => setAsk(false)} width={440}
        footer={<><button type="button" className="btn quiet" onClick={() => setAsk(false)}>Cancel</button><button type="button" className="btn dark" onClick={read}>Read again</button></>}><span className="sm i2">Last changed by you {saved?.edited ? ago(saved.edited, now) : ""}.</span></Modal>}
      <Working work={work} onClear={clear} />
    </div>
  );
}

function Card({ icon, title, sub, children }: { icon: Parameters<typeof Icon>[0]["name"]; title: string; sub: string; children: React.ReactNode }) {
  return (
    <div className="card" style={{ padding: 16, gap: 10 }}>
      <div className="row g10" style={{ paddingBottom: 4 }}>
        <span style={{ width: 30, height: 30, borderRadius: 8, background: "var(--tray)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Icon name={icon} size={15} color="#55534F" /></span>
        <span className="col"><span className="h3" style={{ fontWeight: 600 }}>{title}</span><span className="xs i3">{sub}</span></span>
      </div>
      {children}
    </div>
  );
}
const Label = ({ t }: { t: string }) => <span className="xs i2 w5" style={{ paddingTop: 2 }}>{t}</span>;
const Line = ({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) => <span className="input"><input value={value} onChange={(e) => onChange(e.target.value.slice(0, 120))} placeholder={placeholder} style={field} /></span>;
const Area = ({ value, onChange, rows, placeholder }: { value: string; onChange: (v: string) => void; rows: number; placeholder?: string }) =>
  <textarea className="input" value={value} onChange={(e) => onChange(e.target.value.slice(0, 800))} rows={rows} placeholder={placeholder} style={{ height: "auto", padding: "8px 10px", resize: "vertical", font: "inherit", lineHeight: "20px" }} />;

/** A list edited line by line: each line its own field, a cross to remove it, one to add. */
function Rows({ items, onChange, placeholder, max, long }: { items: string[]; onChange: (v: string[]) => void; placeholder: string; max: number; long?: boolean }) {
  const edit = (i: number, t: string) => onChange(items.map((y, j) => (j === i ? t.slice(0, 200) : y)));
  return <div className="col g6">
    {items.map((x, i) => (
      <span key={i} className={`row g6${long ? " top" : ""}`}>{long
        ? <textarea className="input fill" value={x} onChange={(e) => edit(i, e.target.value.replace(/\n/g, " "))} rows={2} placeholder={placeholder} style={{ height: "auto", padding: "6px 10px", resize: "none", font: "inherit", fontSize: 13, lineHeight: "18px" }} />
        : <span className="input sm fill"><input value={x} onChange={(e) => edit(i, e.target.value)} placeholder={placeholder} style={field} /></span>}
        <button type="button" className="btn quiet sm ic" aria-label="Remove" onClick={() => onChange(items.filter((_, j) => j !== i))}><Icon name="x" size={12} /></button></span>))}
    {items.length < max && <button type="button" className="btn quiet sm" style={{ alignSelf: "flex-start" }} onClick={() => onChange([...items, ""])}><Icon name="plus" size={12} />Add</button>}
  </div>;
}
/** Words as chips: type and press Enter (or a comma) to add one. */
function Chips({ items, onChange, placeholder, bad }: { items: string[]; onChange: (v: string[]) => void; placeholder: string; bad?: boolean }) {
  const [t, setT] = useState("");
  const add = () => { const s = t.replace(/,$/, "").trim(); if (s && !items.includes(s)) onChange([...items, s.slice(0, 60)]); setT(""); };
  return <div className="row g6" style={{ flexWrap: "wrap", padding: 8, borderRadius: 8, border: "1px solid var(--line-2)", minHeight: 40 }}>
    {items.map((x) => <span key={x} className="row g4" style={{ height: 26, padding: "0 4px 0 9px", borderRadius: 6, fontSize: 12, background: bad ? "var(--red-bg)" : "var(--tray)", color: bad ? "var(--red)" : "var(--ink)", border: `1px solid ${bad ? "#F3D3CF" : "var(--line)"}` }}>{x}
      <button type="button" aria-label={`Remove ${x}`} onClick={() => onChange(items.filter((y) => y !== x))} style={{ width: 18, height: 18, borderRadius: 4, display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="x" size={9} /></button></span>)}
    <input value={t} onChange={(e) => setT(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(); } }} onBlur={add} placeholder={placeholder} style={{ ...field, width: "auto", flex: 1, minWidth: 140, fontSize: 13 }} />
  </div>;
}
function Logo({ slug, id, name, onChange }: { slug: string; id: string | null; name: string; onChange: (id: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const up = (f?: File) => { if (!f) return; setBusy(true); setErr(null); const fd = new FormData(); fd.set("file", f); uploadLogo(slug, fd).then((r) => (r.id ? onChange(r.id) : setErr(r.error ?? "Couldn’t add it"))).finally(() => setBusy(false)); };
  return <div className="row g12">
    <span style={{ width: 120, height: 72, borderRadius: 10, background: "repeating-conic-gradient(#F3F2EF 0% 25%, #fff 0% 50%) 50% / 14px 14px", boxShadow: "inset 0 0 0 1px var(--line)", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
      {id ? <img src={`/api/assets/${id}`} alt="" style={{ maxWidth: "86%", maxHeight: "70%", objectFit: "contain" }} /> : <span style={{ fontSize: 18, fontWeight: 700, letterSpacing: "-0.02em" }}>{name}</span>}</span>
    <span className="col g6"><button type="button" className="btn sm" disabled={busy} onClick={() => ref.current?.click()}>{busy ? <Icon name="spinner" size={12} className="spin" /> : <Icon name="upload" size={12} />}{id ? "Change logo" : "Upload logo"}</button>
      {!id && <span className="xs i3">Until then ads set your name as a wordmark</span>}{err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}</span>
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
    <div className="col g8" style={{ width: 320, maxWidth: "100%", position: "sticky", top: 0 }}>
      <div style={{ aspectRatio: "4 / 5", borderRadius: 14, background: bg, overflow: "hidden", position: "relative", boxShadow: "0 0 0 1px var(--line), 0 12px 32px rgba(18,18,18,.08)", display: "flex", flexDirection: "column", padding: 22 }}>
        {v.logo ? <img src={`/api/assets/${v.logo}`} alt="" style={{ height: 18, objectFit: "contain", alignSelf: "flex-start" }} /> : <span style={{ fontFamily: head, fontSize: 14, fontWeight: 700, color: ink, letterSpacing: "0.02em" }}>{name}</span>}
        <span style={{ fontFamily: head, fontSize: 30, lineHeight: "34px", color: ink, marginTop: 18, maxWidth: "80%" }}>{line}</span>
        {v.claims[0] && <span style={{ fontFamily: body, fontSize: 12, lineHeight: "17px", color: ink, opacity: 0.75, marginTop: 8, maxWidth: "70%" }}>{cleanIdentity(v).claims[0].slice(0, 90)}</span>}
        {hero && <img src={hero.image} alt="" style={{ position: "absolute", right: 14, bottom: 14, width: "52%", height: "52%", objectFit: "contain" }} />}
        <span style={{ marginTop: "auto", alignSelf: "flex-start", fontFamily: body, fontSize: 12, fontWeight: 600, padding: "7px 14px", borderRadius: 99, background: accent, color: bg }}>Shop now</span>
      </div>
      <div className="row" style={{ height: 14, borderRadius: 6, overflow: "hidden", boxShadow: "inset 0 0 0 1px var(--line)" }}>{v.colors.map((c) => <span key={c.hex} title={`${c.role} ${c.hex}`} style={{ flex: 1, background: c.hex }} />)}</div>
      <span className="xs i3">A check of the kit, not a finished ad</span>
    </div>
  );
}
