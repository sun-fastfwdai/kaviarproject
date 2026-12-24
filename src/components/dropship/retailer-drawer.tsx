"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { catalogAbout, catalogRetailer } from "@/lib/portal/retail-catalog";
import type { RetailerFigure } from "@/lib/portal/retail-figures";
import type { RetailGate } from "@/lib/portal/retail-gate";
import { ApplyToRetailers } from "./apply-gate";
import { RetailerMark } from "./retailer-mark";

const STEPS = [
  ["Buyer meeting and assortment", "Buyer intro, category fit, product positioning, and launch terms."],
  ["Linesheet and product review", "UPC, wholesale and retail price, case pack, MOQ, lead time, and required attributes."],
  ["EDI system test", "Purchase Order (850), order confirmation (855), ASN (856), and Invoice (810)."],
  ["Vendor compliance review", "Routing guide, packaging, labeling, insurance, shipping, and retailer operating rules."],
  ["Go-live prep", "SKU setup, content QA, inventory check, order-flow test, and launch timing."],
] as const;

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const statusLabel = (status: RetailerFigure["status"]) => (status === "live" ? "Live" : status === "review" ? "Review" : "Available");

/** Wireframe retailer opportunity panel. Apply here is what starts the application. */
export function RetailerDrawer({ retailer, slug, gate, onClose }: { retailer: RetailerFigure; slug?: string; gate?: RetailGate | null; onClose: () => void }) {
  const extra = catalogRetailer(retailer.name);
  const fee = extra?.fee ?? 1500;
  const website = retailer.website || extra?.website || null;
  const host = website ? website.replace(/^https?:\/\//, "").replace(/\/$/, "") : null;
  const about = catalogAbout({ name: retailer.name, category: retailer.category || extra?.category || "retail", channel: retailer.channel, market: retailer.market || extra?.market || "USA", about: extra?.about });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [onClose]);
  if (typeof document === "undefined") return null;
  const canApply = Boolean(slug && gate?.apply && retailer.status === "available");
  return createPortal(
    <div className="scrim fx end" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="drawer" role="dialog" aria-modal="true" aria-label={retailer.name} style={{ width: "min(460px, 100%)" }}>
        <div className="modal-h">
          <RetailerMark name={retailer.name} website={website} size={36} />
          <div className="col g2 fill">
            <span className="eyebrow">{retailer.channel === "offline" ? "Offline retailer opportunity" : "Online retailer opportunity"}</span>
            <span className="h3">{retailer.name}</span>
            {website && host && <a href={website} target="_blank" rel="noreferrer" className="xs i2">{host}</a>}
            <span className={`pill${retailer.status === "live" ? " green" : retailer.status === "review" ? " amber" : ""}`} style={{ alignSelf: "flex-start" }}>{statusLabel(retailer.status)}</span>
          </div>
          <button type="button" className="btn quiet sm ic" onClick={onClose} aria-label="Close retailer details">✕</button>
        </div>
        <div className="modal-b">
          <div className="card col g6" style={{ padding: 14, background: "var(--tray)" }}>
            <div className="row between"><span className="xs i3">Estimated retailer review</span><span className="sm w5">{retailer.review || extra?.review || "—"}</span></div>
            <span className="xs i3">Review starts once required product info, images, and documents are submitted.</span>
          </div>
          <p className="sm i2" style={{ margin: 0 }}>{about}</p>
          {extra?.stats && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
              {extra.stats.map((s) => (
                <div key={s.label} className="card col g4" style={{ padding: 12 }}>
                  <span className="sm w5">{s.value}</span>
                  <span className="xs i3">{s.label}</span>
                </div>
              ))}
            </div>
          )}
          {extra?.reasons && (
            <div className="col g10">
              <span className="eyebrow">Online opportunity</span>
              <span className="sm w5">Why join {retailer.name}</span>
              {extra.reasons.map((r, i) => (
                <div key={r.title} className="row g10" style={{ alignItems: "flex-start" }}>
                  <span className="tnum xs i3" style={{ width: 18 }}>{String(i + 1).padStart(2, "0")}</span>
                  <span className="col g2"><span className="sm w5">{r.title}</span><span className="xs i3">{r.hint}</span></span>
                </div>
              ))}
            </div>
          )}
          <div className="card col g12" style={{ padding: 16 }}>
            <div className="row between" style={{ alignItems: "flex-start", gap: 12 }}>
              <span className="col g4">
                <span className="eyebrow">Onboarding service</span>
                <span className="sm w5">What the onboarding fee covers</span>
              </span>
              <span className="sm w5">{money(fee)}</span>
            </div>
            <span className="xs i3">A one-time fee for Kaviar to prepare operations and technology before retailer sales start.</span>
            {STEPS.map(([title, hint], i) => (
              <div key={title} className="row g10" style={{ alignItems: "flex-start" }}>
                <span className="tnum xs i3" style={{ width: 18 }}>{String(i + 1).padStart(2, "0")}</span>
                <span className="col g2"><span className="sm w5">{title}</span><span className="xs i3">{hint}</span></span>
              </div>
            ))}
            <span className="xs i3">Onboarding supports sales readiness. It does not guarantee retailer approval or a purchase order.</span>
          </div>
          {canApply && (
            <div className="col g6">
              <span className="eyebrow">Ready to join?</span>
              <span className="sm w5">Apply to {retailer.name}</span>
              <span className="xs i3">Submit the catalog, pricing, and brand profile to start retailer review. The onboarding fee is charged once after approval, when account activation begins.</span>
            </div>
          )}
        </div>
        <div className="modal-f">
          {canApply && slug && gate?.apply ? (
            <ApplyToRetailers slug={slug} mode={gate.apply} applyHref={gate.applyHref} retailer={retailer.name} />
          ) : (
            <span className="xs i3">{retailer.status === "live" ? "This retailer is already carrying the brand." : retailer.status === "review" ? "This retailer application is in review." : gate?.review ? "Kaviar is reviewing this brand. Retailer applications open after approval." : gate?.stageLabel ? gate.stageLabel : "Open a retailer to review the opportunity."}</span>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
