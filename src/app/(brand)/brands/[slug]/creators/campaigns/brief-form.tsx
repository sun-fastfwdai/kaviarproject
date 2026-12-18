"use client";
/* eslint-disable @next/next/no-img-element -- a product's own picture */
import { useState, useTransition } from "react";
import { Icon } from "@/components/icon";
import { Combo } from "@/components/combo";
import { BRIEF_LABELS, defaultBrief, parseBrief, serializeBrief } from "@/lib/creators/default-brief";
import { confirmBriefAction, listCampaignAction, saveBriefAction } from "../actions";

type OfferKind = "gifted" | "paid" | "paid_affiliate";
type CatalogItem = { name: string; image: string | null };

export function BriefForm(p: {
  slug: string; campaignId: string; brand: string; catalog: CatalogItem[]; ready: boolean; objective: string; product: string; products: string[]; guidelines: string;
  budget: number; weeks: number; offer: OfferKind; fee: number | null; formPath: string | null; listed: boolean;
}) {
  const starting = p.guidelines.trim() || defaultBrief({ brand: p.brand, product: p.product, budget: p.budget || null, weeks: p.weeks, offer: p.offer, fee: p.fee });
  const [picked, setPicked] = useState<string[]>(p.products.length ? p.products : p.product ? [p.product] : []);
  const [fields, setFields] = useState<Record<string, string> | null>(() => parseBrief(starting));
  const [guidelines, setGuidelines] = useState(starting);
  const [path, setPath] = useState(p.formPath);
  const [listed, setListed] = useState(p.listed);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const briefText = fields ? serializeBrief(fields) : guidelines;
  const left = p.catalog.filter((item) => !picked.some((name) => name.toLowerCase() === item.name.toLowerCase()));
  const body = () => ({
    objective: p.objective.trim(), product: picked.join(" · "), products: picked, guidelines: briefText.trim(),
    budget: p.budget || 0, weeks: p.weeks || 4, offer: p.offer, fee: p.offer === "gifted" ? null : p.fee,
  });
  const run = (kind: "save" | "confirm") => {
    setError(null);
    setNote(null);
    start(async () => {
      const r = kind === "save" ? await saveBriefAction(p.slug, p.campaignId, body()) : await confirmBriefAction(p.slug, p.campaignId, body());
      if ("error" in r) setError(r.error);
      else {
        setNote(kind === "save" ? "Saved. The form stays closed until you confirm." : "Brief confirmed. The signup link is open.");
        if ("path" in r && typeof r.path === "string") setPath(r.path);
      }
    });
  };
  const list = () => { const on = !listed; setError(null); setListed(on); start(async () => { const r = await listCampaignAction(p.slug, p.campaignId, on); if ("error" in r) { setListed(!on); setError(r.error); } }); };
  return (
    <form className="card col g12" style={{ padding: 16, maxWidth: 720 }} onSubmit={(e) => { e.preventDefault(); run("confirm"); }}>
      <span className="row between"><span className="sm w5">Campaign brief</span><span className={`pill ${path ? "green" : "amber"}`}>{path ? "Ready" : "Not confirmed"}</span></span>
      <span className="xs i3">Choose the products first. Creators and budget use this list.</span>
      <div className="col g8">
        <span className="label">Products to promote</span>
        {picked.map((name) => {
          const item = p.catalog.find((row) => row.name.toLowerCase() === name.toLowerCase());
          return (
            <span key={name} className="row g10" style={{ minHeight: 44 }}>
              {item?.image ? <img src={item.image} alt="" style={{ width: 36, height: 36, borderRadius: 8, objectFit: "cover" }} /> : <span style={{ width: 36, height: 36, borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--tray-2)", flexShrink: 0 }}><Icon name="box" size={16} color="#8B8883" /></span>}
              <span className="sm fill">{name}</span>
              <button type="button" className="btn quiet sm" onClick={() => setPicked(picked.filter((row) => row !== name))}>Remove</button>
            </span>
          );
        })}
        {!picked.length && <span className="sm i3">None yet.</span>}
        {!!left.length && <Combo label="Add a product" placeholder="Add a product" searchText="Search products" value="" onChange={(name) => { if (name) setPicked([...picked, name]); }} items={left.map((item) => ({ value: item.name, label: item.name, image: item.image, icon: "box" as const }))} />}
        {!p.catalog.length && <span className="xs i3">No products on this brand yet.</span>}
      </div>
      {fields ? BRIEF_LABELS.map((label) => (
        <label key={label} className="col g6"><span className="label">{label}</span><textarea className="input" rows={label === "Disclosure" || label === "Content formats" ? 3 : 1} value={fields[label] ?? ""} onChange={(e) => setFields({ ...fields, [label]: e.target.value })} style={{ height: "auto", padding: "8px 10px", lineHeight: "20px" }} /></label>
      )) : (
        <label className="col g6"><span className="label">Brief</span><textarea className="input" rows={8} value={guidelines} onChange={(e) => setGuidelines(e.target.value)} style={{ padding: "8px 10px", lineHeight: "20px" }} /></label>
      )}
      {path && (
        <span className="col" style={{ borderTop: "1px solid var(--line)", borderBottom: "1px solid var(--line)" }}>
          <span className="row between g12" style={{ minHeight: 48 }}><span className="sm w5">Signup link</span><a className="sm lnk ell" href={path} target="_blank" rel="noreferrer">Open form</a></span>
          <span className="row between g12" style={{ minHeight: 48, borderTop: "1px solid var(--line)" }}>
            <span className="row g8"><span className="sm w5">Show on the creators page</span>{listed && <a className="sm lnk" href="/for/creators#open" target="_blank" rel="noreferrer">See it</a>}</span>
            <button type="button" role="switch" aria-checked={listed} aria-label="Show on the creators page" disabled={pending} className={`switch${listed ? " on" : ""}`} onClick={list}><span className="k" /></button>
          </span>
        </span>
      )}
      {error && <span className="sm" style={{ color: "var(--red, #9b3a3a)" }}>{error}</span>}
      {note && <span className="sm i2">{note}</span>}
      <span className="row g8">
        <button type="button" className="btn sm" disabled={pending} onClick={() => run("save")}>Save</button>
        <button type="submit" className="btn sm" disabled={pending}>{pending ? "Saving…" : path ? "Update form" : "Confirm brief"}</button>
      </span>
    </form>
  );
}
