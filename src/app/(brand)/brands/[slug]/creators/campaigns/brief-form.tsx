"use client";
import { useState, useTransition } from "react";
import { Select } from "@/components/select";
import { confirmBriefAction, listCampaignAction, saveBriefAction } from "../actions";

type OfferKind = "gifted" | "paid" | "paid_affiliate";

const OFFERS: [OfferKind, string][] = [["gifted", "Gifted"], ["paid", "Paid"], ["paid_affiliate", "Paid + affiliate"]];

export function BriefForm(p: {
  slug: string; campaignId: string; products: string[]; ready: boolean; objective: string; product: string; guidelines: string;
  budget: number; weeks: number; offer: OfferKind; fee: number | null; formPath: string | null; listed: boolean;
}) {
  const [objective, setObjective] = useState(p.objective);
  const [product, setProduct] = useState(p.product);
  const [guidelines, setGuidelines] = useState(p.guidelines);
  const [budget, setBudget] = useState(String(p.budget || ""));
  const [weeks, setWeeks] = useState(String(p.weeks || 4));
  const [offer, setOffer] = useState<OfferKind>(p.offer);
  const [fee, setFee] = useState(p.fee == null ? "" : String(p.fee));
  const [path, setPath] = useState(p.formPath);
  const [listed, setListed] = useState(p.listed);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const body = () => ({
    objective: objective.trim(), product: product.trim(), guidelines: guidelines.trim(),
    budget: Number(budget) || 0, weeks: Number(weeks) || 4, offer, fee: offer === "gifted" ? null : Number(fee) || null,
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
      <span className="xs i3">Confirming opens one signup link for the campaign. The first email never carries that link.</span>
      <div className="col g6"><span className="label">Product</span>
        <Select label="Product" width="100%" value={[p.product, ...p.products].map((s) => s.trim()).includes(product) ? product : ""} placeholder="Choose a product" onChange={setProduct}
          items={[{ value: "", label: "Choose a product" }, ...[...new Set([product, p.product, ...p.products].map((s) => s.trim()).filter(Boolean))].map((name) => ({ value: name, label: name, icon: "box" as const }))]} />
      </div>
      <label className="col g6"><span className="label">Goal</span><textarea className="input" rows={2} value={objective} onChange={(e) => setObjective(e.target.value)} style={{ padding: "8px 10px", lineHeight: "20px" }} /></label>
      <label className="col g6"><span className="label">Guidelines</span><textarea className="input" rows={3} value={guidelines} onChange={(e) => setGuidelines(e.target.value)} style={{ padding: "8px 10px", lineHeight: "20px" }} /></label>
      <span className="row g12" style={{ alignItems: "flex-end" }}>
        <label className="col g6 fill"><span className="label">Budget</span><div className="input"><input value={budget} onChange={(e) => setBudget(e.target.value)} inputMode="decimal" /></div></label>
        <label className="col g6" style={{ width: 100 }}><span className="label">Weeks</span><div className="input"><input value={weeks} onChange={(e) => setWeeks(e.target.value)} inputMode="numeric" /></div></label>
      </span>
      <span className="row g8" style={{ flexWrap: "wrap" }}>
        {OFFERS.map(([id, label]) => (
          <button key={id} type="button" className={`pill ${offer === id ? "blue" : ""}`} onClick={() => setOffer(id)}>{label}</button>
        ))}
      </span>
      {offer !== "gifted" && <label className="col g6"><span className="label">Fee / video</span><div className="input"><input value={fee} onChange={(e) => setFee(e.target.value)} inputMode="decimal" /></div></label>}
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
