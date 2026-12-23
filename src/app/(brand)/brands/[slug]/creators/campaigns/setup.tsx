"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { Select } from "@/components/select";
import { saveCampaignSetupAction } from "../actions";
import { CampaignForecastRange } from "./forecast-range";

type Goal = "videos" | "views" | "gmv" | "profit";
type Offer = "gifted" | "paid" | "paid_affiliate";
const GOALS: [Goal, string][] = [["videos", "Videos"], ["views", "Views"], ["gmv", "GMV"], ["profit", "Profit"]];
const OFFERS: [Offer, string, string][] = [
  ["gifted", "Gifted", "Send the product. No fee."],
  ["paid", "Paid", "A fee per video. Nothing ships."],
  ["paid_affiliate", "Paid + affiliate", "A fee, plus a commission."],
];
const WEEKS = [2, 4, 6, 8];

/** Goal, budget and offer. The products were already chosen on the campaign brief. */
export function CampaignSetup({ slug, id, chosen, name: initialName, goal: initialGoal, budget: initialBudget, weeks: initialWeeks, offer: initialOffer, fee: initialFee, live }: {
  slug: string; id: string; chosen: string[]; name: string; goal: string; budget: number | null; weeks: number; offer: Offer | ""; fee: number | null; live: boolean;
}) {
  const router = useRouter();
  const [goal, setGoal] = useState<Goal>((["videos", "views", "gmv", "profit"] as string[]).includes(initialGoal) ? initialGoal as Goal : "videos");
  const [budget, setBudget] = useState(initialBudget ? String(initialBudget) : "");
  const [weeks, setWeeks] = useState(initialWeeks || 4);
  const [name, setName] = useState(initialName);
  const [offer, setOffer] = useState<Offer | "">(initialOffer);
  const [fee, setFee] = useState(initialFee ? String(initialFee) : "150");
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const budgetN = Number(budget.replace(/[^0-9.]/g, ""));
  const feeN = offer === "gifted" ? null : Number(fee.replace(/[^0-9.]/g, "")) || null;
  const save = () => start(async () => {
    setErr(null);
    const saved = await saveCampaignSetupAction(slug, id, { name: name.trim() || "New campaign", product: "", goal, budget: budgetN > 0 ? budgetN : null, weeks, offer, fee: feeN });
    if (saved.error) setErr(saved.error);
    else router.refresh();
  });
  return (
    <div className="card col g16" style={{ padding: 16, maxWidth: 720 }}>
      <div className="row between g12">
        <span className="sm w5">Campaign</span>
        {live && <span className="pill green">Live</span>}
      </div>
      <div className="col g6">
        <span className="label">Products</span>
        {chosen.length ? chosen.map((product) => (
          <span key={product} className="row g8" style={{ minHeight: 32 }}><Icon name="box" size={14} color="#8B8883" /><span className="sm">{product}</span></span>
        )) : <span className="sm i3">None yet. <Link className="lnk" href={`/brands/${slug}/creators/campaigns/${id}?tab=campaign`}>Choose them on the campaign brief.</Link></span>}
      </div>
      <label className="col g6">
        <span className="label">Name</span>
        <div className="input"><input value={name} onChange={(e) => setName(e.target.value)} /></div>
      </label>
      <div className="col g6">
        <span className="label">Goal</span>
        <div className="seg" role="tablist" aria-label="Goal">
          {GOALS.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={goal === k} className={`o${goal === k ? " on" : ""}`} onClick={() => setGoal(k)}>{label}</button>)}
        </div>
      </div>
      <div className="row g12" style={{ flexWrap: "wrap" }}>
        <label className="col g6 fill" style={{ minWidth: 140 }}>
          <span className="label">Budget</span>
          <div className="input"><input inputMode="numeric" placeholder="$4,000" value={budget ? `$${Number(budget).toLocaleString("en-US")}` : ""} onChange={(e) => setBudget(e.target.value.replace(/[^0-9]/g, ""))} /></div>
        </label>
        <div className="col g6" style={{ width: 140 }}>
          <span className="label">Length</span>
          <Select label="Length" width="100%" value={String(weeks)} onChange={(v) => setWeeks(Number(v))} items={WEEKS.map((w) => ({ value: String(w), label: `${w} weeks` }))} />
        </div>
      </div>
      <div className="col g6">
        <span className="label">How you work with them</span>
        <div className="col g8">
          {OFFERS.map(([k, label, note]) => (
            <button key={k} type="button" onClick={() => setOffer(k)} className="row g10" style={{ textAlign: "left", padding: "10px 12px", borderRadius: 10, border: "1px solid var(--line)", background: offer === k ? "var(--tray)" : "#fff", boxShadow: offer === k ? "inset 0 0 0 1px var(--ink)" : undefined }}>
              <span className="col fill" style={{ minWidth: 0 }}><span className="sm w5">{label}</span><span className="xs i3">{note}</span></span>
              {offer === k && <Icon name="check" size={14} />}
            </button>
          ))}
        </div>
      </div>
      {offer && offer !== "gifted" && (
        <label className="col g6">
          <span className="label">Fee per video</span>
          <div className="input"><input inputMode="numeric" value={fee ? `$${Number(fee).toLocaleString("en-US")}` : ""} onChange={(e) => setFee(e.target.value.replace(/[^0-9]/g, ""))} /></div>
        </label>
      )}
      <div className="col g6">
        <span className="label">What this budget buys</span>
        <CampaignForecastRange slug={slug} goal={goal} budget={budgetN > 0 ? budgetN : 0} weeks={weeks} offer={offer} product={chosen.join(" ")} />
      </div>
      {err && <div className="notice red" role="alert">{err}</div>}
      <div className="row g8">
        <button type="button" className="btn" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button>
      </div>
    </div>
  );
}
