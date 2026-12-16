"use client";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { Select } from "@/components/select";
import type { DropshipProfile } from "@/lib/db/schema";
import { FIELDS, FIELD_LABEL, itemsOf, type Field, type Item, type Mapping, type Table } from "@/lib/portal/items";
import { fillProduct, readSheet, saveSheet, submitDropship } from "@/app/portal/[slug]/actions";
import { ProfileStep } from "@/app/portal/setup/[slug]/retailer";
import { missingRetail, retailValue, type DropshipProduct } from "@/lib/portal/dropship";

const TEMPLATE = `data:text/csv;charset=utf-8,${encodeURIComponent("Brand,Product Name,SKU,UPC / EAN,Department,Category,Subcategory,Size / Volume,Color / Scent,MSRP (USD),Wholesale / First Cost (USD),Product Description / Selling Points,Key Ingredients / Materials,Full Ingredients / Materials,How to Use / Care,Country of Origin,Item Dimensions (in),Shipping Weight (g),Ship Speed,Main Image URL,Additional Image URLs\n")}`;
const FIELD_ITEMS = [{ value: "skip", label: "Not used" }, ...FIELDS.map((f) => ({ value: f, label: FIELD_LABEL[f] }))];
const CHIPS: [string, string][] = [
  ["Download template", "Get the standard workbook"],
  ["Upload file", "Add the completed linesheet"],
  ["Map columns", "Match product fields"],
  ["Validate data", "Review errors"],
  ["Import products", "Create products"],
];
const GUIDE: [string, string][] = [
  ["Vendor SKU and product name", "Use a unique SKU for every product."],
  ["UPC or GTIN", "Format the column as text to preserve leading zeros."],
  ["Wholesale and retail price", "Enter numbers without currency symbols."],
  ["Case pack · MOQ · Lead time", "Provide accurate ordering and fulfillment details."],
  ["Description and category", "Use customer-facing product information."],
];

function needOf(it: Item): string[] {
  const gaps: string[] = [];
  if (it.wholesale == null) gaps.push("wholesale");
  if (it.retail == null) gaps.push("retail");
  if (!it.image) gaps.push("image");
  if (it.casePack == null) gaps.push("case pack");
  if (it.moq == null) gaps.push("MOQ");
  if (it.leadTime == null) gaps.push("lead time");
  if (!it.description) gaps.push("description");
  if (!it.category) gaps.push("category");
  return gaps;
}

