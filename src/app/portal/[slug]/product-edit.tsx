"use client";
import { useState, useTransition } from "react";
import { Modal } from "@/components/modal";
import { Icon } from "@/components/icon";
import { thumbOf } from "@/lib/portal/items";
import type { ProductRow } from "@/lib/portal/products";
import { deleteProduct, productPicture, saveProduct } from "./actions";

const toNum = (s: string) => { const t = s.replace(/[^\d.-]/g, ""); return t === "" ? null : Number(t); };
const str = (n: number | null) => (n == null ? "" : String(n));

/** Edit on a product row: its picture, name and numbers. Shopify products keep Shopify's name, price and stock; the brand adds cost and wholesale. */
export function EditProduct({ slug, currency, row }: { slug: string; currency: string; row: ProductRow }) {
  const [open, setOpen] = useState(false);
  return <>
    <button className="btn quiet sm" aria-label={`Edit ${row.name}`} onClick={() => setOpen(true)}><Icon name="pencil" size={13} />Edit</button>
    {open && <ProductModal slug={slug} currency={currency} row={row} onClose={() => setOpen(false)} />}
  </>;
}

function ProductModal({ slug, currency, row, onClose }: { slug: string; currency: string; row: ProductRow; onClose: () => void }) {
  const shop = row.key.startsWith("v:");
  const [v, setV] = useState({ name: row.name, variant: row.variant ?? "", sku: row.sku ?? "", cost: str(row.cost), wholesale: str(row.wholesale), retail: str(row.retail), stock: str(row.stock) });
  const [image, setImage] = useState(row.image);
  const [err, setErr] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const [busy, start] = useTransition();
  const [uploading, startUpload] = useTransition();
  const save = () => start(async () => {
    setErr(null);
    const nums = { cost: toNum(v.cost), wholesale: toNum(v.wholesale), retail: toNum(v.retail), stock: toNum(v.stock) };
    if (Object.values(nums).some((n) => n != null && !Number.isFinite(n))) { setErr("Numbers only, like 12.50"); return; }
    const r = await saveProduct(slug, row.key, { name: v.name, variant: v.variant, sku: v.sku, ...nums, stock: nums.stock == null ? null : Math.round(nums.stock) });
    if (r.error) setErr(r.error); else onClose();
  });
  const remove = () => start(async () => { const r = await deleteProduct(slug, row.key); if (r.error) setErr(r.error); else onClose(); });
  const upload = (f: File | undefined) => {
    if (!f) return;
    const fd = new FormData(); fd.append("file", f);
    setErr(null);
    startUpload(async () => { const r = await productPicture(slug, row.key, fd); if (r.error) setErr(r.error); else if (r.image) setImage(r.image); });
  };
  const field = (k: keyof typeof v, label: string, opts: { money?: boolean; locked?: boolean; ph?: string } = {}) => (
    <label className="col g6" style={{ minWidth: 0 }}>
      <span className="label">{label}{opts.money ? <span className="i3" style={{ fontWeight: 400 }}> · {currency}</span> : null}</span>
      <div className="input" style={{ height: 36, background: opts.locked ? "var(--tray)" : undefined }}>
        <input value={v[k]} readOnly={opts.locked} inputMode={opts.money || k === "stock" ? "decimal" : undefined} placeholder={opts.ph ?? "—"} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
      </div>
    </label>
  );
  return (
    <Modal icon={<Icon name="box" size={17} />} title={shop ? row.name : "Edit product"} sub={shop ? "From Shopify · name, price and stock stay in sync" : row.source} onClose={onClose} width={560}
      footer={sure ? <>
        <span className="sm i1 fill">Remove {row.name}?</span>
        <button className="btn" onClick={() => setSure(false)}>Keep</button>
        <button className="btn dark" disabled={busy} onClick={remove}>{busy ? "Removing…" : "Remove"}</button>
      </> : <>
        {!shop && <button className="btn quiet" onClick={() => setSure(true)}><Icon name="trash" size={13} />Remove</button>}
        <span className="fill" />
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn dark" disabled={busy || !v.name.trim()} onClick={save}>{busy ? "Saving…" : "Save"}</button>
      </>}>
      <div className="col g14">
        <div className="row g12">
          <span style={{ width: 64, height: 64, borderRadius: 10, border: "1px solid var(--line)", background: "var(--tray)", overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {image ? <img src={thumbOf(image, 128)} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <Icon name="image" size={20} color="var(--ink-4)" />}
          </span>
          {shop ? <span className="xs i3">The picture comes from Shopify</span> : (
            <label className="btn sm" style={{ cursor: "pointer" }}>
              <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => upload(e.target.files?.[0])} disabled={uploading} />
              {uploading ? <><span className="spin" style={{ width: 12, height: 12 }} />Uploading</> : <><Icon name="upload" size={13} />{image ? "Replace picture" : "Add picture"}</>}
            </label>
          )}
        </div>
        <div className="row g12 stretch"><div className="fill">{field("name", "Product", { locked: shop })}</div><div style={{ width: 170 }}>{field("variant", "Variant", { locked: shop, ph: "50ml" })}</div></div>
        <div className="row g12 stretch">
          <div className="fill">{field("sku", "SKU", { locked: shop })}</div>
          <div className="fill">{field("stock", "Stock", { locked: shop })}</div>
        </div>
        <div className="row g12 stretch">
          <div className="fill">{field("cost", "Cost", { money: true })}</div>
          <div className="fill">{field("wholesale", "Wholesale", { money: true })}</div>
          <div className="fill">{field("retail", "Price", { money: true, locked: shop })}</div>
        </div>
        {err && <div className="notice red" role="alert">{err}</div>}
      </div>
    </Modal>
  );
}
