"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { createCampaignAction } from "../actions";

type Goal = "videos" | "views" | "gmv" | "profit";
type Offer = "gifted" | "paid" | "paid_affiliate";
const GOALS: [Goal, string][] = [["videos", "Videos"], ["views", "Views"], ["gmv", "GMV"], ["profit", "Profit"]];
const OFFERS: [Offer, string, string][] = [
  ["gifted", "Gifted", "Send the product. No fee."],
  ["paid", "Paid", "A fee per video. Nothing ships."],
  ["paid_affiliate", "Paid + affiliate", "A fee, plus a commission."],
];
const WEEKS = [2, 4, 6, 8];
const SIGNUP = 0.1;
const UPLOAD = 0.65;

const money = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);

/** A creator campaign, laid out like the rest of Kaviar: one form card, one estimate card. */
export function CampaignComposer({ slug, products, existing }: { slug: string; products: string[]; existing: { id: string; title: string }[] }) {
  const router = useRouter();
  const [product, setProduct] = useState(products[0] ?? "");
  const [custom, setCustom] = useState("");
  const [goal, setGoal] = useState<Goal>("videos");
  const [budget, setBudget] = useState("");
  const [weeks, setWeeks] = useState(4);
  const [name, setName] = useState("");
  const [offer, setOffer] = useState<Offer | "">("");
  const [fee, setFee] = useState("150");
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);

  const productName = (products.length ? product : custom).trim();
  const budgetN = Number(budget.replace(/[^0-9.]/g, ""));
  const feeN = offer === "gifted" ? 0 : Number(fee.replace(/[^0-9.]/g, "")) || 0;
  const unit = offer === "gifted" ? 25 : Math.max(feeN, 1);
  const videos = budgetN > 0 && offer ? Math.max(1, Math.floor(budgetN / unit)) : 0;
  const sends = videos ? Math.ceil(videos / (SIGNUP * UPLOAD)) : 0;
  const suggested = productName ? `${productName} seeding` : "New creator campaign";
  const missing = !productName || !(budgetN > 0) || !offer;
  const cost = offer === "gifted" ? videos * 25 : videos * feeN;

  const submit = () => start(async () => {
    setErr(null);
    const r = await createCampaignAction(slug, { name: (name.trim() || suggested).slice(0, 80), product: productName, goal, budget: budgetN, weeks, offer: offer as Offer, fee: offer === "gifted" ? null : feeN || null });
    if ("error" in r) setErr(r.error);
    else router.push(`/brands/${slug}/creators/campaigns/${r.id}`);
  });

  return (
    <div className="scroll" style={{ padding: "22px 24px 48px" }}>
      <div className="col g16">
        <div className="col g2">
          <h1 className="h2" style={{ fontWeight: 600 }}>New creator campaign</h1>
          <span className="sm i3">Product, goal, and budget. The card on the right is what that budget can buy. Nothing is sent until you add creators on the brief.</span>
        </div>

        {!!existing.length && (
          <div className="row g8" style={{ flexWrap: "wrap" }}>
            <span className="xs i3">Already running</span>
            {existing.slice(0, 6).map((c) => <Link key={c.id} className="pill" href={`/brands/${slug}/creators/campaigns/${c.id}`}>{c.title}</Link>)}
          </div>
        )}

        <div className="row top g16" style={{ flexWrap: "wrap", alignItems: "flex-start" }}>
          <div className="card col g16 fill" style={{ padding: 16, minWidth: 320, flexBasis: 460 }}>
            <label className="col g6">
              <span className="label">Product</span>
              {products.length ? (
                <div className="input"><select value={product} onChange={(e) => setProduct(e.target.value)} aria-label="Product">{products.map((p) => <option key={p}>{p}</option>)}</select></div>
              ) : (
                <div className="input"><input value={custom} placeholder="Product name" onChange={(e) => setCustom(e.target.value)} /></div>
              )}
            </label>

            <div className="col g6">
              <span className="label">Goal</span>
              <div className="seg" role="tablist" aria-label="Goal">
                {GOALS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={goal === id} className={`o${goal === id ? " on" : ""}`} onClick={() => setGoal(id)}>{label}</button>)}
              </div>
            </div>

            <div className="row g12" style={{ flexWrap: "wrap" }}>
              <label className="col g6 fill" style={{ minWidth: 140 }}>
                <span className="label">Budget</span>
                <div className="input"><input inputMode="numeric" placeholder="$4,000" value={budget ? `$${Number(budget).toLocaleString("en-US")}` : ""} onChange={(e) => setBudget(e.target.value.replace(/[^0-9]/g, ""))} /></div>
              </label>
              <label className="col g6" style={{ width: 140 }}>
                <span className="label">Length</span>
                <div className="input"><select value={weeks} aria-label="Length" onChange={(e) => setWeeks(Number(e.target.value))}>{WEEKS.map((w) => <option key={w} value={w}>{w} weeks</option>)}</select></div>
              </label>
            </div>

            <div className="col g6">
              <span className="label">How you work with them</span>
              <div className="col g8">
                {OFFERS.map(([id, label, note]) => (
                  <button key={id} type="button" onClick={() => setOffer(id)} className="row g10" style={{ textAlign: "left", padding: "10px 12px", borderRadius: 10, border: "1px solid var(--line)", background: offer === id ? "var(--tray)" : "#fff", boxShadow: offer === id ? "inset 0 0 0 1px var(--ink)" : undefined }}>
                    <span className="col fill" style={{ minWidth: 0 }}><span className="sm w5">{label}</span><span className="xs i3">{note}</span></span>
                    {offer === id && <Icon name="check" size={14} />}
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

            <label className="col g6">
              <span className="label">Name</span>
              <div className="input"><input value={name} placeholder={suggested} onChange={(e) => setName(e.target.value)} /></div>
            </label>

            {err && <div className="notice red" role="alert">{err}</div>}
            <div className="row g8">
              <button type="button" className="btn dark" disabled={busy || missing} onClick={submit}>{busy ? "Creating…" : "Create campaign"}<Icon name="arrow-r" size={12} color="#fff" /></button>
              {!busy && missing && <span className="xs i3">Add a product, a budget, and how you’ll work with creators.</span>}
            </div>
          </div>

          <div className="card col g12" style={{ padding: 16, width: 300, flexShrink: 0 }}>
            <span className="h3">What this budget buys</span>
            {videos ? (
              <>
                {[["Videos", String(videos)], ["People to contact", String(sends)], ["Length", `${weeks} weeks`], ["Cost", money(cost)]].map(([k, v]) => (
                  <div key={k} className="row between"><span className="sm i3">{k}</span><span className="sm w5 tnum">{v}</span></div>
                ))}
                <span className="xs i3">Assumes 10% reply and 65% of those upload. Not this brand’s own record.</span>
              </>
            ) : <span className="sm i3">Set a budget and how you’ll pay, and the estimate shows here.</span>}
          </div>
        </div>
      </div>
    </div>
  );
}
