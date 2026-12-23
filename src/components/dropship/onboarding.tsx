"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import type { DropshipProfile } from "@/lib/db/schema";
import { addProductImages, fillProduct, submitDropship } from "@/app/portal/[slug]/actions";
import { ProfileStep } from "@/app/portal/setup/[slug]/retailer";
import { imageList, missingRetail, retailValue, type DropshipProduct } from "@/lib/portal/dropship";
import { EXTRA_MAX, EXTRA_MIN } from "@/lib/portal/image-standard";
import { thumbOf } from "@/lib/portal/items";

/** The live workbook. It is updated in place, so the download is always the current sheet, not a copy checked into the app. */
const STANDARD_LINESHEET = "https://docs.google.com/spreadsheets/d/1fBKpuaQEQtDrbcqXz3ooMl-URtbwn1I6vuAspmMTsO4/export?format=xlsx&gid=1125712056";

function LinesheetUpload({ slug, onImported }: { slug: string; onImported: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [file, setFile] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [live, setLive] = useState("");
  const [downloaded, setDownloaded] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const readBox = useRef<HTMLDivElement>(null);
  const open = downloaded && confirmed;
  useEffect(() => { readBox.current?.scrollTo({ top: readBox.current.scrollHeight }); }, [live]);

  const run = (f: File) => {
    if (!open) return;
    setErr(null);
    setNote(null);
    setLive("");
    setFile(f.name);
    setBusy(true);
    const fd = new FormData();
    fd.set("file", f);
    void (async () => {
      try {
        const res = await fetch(`/portal/${slug}/linesheet/read`, { method: "POST", body: fd });
        if (!res.ok || !res.body) { setErr("Couldn’t read that file"); return; }
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.trim()) continue;
            const msg = JSON.parse(line) as { t: string; v?: string; note?: string };
            if (msg.t === "text" && msg.v) setLive((s) => s + msg.v);
            if (msg.t === "error") { setErr(msg.v || "Couldn’t read that file"); return; }
            if (msg.t === "done") { setNote(msg.note ?? null); onImported(); }
          }
        }
      } catch {
        setErr("Couldn’t read that file");
      } finally {
        setBusy(false);
      }
    })();
  };

  return (
    <div className="col g16">
      <div className="col g6">
        <span className="eyebrow">Kaviar / Linesheet</span>
        <h1 className="h1">Add your products</h1>
        <p className="lead">Download the standard linesheet, check the columns, then upload that file filled in. Another spreadsheet is refused.</p>
      </div>
      <div className="card col g16" style={{ padding: 20 }}>
        <div className="row g12" style={{ alignItems: "flex-start" }}>
          <span className="tnum" style={{ width: 22, height: 22, borderRadius: 99, background: downloaded ? "#1F8A5B" : "var(--ink)", color: "#fff", fontSize: 12, fontWeight: 600, display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{downloaded ? "✓" : "1"}</span>
          <div className="col g8 fill">
            <div className="col g2">
              <span className="sm w5">Download the standard linesheet</span>
              <span className="xs i3">One row per product. Brand, Product Name, and Barcode are required on every row.</span>
            </div>
            <a className="btn dark sm" href={STANDARD_LINESHEET} style={{ alignSelf: "flex-start" }} onClick={() => setDownloaded(true)}><Icon name="download" size={13} color="#fff" />{downloaded ? "Download again" : "Download the standard linesheet"}</a>
          </div>
        </div>
        <div className="row g12" style={{ alignItems: "flex-start", opacity: downloaded ? 1 : 0.45 }}>
          <span className="tnum" style={{ width: 22, height: 22, borderRadius: 99, background: confirmed ? "#1F8A5B" : "var(--ink)", color: "#fff", fontSize: 12, fontWeight: 600, display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>2</span>
          <label className="row g8" style={{ alignItems: "flex-start", cursor: downloaded ? "pointer" : "default" }}>
            <input type="checkbox" checked={confirmed} disabled={!downloaded} onChange={(e) => setConfirmed(e.target.checked)} style={{ marginTop: 2 }} />
            <span className="col g2"><span className="sm w5">I checked the standard file</span><span className="xs i3">I will fill this sheet and keep its columns. I won’t upload a different workbook.</span></span>
          </label>
        </div>
        <div className="row g12" style={{ alignItems: "flex-start" }}>
          <span className="tnum" style={{ width: 22, height: 22, borderRadius: 99, background: "var(--ink)", color: "#fff", fontSize: 12, fontWeight: 600, display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>3</span>
          <div className="col g8 fill">
            <span className="sm w5">Upload the filled file</span>
            <label className="col" style={{ alignItems: "center", justifyContent: "center", gap: 8, minHeight: 140, borderRadius: 14, border: `1.5px dashed ${open && over ? "var(--ink-3)" : "var(--line-2)"}`, background: open && over ? "#F4F2EE" : "var(--tray)", textAlign: "center", cursor: open ? "pointer" : "not-allowed", opacity: open ? 1 : 0.55 }}
              onDragOver={(e) => { if (!open) return; e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
              onDrop={(e) => { e.preventDefault(); setOver(false); if (!open) return; const f = e.dataTransfer.files[0]; if (f) run(f); }}>
              <input type="file" accept=".csv,.tsv,.xlsx" style={{ display: "none" }} disabled={!open || busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) run(f); }} />
              <Icon name="upload" size={18} color="var(--ink-3)" />
              <span className="sm w5">{busy ? `Creating products from ${file}` : open ? "Upload the filled standard linesheet" : "Download and confirm the standard file first"}</span>
              <span className="xs i3">KAVIAR Standard Linesheet only · .xlsx or CSV · up to 4 MB</span>
            </label>
          </div>
        </div>
        {(busy || live) && (
          <div ref={readBox} className="col" style={{ maxHeight: 160, overflowY: "auto", padding: "4px 2px" }}>
            <p className="sm" style={{ margin: 0, whiteSpace: "pre-wrap", lineHeight: 1.5 }}>
              {live}
              {busy && <span style={{ display: "inline-block", width: 7, height: 14, marginLeft: 2, background: "var(--ink)", verticalAlign: "text-bottom", animation: "kaviar-caret 1s steps(1) infinite" }} />}
            </p>
            <style>{`@keyframes kaviar-caret { 50% { opacity: 0 } }`}</style>
          </div>
        )}
        {note && <div className="notice amber">{note}</div>}
        {err && <div className="notice red">{err}</div>}
      </div>
    </div>
  );
}

function ProductRows({ slug, products, onDone, onReplace }: { slug: string; products: DropshipProduct[]; onDone: () => void; onReplace: () => void }) {
  const router = useRouter();
  const [openId, setOpenId] = useState<string | null>(null);
  const gaps = products.filter((p) => missingRetail(p).length).length;
  const money = (n: number | null) => (n == null ? "—" : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  return (
    <div className="col g16">
      <div className="row between">
        <div className="col g6">
          <span className="eyebrow">{products.length} products</span>
          <h1 className="h1">Your products</h1>
          <p className="lead">{gaps ? "Open a row to fill what that product is missing." : "Everything from the linesheet is filled in."}</p>
        </div>
        <button className="btn sm" onClick={onReplace}>Upload another file</button>
      </div>
      <div className="card" style={{ padding: 0, overflow: "hidden" }}>
        <div className="row" style={{ padding: "8px 16px", gap: 12 }}>
          <span className="xs i3 fill">Product</span>
          <span className="xs i3" style={{ width: 64 }}>Size</span>
          <span className="xs i3" style={{ width: 72, textAlign: "right" }}>MSRP</span>
          <span className="xs i3" style={{ width: 80, textAlign: "right" }}>Wholesale</span>
          <span className="xs i3" style={{ width: 72, textAlign: "right" }}>{gaps ? "Missing" : ""}</span>
        </div>
        {products.slice(0, 80).map((p) => {
          const missing = missingRetail(p);
          const open = openId === p.id;
          return (
            <div key={p.id} style={{ borderTop: "1px solid var(--line)" }}>
              <div className="row g12" role="button" tabIndex={0} onClick={() => setOpenId(open ? null : p.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpenId(open ? null : p.id); } }} style={{ padding: "8px 16px", alignItems: "center", cursor: "pointer" }}>
                {p.image ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={p.image} alt="" width={32} height={32} style={{ borderRadius: 6, objectFit: "cover", border: "1px solid var(--line)" }} /> : <span style={{ width: 32, height: 32, borderRadius: 6, background: "var(--tray)", flexShrink: 0 }} />}
                <span className="col fill" style={{ minWidth: 0 }}>
                  <span className="sm w5 ell">{p.name}</span>
                  <span className="xs i3 ell">{p.sku || p.barcode || "No SKU"}</span>
                </span>
                <span className="xs" style={{ width: 64 }}>{retailValue(p, "size") || "—"}</span>
                <span className="xs" style={{ width: 72, textAlign: "right" }}>{money(p.retail)}</span>
                <span className="xs" style={{ width: 80, textAlign: "right" }}>{money(p.wholesale)}</span>
                <span className="xs" style={{ width: 72, textAlign: "right", color: missing.length ? "var(--ink-2)" : "#1F8A5B" }}>{missing.length ? String(missing.length) : "Ready"}</span>
              </div>
              {open && <ProductEditor slug={slug} product={p} missing={missing} onSaved={() => router.refresh()} />}
            </div>
          );
        })}
      </div>
      {products.length > 80 && <span className="xs i3">Showing the first 80. The rest are saved.</span>}
      <button className="btn dark" style={{ alignSelf: "flex-start" }} onClick={onDone}>Continue</button>
    </div>
  );
}

function ExtraImages({ slug, product, onSaved }: { slug: string; product: DropshipProduct; onSaved: () => void }) {
  const pics = imageList(product.sheet?.images);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const upload = (list: FileList | null) => {
    if (!list?.length) return;
    const fd = new FormData();
    for (const f of list) fd.append("file", f);
    setErr(null);
    start(async () => {
      const r = await addProductImages(slug, product.id, fd);
      if (r.error) setErr(r.error);
      else onSaved();
    });
  };
  return (
    <div className="col g8">
      <span className="label">Additional images</span>
      <div className="row g8" style={{ flexWrap: "wrap", alignItems: "center" }}>
        {pics.map((src) => (
          <span key={src} style={{ width: 48, height: 48, borderRadius: 8, border: "1px solid var(--line)", overflow: "hidden", background: "var(--tray)", flexShrink: 0 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={thumbOf(src, 96)} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
          </span>
        ))}
        <label className="btn sm" style={{ cursor: busy ? "default" : "pointer" }}>
          <input type="file" accept="image/jpeg,image/png" multiple hidden disabled={busy} onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
          {busy ? <><span className="spin" style={{ width: 12, height: 12 }} />Uploading</> : <><Icon name="upload" size={13} />{pics.length ? "Add pictures" : "Upload pictures"}</>}
        </label>
      </div>
      <span className="xs i3">JPG or PNG, sRGB, 300 ppi, at least 3,000 × 4,500. {EXTRA_MIN}–{EXTRA_MAX} per product. A file that misses this is not added.</span>
      {err && <div className="notice red">{err}</div>}
    </div>
  );
}

function ProductEditor({ slug, product, missing, onSaved }: { slug: string; product: DropshipProduct; missing: { key: string; label: string }[]; onSaved: () => void }) {
  const fields = missing.filter((f) => f.key !== "images");
  const [values, setValues] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const save = () => start(async () => {
    setErr(null);
    const r = await fillProduct(slug, product.id, values);
    if (r.error) setErr(r.error);
    else { setValues({}); onSaved(); }
  });
  const wide = new Set(["description", "ingredients", "howTo", "keyIngredients"]);
  return (
    <div className="col g10" style={{ padding: "12px 16px 16px", width: "100%" }}>
      {missing.length === 0 && <span className="xs i3">Nothing missing on this product.</span>}
      {fields.length > 0 && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12, width: "100%" }}>
          {fields.map((f) => (
            <label key={f.key} className="col g4" style={{ gridColumn: wide.has(f.key) ? "1 / -1" : undefined, minWidth: 0 }}>
              <span className="label">{f.label}</span>
              <input className="input" value={values[f.key] ?? ""} placeholder="Add" onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
            </label>
          ))}
        </div>
      )}
      <ExtraImages slug={slug} product={product} onSaved={onSaved} />
      {err && <div className="notice red">{err}</div>}
      {fields.length > 0 && <button className="btn dark sm" style={{ alignSelf: "flex-start" }} disabled={busy || !Object.values(values).some((v) => v.trim())} onClick={save}>{busy ? "Saving…" : "Save"}</button>}
    </div>
  );
}

const PHASES = [
  ["Profile", "Who the brand is"],
  ["Products", "The linesheet"],
  ["Review", "Send to Kaviar"],
] as const;

/** 0 profile, 1 products (upload or the list), 2 review. */
function phaseOf(step: number) {
  if (step <= 0) return 0;
  if (step <= 2) return 1;
  return 2;
}

export function ReviewStatus({ count, submittedAt }: { count: number; submittedAt?: string }) {
  const when = submittedAt ? new Date(submittedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC" }) : null;
  return (
    <div className="card col g16" style={{ padding: "28px 28px 24px", background: "var(--amber-bg)", borderColor: "#F1E1C4" }}>
      <div className="row g12" style={{ alignItems: "center" }}>
        <span style={{ width: 44, height: 44, borderRadius: 12, background: "#fff", border: "1px solid #F1E1C4", display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          <Icon name="clock" size={22} color="#A5791A" />
        </span>
        <div className="col g4">
          <span className="xs" style={{ fontWeight: 600, letterSpacing: "0.04em", textTransform: "uppercase", color: "#7A5414" }}>Status</span>
          <span style={{ fontSize: 28, lineHeight: "34px", fontWeight: 560, letterSpacing: "-0.02em", color: "#3F2E0B" }}>In review by Kaviar team</span>
        </div>
      </div>
      <p className="lead" style={{ margin: 0, color: "#7A5414" }}>The Kaviar team is reviewing this brand{count ? ` and ${count} products` : ""}.{when ? ` Sent ${when}.` : ""} Nothing can be changed until they finish.</p>
      <div className="row g8" style={{ flexWrap: "wrap" }}>
        <span className="pill green">Profile received</span>
        <span className="pill green">{count ? `${count} products received` : "No products"}</span>
        <span className="pill amber">Waiting on Kaviar team</span>
      </div>
    </div>
  );
}

/** The retailer application: profile, linesheet, missing fields, then submit. */
export function OnlineRetailOnboarding({ slug, brand, website, profile, logos, products, submitted, submittedAt, deskHref }: {
  slug: string; brand: string; website: string | null; profile?: DropshipProfile; logos: number;
  products: DropshipProduct[]; submitted: boolean; submittedAt?: string; deskHref?: string;
}) {
  const router = useRouter();
  const home = deskHref ?? `/portal/${slug}/online-retail`;
  const [step, setStep] = useState(submitted ? 3 : products.length ? 2 : 1);
  const [sent, setSent] = useState(submitted);
  const [bringing, setBringing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const locked = submitted || sent;
  const phase = locked ? 2 : phaseOf(step);
  const done = [Boolean(profile?.legalName?.trim() || profile?.contactEmail?.trim()), products.length > 0, locked];
  const go = (i: number) => { if (!locked) setStep(i === 0 ? 0 : i === 1 ? (products.length ? 2 : 1) : 3); };
  return (
    <div className="scroll">
      <div className="col g20" style={{ padding: "32px 32px 48px" }}>
        <div className="row between">
          <div className="row g10"><h1 className="h1">Online Retail</h1><span className="pill">{locked ? "In review by Kaviar team" : `Step ${phase + 1} of ${PHASES.length}`}</span></div>
          <a className="btn sm" href={home}>Back to Online Retail</a>
        </div>
        <div className="col g10">
          <div className="steps">{PHASES.map((_, i) => <span key={i} className={`s ${i === phase ? "now" : done[i] ? "done" : ""}`} />)}</div>
          <div className="row g8 stretch">
            {PHASES.map(([title, hint], i) => {
              const state = i === phase ? "now" : done[i] ? "done" : "next";
              return (
                <button key={title} type="button" onClick={() => go(i)} disabled={locked} className="row g10 fill" style={{ textAlign: "left", padding: "10px 12px", borderRadius: 10, cursor: locked ? "default" : "pointer", border: `1px solid ${state === "now" ? "var(--ink)" : "var(--line)"}`, background: state === "now" ? "#fff" : "transparent" }}>
                  <span style={{ width: 22, height: 22, borderRadius: 99, flexShrink: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 600, background: state === "done" ? "#1F8A5B" : state === "now" ? "var(--ink)" : "transparent", color: state === "next" ? "var(--ink-3)" : "#fff", border: state === "next" ? "1px solid var(--line-2)" : 0 }}>
                    {state === "done" ? <Icon name="check" size={11} color="#fff" weight="bold" /> : i + 1}
                  </span>
                  <span className="col" style={{ minWidth: 0 }}>
                    <span className={`sm w5 ${state === "next" ? "i3" : ""}`}>{title}</span>
                    <span className="xs i3 ell">{hint}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        {locked ? <ReviewStatus count={products.length} submittedAt={submittedAt} /> : <>
        {step === 0 && <ProfileStep slug={slug} brand={brand} website={website} profile={profile} logos={logos} showSubmit onDone={() => setStep(1)} />}
        {step === 1 && <LinesheetUpload slug={slug} onImported={() => { setBringing(true); setStep(2); router.refresh(); }} />}
        {step === 2 && !products.length && <div className="notice">{bringing ? "Creating the products…" : "No products yet. Upload a linesheet first."}{!bringing && <button className="btn sm" style={{ marginLeft: 12 }} onClick={() => setStep(1)}>Upload</button>}</div>}
        {step === 2 && products.length > 0 && <ProductRows slug={slug} products={products} onDone={() => setStep(3)} onReplace={() => setStep(1)} />}
        {step === 3 && (
          <div className="col g16">
            <div className="col g6">
              <span className="eyebrow">Review</span>
              <span className="h3">{products.length ? `${products.length} products ready to send` : "Add a linesheet before submitting"}</span>
              <span className="sm i3">Submit when the profile and linesheet are in. After that, this stays as it was sent.</span>
            </div>
            <div className="row g8">
              <button className="btn" onClick={() => setStep(0)}>Edit profile</button>
              <button className="btn" onClick={() => setStep(2)}>Edit products</button>
              <button className="btn" onClick={() => setStep(1)}>Upload another linesheet</button>
              <button className="btn dark" disabled={busy || !products.length} onClick={() => start(async () => { const r = await submitDropship(slug); if (r.error) setErr(r.error); else { setSent(true); router.push(home); } })}>{busy ? "Sending…" : "Submit for review"}</button>
            </div>
            {err && <div className="notice red">{err}</div>}
          </div>
        )}
        </>}
      </div>
    </div>
  );
}