function LinesheetUpload({ slug, onImported }: { slug: string; onImported: () => void }) {
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [file, setFile] = useState<string | null>(null);
  const [read, setRead] = useState<{ fileId: string; file: string; table: Table; tab: string | null; tabs: string[]; note?: string } | null>(null);
  const [mapping, setMapping] = useState<Mapping>([]);
  const [source, setSource] = useState<{ file?: File; link?: string } | null>(null);
  const [phase, setPhase] = useState<"upload" | "map" | "check" | "done">("upload");
  const [saved, setSaved] = useState(0);
  const items = useMemo(() => (read ? itemsOf(read.table, mapping) : []), [read, mapping]);
  const active = phase === "upload" ? 0 : phase === "map" ? 2 : phase === "check" ? 3 : 4;

  const run = (src: { file?: File; link?: string }, tab?: string) => {
    setErr(null);
    setFile(src.file?.name ?? "Google Sheet");
    setSource(src);
    const fd = new FormData();
    if (src.file) fd.set("file", src.file);
    if (src.link) fd.set("link", src.link);
    if (tab && read) { fd.set("tab", tab); fd.set("fileId", read.fileId); }
    start(async () => {
      const r = await readSheet(slug, fd);
      if ("error" in r) { setErr(r.error); return; }
      setRead({ fileId: r.fileId, file: r.file, table: r.table, tab: r.tab, tabs: r.tabs, note: r.note });
      setMapping(r.mapping);
      setPhase("map");
    });
  };
  const setCol = (i: number, v: string) => setMapping((m) => m.map((f, j) => (j === i ? (v === "skip" ? null : (v as Field)) : f === v ? null : f)));
  const save = () => {
    if (!read) return;
    start(async () => {
      const r = await saveSheet(slug, { fileId: read.fileId, file: read.file, columns: read.table.columns, rows: read.table.rows, mapping });
      if (r.error) setErr(r.error);
      else { setSaved(r.saved ?? 0); setPhase("done"); }
    });
  };
  const mapped = mapping.includes("name") || mapping.includes("sku");
  const gaps = items.map((it) => ({ name: it.name, sku: it.sku, need: needOf(it) })).filter((r) => r.need.length);

  return (
    <div className="col g16">
      <div className="col g6">
        <span className="eyebrow">Kaviar / Linesheet upload</span>
        <h1 className="h1">Linesheet upload</h1>
        <p className="lead">Upload your product file, map each column, and validate required data before adding products to your catalog.</p>
      </div>
      <div className="card" style={{ display: "flex", flexDirection: "row", alignItems: "stretch", padding: 0, overflow: "hidden" }}>
        {CHIPS.map(([title, hint], i) => (
          <div key={title} className="col g4" style={{ flex: "1 1 0", padding: "14px 16px", borderLeft: i ? "1px solid var(--line)" : undefined, minWidth: 0 }}>
            <span className="row g8"><span style={{ width: 22, height: 22, borderRadius: 99, display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 600, background: i === active ? "var(--ink)" : "transparent", color: i === active ? "#fff" : "var(--ink-3)", border: i === active ? 0 : "1px solid var(--line-2)" }}>{i + 1}</span><span className="sm w5" style={{ color: i === active ? "var(--ink)" : "var(--ink-3)" }}>{title}</span></span>
            <span className="xs i3">{hint}</span>
          </div>
        ))}
      </div>

      {phase === "upload" && (
        <div style={{ display: "flex", flexDirection: "row", alignItems: "flex-start", gap: 16 }}>
          <div className="card col fill" style={{ padding: 0, minWidth: 0 }}>
            <div className="row between" style={{ padding: 20, gap: 16 }}>
              <div className="col g6">
                <span className="eyebrow">Step 1</span>
                <span className="h3">Download the standard template</span>
                <span className="sm i3">Use the Kaviar workbook as a starting point, then complete your product information without changing the sheet structure.</span>
              </div>
              <a className="btn" href={TEMPLATE} download="kaviar-line-sheet.csv">Download template</a>
            </div>
            <div className="col g8" style={{ padding: 20, borderTop: "1px solid var(--line)" }}>
              <span className="eyebrow">Step 2</span>
              <span className="h3">Upload your completed linesheet</span>
              <span className="sm i3">Kaviar will identify its columns and check the information required for retailer submission.</span>
              <label className="col" style={{ alignItems: "center", justifyContent: "center", gap: 8, minHeight: 160, marginTop: 8, borderRadius: 14, border: `1.5px dashed ${over ? "var(--ink-3)" : "var(--line-2)"}`, background: over ? "#F4F2EE" : "var(--tray)", textAlign: "center", cursor: "pointer" }}
                onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
                onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) run({ file: f }); }}>
                <input type="file" accept=".csv,.tsv,.txt,.xlsx,.xls" style={{ display: "none" }} disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) run({ file: f }); }} />
                <Icon name="upload" size={18} color="var(--ink-3)" />
                <span className="sm w5">{busy ? `Reading ${file}` : "Choose a file or drag and drop it here"}</span>
                <span className="xs i3">XLSX, XLS, or CSV · up to 4 MB</span>
              </label>
              {err && <div className="notice red">{err}</div>}
            </div>
          </div>
          <aside className="card col g12" style={{ width: 280, flexShrink: 0, padding: 18 }}>
            <span className="eyebrow">Preparation guide</span>
            <span className="sm w5">Before you upload</span>
            <span className="xs i3">Use one row per product and keep clear field names in the first row of the product table.</span>
            {GUIDE.map(([title, body]) => (
              <div key={title} className="row top g8">
                <Icon name="check" size={13} color="#1F8A5B" weight="bold" style={{ marginTop: 2 }} />
                <span className="col g2"><span className="xs w5">{title}</span><span className="xs i3">{body}</span></span>
              </div>
            ))}
          </aside>
        </div>
      )}

      {phase === "map" && read && (
        <div className="card col g14" style={{ padding: 20 }}>
          <span className="eyebrow">Step 3</span>
          <span className="h3">Map columns</span>
          <span className="sm i3">{read.file} · {items.length} products</span>
          {read.note && <div className="notice amber">{read.note}</div>}
          {read.tabs.length > 1 && source && (
            <Select label="Tab" items={read.tabs.map((t) => ({ value: t, label: t }))} value={read.tab ?? undefined} onChange={(t) => run(source, t)} size="sm" width={220} />
          )}
          {read.table.columns.map((c, i) => (
            <div key={i} className="row g12">
              <span className="sm fill ell">{c}</span>
              <Select label={`Field for ${c}`} items={FIELD_ITEMS} value={mapping[i] ?? "skip"} onChange={(v) => setCol(i, v)} size="sm" width={220} />
            </div>
          ))}
          {!mapped && <div className="notice amber">Pick the column with the product name or SKU.</div>}
          {err && <div className="notice red">{err}</div>}
          <div className="row g8">
            <button className="btn" onClick={() => { setRead(null); setPhase("upload"); }}>Back</button>
            <button className="btn dark" disabled={!mapped || !items.length} onClick={() => setPhase("check")}>Validate data</button>
          </div>
        </div>
      )}

      {phase === "check" && (
        <div className="card col g12" style={{ padding: 20 }}>
          <span className="eyebrow">Step 4</span>
          <span className="h3">Validate data</span>
          <span className="sm i3">{gaps.length ? `${gaps.length} products are missing something. You can still import them.` : "Every required field is present."}</span>
          {gaps.slice(0, 8).map((r) => <span key={r.name + (r.sku ?? "")} className="xs i2">{r.name}: {r.need.join(", ")}</span>)}
          {err && <div className="notice red">{err}</div>}
          <div className="row g8">
            <button className="btn" onClick={() => setPhase("map")}>Back</button>
            <button className="btn dark" disabled={busy} onClick={save}>{busy ? "Importing…" : `Import ${items.length} products`}</button>
          </div>
        </div>
      )}

      {phase === "done" && (
        <div className="card col g10" style={{ padding: 20 }}>
          <span className="eyebrow">Step 5</span>
          <span className="h3">{saved} products imported</span>
          <button className="btn dark" style={{ alignSelf: "flex-start" }} onClick={onImported}>Continue</button>
        </div>
      )}
    </div>
  );
}

function ProductRows({ slug, products, onDone }: { slug: string; products: DropshipProduct[]; onDone: () => void }) {
  const router = useRouter();
  if (!products.length) return <div className="notice amber">No products yet. Upload a linesheet first.</div>;
  return (
    <div className="col g16">
      <div className="col g6">
        <span className="eyebrow">{products.length} products</span>
        <h1 className="h1">Fill what’s missing</h1>
        <p className="lead">Each row is a product. The linesheet already filled some fields. Add the rest of the retail linesheet before this goes to review.</p>
      </div>
      {products.slice(0, 40).map((p) => <ProductCard key={p.id} slug={slug} product={p} onSaved={() => router.refresh()} />)}
      {products.length > 40 && <span className="xs i3">Showing the first 40. The rest are saved.</span>}
      <button className="btn dark" style={{ alignSelf: "flex-start" }} onClick={onDone}>Continue</button>
    </div>
  );
}

function ProductCard({ slug, product, onSaved }: { slug: string; product: DropshipProduct; onSaved: () => void }) {
  const missing = missingRetail(product);
  const [open, setOpen] = useState(missing.length > 0);
  const [values, setValues] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const save = () => start(async () => {
    setErr(null);
    const r = await fillProduct(slug, product.id, values);
    if (r.error) setErr(r.error);
    else { setValues({}); onSaved(); }
  });
  return (
    <div className="card col g12" style={{ padding: 16 }}>
      <div className="row g12">
        {product.image ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={product.image} alt="" width={48} height={48} style={{ borderRadius: 8, objectFit: "cover", border: "1px solid var(--line)" }} /> : <span style={{ width: 48, height: 48, borderRadius: 8, background: "var(--tray)", flexShrink: 0 }} />}
        <div className="col fill" style={{ minWidth: 0 }}>
          <span className="sm w5 ell">{product.name}</span>
          <span className="xs i3">{product.sku || "No SKU"} · {missing.length ? `${missing.length} still needed` : "Complete"}</span>
        </div>
        {missing.length > 0 && <button className="btn sm" onClick={() => setOpen(!open)}>{open ? "Hide" : "Add"}</button>}
      </div>
      {open && missing.length > 0 && (
        <div className="col g10">
          {missing.map((f) => (
            <label key={f.key} className="col g4">
              <span className="label">{f.label}</span>
              <input className="input" value={values[f.key] ?? ""} placeholder={retailValue(product, f.key) || "Required"} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
            </label>
          ))}
          {err && <div className="notice red">{err}</div>}
          <button className="btn dark sm" style={{ alignSelf: "flex-start" }} disabled={busy || !Object.values(values).some((v) => v.trim())} onClick={save}>{busy ? "Saving…" : "Save"}</button>
        </div>
      )}
    </div>
  );
}

/** Online Retail opens here. Onboarding stays inside this one service: the linesheet, then the missing fields, then submit. */
export function OnlineRetailOnboarding({ slug, brand, website, profile, logos, products, submitted }: {
  slug: string; brand: string; website: string | null; profile?: DropshipProfile; logos: number;
  products: DropshipProduct[]; submitted: boolean;
}) {
  const router = useRouter();
  const [step, setStep] = useState(products.length ? 2 : 1);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  return (
    <div className="scroll">
      <div className="col g20" style={{ padding: "32px 32px 48px", maxWidth: 1080 }}>
        <div className="row g10"><h1 className="h1">Online Retail</h1><span className="pill">{submitted ? "In review" : "Onboarding"}</span></div>
        {step === 0 && <ProfileStep slug={slug} brand={brand} website={website} profile={profile} logos={logos} showSubmit onDone={() => setStep(1)} />}
        {step === 1 && <LinesheetUpload slug={slug} onImported={() => { setStep(2); router.refresh(); }} />}
        {step === 2 && <ProductRows slug={slug} products={products} onDone={() => setStep(3)} />}
        {step === 3 && (
          <div className="col g16">
            <div className="col g6">
              <span className="eyebrow">Review</span>
              <span className="h3">{products.length ? `${products.length} products ready to send` : "Add a linesheet before submitting"}</span>
              <span className="sm i3">{submitted ? "Kaviar already has this. You can update it until it is approved." : "Submit when the profile and linesheet are in."}</span>
            </div>
            <div className="row g8">
              <button className="btn" onClick={() => setStep(0)}>Edit profile</button>
              <button className="btn" onClick={() => setStep(2)}>Edit products</button>
              <button className="btn" onClick={() => setStep(1)}>Upload another linesheet</button>
              <button className="btn dark" disabled={busy || !products.length} onClick={() => start(async () => { const r = await submitDropship(slug); if (r.error) setErr(r.error); else router.refresh(); })}>{busy ? "Sending…" : submitted ? "Update submission" : "Submit for review"}</button>
            </div>
            {err && <div className="notice red">{err}</div>}
          </div>
        )}
      </div>
    </div>
  );
}
