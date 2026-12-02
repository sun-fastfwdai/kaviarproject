"use client";
/* eslint-disable @next/next/no-img-element -- the ad, its versions and the competitor ad it came from, served by the app itself */
import { useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/icon";
import { AgentFace } from "@/components/agent";
import { createPortal } from "react-dom";
import type { PlanAd, PlanExtras } from "@/lib/growth/plans";
import type { MixSource } from "@/lib/growth/plans-rules";
import type { Results } from "@/lib/queries/growth";
import { passes, RUBRIC, totalOf } from "@/lib/creative/rubric";
import { Variants } from "./creatomate";

/**
 * One ad, the way an ad platform's inspector shows it: on the left the ad as people will see it on Facebook and Instagram — the brand,
 * "Sponsored", its words, its picture, its headline and button — in feed, Story or square; on the right its results, how it was made
 * (the competitor ad and the customer words behind it, and Otto's score), and its other sizes. The next step sits at the bottom.
 */
type Props = {
  ad: PlanAd; brand: string; site: string | null; usd: (v: number, cents?: boolean) => string; stats: (Results & { status: string | null }) | undefined; src: MixSource | undefined;
  placed: boolean; metaState: [string, string] | null; variants: PlanExtras["variants"][string] | undefined; ct: { ready: boolean; editor: boolean };
  slug: string; planKey: string; studio: string | null; busy: boolean;
  onApprove: () => void; onReject: () => void; onEdit: () => void; onClose: () => void;
  onSplit: () => Promise<{ ok?: true; error?: string }>; // take the ad apart into its picture and its pieces of type
};
type Tab = "results" | "made" | "sizes";

export function AdSheet({ ad, brand, site, usd, stats: st, src, placed, metaState, variants, ct, slug, planKey, studio, busy, onApprove, onReject, onEdit, onClose, onSplit }: Props) {
  const [splitting, setSplitting] = useState(false);
  const [splitErr, setSplitErr] = useState<string | null>(null);
  const split = () => { setSplitting(true); setSplitErr(null); onSplit().then((r) => { if (r.ok) onEdit(); else setSplitErr(r.error ?? "Couldn’t take it apart"); }).catch((e: Error) => setSplitErr(e.message)).finally(() => setSplitting(false)); };
  const carousel = ad.format === "carousel" && Boolean(ad.cards?.length);
  const video = ad.format === "video" ? ad.video ?? null : null; // a video ad's finished cut
  const flat = !carousel && !ad.layers && /^\/api\/assets\//.test(ad.image ?? "");
  const [tab, setTab] = useState<Tab>(st ? "results" : src?.rival || src?.review || ad.check ? "made" : "sizes");
  const [shape, setShape] = useState<"feed" | "story" | "square">("feed");
  const c = ad.check, score = c?.scores ? totalOf(c.scores) : null, ret = st && st.spend > 0 ? st.revenue / st.spend : null;
  const status = ad.status === "review" ? ["Waiting for your yes", "var(--amber)", "#E9B949"] : placed ? [metaState?.[0] ?? "On Meta", metaState?.[1] ?? "var(--ink-2)", "#34C77B"] : ["Approved", "var(--green)", "#34C77B"];
  const pic = shape === "story" && variants?.story ? `/api/assets/${variants.story.id}` : shape === "square" && variants?.square ? `/api/assets/${variants.square.id}` : ad.image;
  const TABS: [Tab, string][] = [["results", "Results"], ["made", "How it was made"], ...(ct.ready && !carousel && ad.format !== "video" ? [["sizes", "Sizes and video"] as [Tab, string]] : [])];
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="scrim fx" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} style={{ position: "fixed", inset: 0, width: "auto", height: "auto", zIndex: 60, padding: 24 }}>
      <div role="dialog" aria-modal="true" aria-label={ad.headline || ad.hook} className="col" style={{ width: "min(1040px, 100%)", height: "min(820px, calc(100vh - 48px))", background: "#fff", borderRadius: 18, overflow: "hidden", boxShadow: "0 24px 64px rgba(18,18,18,.22)" }}>
        <div className="row g10" style={{ padding: "14px 16px 14px 20px", borderBottom: "1px solid var(--line)", flexShrink: 0 }}>
          <span className="row g6 xs w5" style={{ color: status[1] }}><span style={{ width: 7, height: 7, borderRadius: 99, background: status[2] }} />{status[0]}</span>
          <span className="sm w5 ell fill" style={{ minWidth: 0 }}>{ad.headline || ad.hook}</span>
          {score != null && <span className="row g6 xs w5 tnum" title={c?.note ?? undefined} style={{ height: 26, padding: "0 10px", borderRadius: 99, background: passes(c) ? "var(--green-bg)" : "var(--amber-bg)", color: passes(c) ? "var(--green)" : "var(--amber)" }}><AgentFace kind="qa" size={16} />{score}/100</span>}
          <button type="button" className="btn quiet sm ic" aria-label="Close" onClick={onClose}><Icon name="x" size={14} /></button>
        </div>

        <div className="row top fill" style={{ minHeight: 0, alignItems: "stretch" }}>
          {/* ---- the ad as people will see it */}
          <div className="col g12" style={{ width: 420, flexShrink: 0, padding: 20, background: "var(--tray)", borderRight: "1px solid var(--line)", overflowY: "auto" }}>
            {carousel ? <span className="row g6 xs i3" style={{ alignSelf: "center" }}><Icon name="copy" size={12} />Carousel · {ad.cards!.length} cards · swipe</span>
            : ad.format === "video" ? <span className="row g6 xs i3" style={{ alignSelf: "center" }}><Icon name="video" size={12} />Video · 9:16 · {video ? "captions and end card" : "not cut yet"}</span>
            : <div className="seg" style={{ alignSelf: "center" }}>{([["feed", "Feed"], ["story", "Story"], ["square", "Square"]] as const).map(([k, t]) => {
              const has = k === "feed" || Boolean(variants?.[k]);
              return <button key={k} type="button" className={`o${shape === k ? " on" : ""}`} disabled={!has} title={has ? undefined : "Make it in Sizes and video"} onClick={() => setShape(k)} style={{ opacity: has ? 1 : 0.45 }}>{t}</button>; })}</div>}
            {shape === "feed" ? (
              <div className="col" style={{ background: "#fff", borderRadius: 12, boxShadow: "0 0 0 1px var(--line), 0 8px 24px rgba(18,18,18,.06)", overflow: "hidden" }}>
                <div className="row g8" style={{ padding: "10px 12px" }}>
                  <span style={{ width: 30, height: 30, borderRadius: 99, background: "#121212", color: "#fff", fontSize: 12, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center" }}>{brand.slice(0, 2).toUpperCase()}</span>
                  <span className="col"><span className="xs w5" style={{ color: "var(--ink)" }}>{brand}</span><span style={{ fontSize: 10.5, color: "var(--ink-3)" }}>Sponsored</span></span>
                  <Icon name="more" size={14} color="#8B8883" style={{ marginLeft: "auto" }} />
                </div>
                <span className="xs" style={{ padding: "0 12px 10px", color: "var(--ink)", lineHeight: "17px", whiteSpace: "pre-wrap" }}>{ad.text}</span>
                {carousel ? (
                  // As Meta shows a carousel: square cards side by side, each with its own headline, line and button — swiped sideways.
                  <div className="row g8" style={{ overflowX: "auto", padding: "0 12px 12px", scrollSnapType: "x mandatory" }}>
                    {ad.cards!.map((cd, k) => (
                      <div key={k} className="col" style={{ width: "78%", flexShrink: 0, borderRadius: 8, overflow: "hidden", boxShadow: "0 0 0 1px var(--line)", scrollSnapAlign: "start" }}>
                        <span style={{ aspectRatio: "1 / 1", background: "var(--tray-2)", display: "flex", alignItems: "center", justifyContent: "center" }}>{cd.image ? <img src={cd.image} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} /> : <Icon name="image" size={18} color="#C9C5BF" />}</span>
                        <div className="row g8" style={{ padding: "8px 10px", background: "#F3F2EF" }}>
                          <span className="col fill" style={{ minWidth: 0 }}><span className="xs w5 ell" style={{ color: "var(--ink)" }}>{cd.headline}</span><span className="ell" style={{ fontSize: 10.5, color: "var(--ink-3)" }}>{cd.text}</span></span>
                          <span className="xs w5" style={{ height: 26, padding: "0 10px", borderRadius: 6, background: "#E4E2DE", display: "flex", alignItems: "center", flexShrink: 0 }}>{ad.cta}</span>
                        </div>
                      </div>))}
                  </div>) : <>
                <span style={{ aspectRatio: video ? "9 / 16" : "4 / 5", maxHeight: 560, background: video ? "#121212" : "var(--tray-2)", display: "block" }}>{video
                  ? <video key={video} src={video} poster={ad.image ?? undefined} muted loop playsInline autoPlay controls style={{ width: "100%", height: "100%", objectFit: "contain", display: "block" }} />
                  : pic && <img src={pic} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />}</span>
                <div className="row g10" style={{ padding: "10px 12px", background: "#F3F2EF" }}>
                  <span className="col fill" style={{ minWidth: 0 }}>{site && <span style={{ fontSize: 10, color: "var(--ink-3)", textTransform: "uppercase", letterSpacing: "0.02em" }}>{site}</span>}<span className="xs w5 ell" style={{ color: "var(--ink)" }}>{ad.headline || ad.hook}</span></span>
                  <span className="xs w5" style={{ height: 28, padding: "0 12px", borderRadius: 6, background: "#E4E2DE", display: "flex", alignItems: "center", flexShrink: 0 }}>{ad.cta}</span>
                </div></>}
              </div>
            ) : (
              <div style={{ alignSelf: "center", width: shape === "story" ? 230 : 330, aspectRatio: shape === "story" ? "9 / 16" : "1 / 1", borderRadius: 12, overflow: "hidden", background: "#121212", boxShadow: "0 8px 24px rgba(18,18,18,.12)" }}>
                {pic && <img src={pic} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
              </div>
            )}
          </div>

          {/* ---- its results, how it was made, its other sizes */}
          <div className="col fill" style={{ minWidth: 0 }}>
            <div className="row g20" role="tablist" style={{ padding: "0 20px", borderBottom: "1px solid var(--line)", flexShrink: 0 }}>
              {TABS.map(([k, t]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} style={{ height: 42, fontSize: 13, fontWeight: tab === k ? 600 : 500, color: tab === k ? "var(--ink)" : "var(--ink-3)", boxShadow: tab === k ? "inset 0 -2px 0 var(--ink)" : "none" }}>{t}</button>)}
            </div>
            <div className="col g16" style={{ padding: 20, overflowY: "auto" }}>
              {tab === "results" && (st ? <>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }}>
                  {([["Spent", usd(st.spend), null], ["Sales", usd(st.revenue), "Shopify orders from this ad"], ["Return", ret == null ? "–" : `${ret.toFixed(2)}×`, "Sales ÷ spent"],
                    ["Views", st.impressions.toLocaleString("en-US"), null], ["Clicks", st.clicks.toLocaleString("en-US"), st.impressions ? `${((st.clicks / st.impressions) * 100).toFixed(1)}% of views` : null], ["Orders", String(st.orders), st.orders ? `${usd(st.spend / st.orders, true)} each` : null]] as const).map(([k, v, sub]) => (
                    <div key={k} className="col g2" style={{ padding: "12px 14px", borderRadius: 12, border: "1px solid var(--line)" }}>
                      <span className="xs i3">{k}</span>
                      <span className="tnum" style={{ fontSize: 22, lineHeight: "28px", fontWeight: 600, color: k === "Return" && ret != null ? (ret >= 1 ? "var(--green)" : "var(--red)") : "var(--ink)" }}>{v}</span>
                      {sub && <span className="xs i3">{sub}</span>}
                    </div>))}
                </div>
                <span className="xs i3">Since it started · spend and views from Meta, orders and sales from Shopify</span>
              </> : <div className="col g8" style={{ padding: "28px 0", alignItems: "center", textAlign: "center" }}>
                <Icon name="chart-bar" size={22} color="#C9C5BF" /><span className="sm w5">No results yet</span><span className="xs i3">{ad.status === "review" ? "Approve it, then publish the campaign" : "It shows here once it runs on Meta"}</span>
              </div>)}

              {tab === "made" && <>
                <div className="col g6"><span className="xs i3">Its words</span>
                  <div className="col g6" style={{ padding: 14, borderRadius: 12, border: "1px solid var(--line)" }}>
                    <span className="xs i3">Hook on the picture</span><span className="sm w5">{ad.hook}</span>
                    <span className="xs i3" style={{ paddingTop: 4 }}>Headline · button</span><span className="sm">{ad.headline} · <span className="w5">{ad.cta}</span></span>
                  </div></div>
                {(src?.rival || src?.review) && <div className="col g6"><span className="xs i3">Made from</span>
                  {src.rival && <div className="row top g12" style={{ padding: 12, borderRadius: 12, border: "1px solid var(--line)" }}>
                    {src.rival.asset || src.rival.image ? <img src={src.rival.asset ? `/api/assets/${src.rival.asset}?w=480` : src.rival.image!} alt="" style={{ width: 56, height: 70, borderRadius: 8, objectFit: "cover", flexShrink: 0 }} /> : <span style={{ width: 56, height: 70, borderRadius: 8, background: "var(--tray)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Icon name="megaphone" size={16} color="#8B8883" /></span>}
                    <span className="col g2" style={{ minWidth: 0 }}><span className="row g6 xs w5"><span style={{ padding: "0 6px", borderRadius: 4, background: "#EFEAFB", color: "#7C5CD6" }}>Hook and layout</span>{src.rival.page}{src.rival.days != null ? ` · ran ${src.rival.days} days` : ""}</span>
                      <span className="xs i3" style={{ display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{src.rival.text}</span></span>
                  </div>}
                  {src.review && <div className="col g4" style={{ padding: 12, borderRadius: 12, border: "1px solid var(--line)" }}>
                    <span className="xs w5"><span style={{ padding: "0 6px", borderRadius: 4, background: "var(--amber-bg)", color: "var(--amber)" }}>Proof</span></span>
                    <span className="sm i2">“{src.review}”</span></div>}
                </div>}
                {c?.scores && <div className="col g8"><span className="row between"><span className="xs i3">Otto’s check of the picture</span><span className="xs w5 tnum" style={{ color: passes(c) ? "var(--green)" : "var(--amber)" }}>{score} of 100 · {passes(c) ? "passes" : "85 passes"}</span></span>
                  <div className="col g6" style={{ padding: 14, borderRadius: 12, border: "1px solid var(--line)" }}>
                    {RUBRIC.map((r) => { const v = c.scores![r.key] ?? 0; return (
                      <span key={r.key} className="row g10 xs"><span className="i2" style={{ width: 120 }}>{r.name}</span>
                        <span className="fill" style={{ height: 6, borderRadius: 99, background: "var(--tray-2)", overflow: "hidden" }}><span style={{ display: "block", height: "100%", width: `${(v / r.max) * 100}%`, borderRadius: 99, background: v / r.max >= 0.8 ? "#34C77B" : "#E9B949" }} /></span>
                        <span className="tnum i3" style={{ width: 40, textAlign: "right" }}>{v}/{r.max}</span></span>); })}
                    {c.note && <span className="xs i2" style={{ paddingTop: 4 }}>{c.note}</span>}
                  </div></div>}
                {!src?.rival && !src?.review && !c?.scores && <span className="sm i3">Written by Remy from the campaign’s reason</span>}
              </>}

              {tab === "sizes" && ct.ready && (ad.image ? <Variants slug={slug} planKey={planKey} adId={ad.id} have={variants ?? {}} /> : <span className="sm i3">This ad has no picture yet</span>)}
            </div>
          </div>
        </div>

        <div className="row g8" style={{ padding: "12px 16px", borderTop: "1px solid var(--line)", flexShrink: 0 }}>
          {ct.editor && !placed && flat ? <button type="button" className="btn" disabled={splitting} onClick={split} title="Otto reads each piece of type, the picture is painted without it, and the ad becomes layers you can edit one by one">
              {splitting ? <Icon name="spinner" size={12} className="spin" /> : <Icon name="layers" size={12} />}{splitting ? "Taking it apart — about a minute…" : "Make it editable"}</button>
            : ct.editor && !placed && !carousel ? <button type="button" className="btn" onClick={onEdit}><Icon name="pencil" size={12} />Final touch{ad.layers ? <span className="xs i3">· {ad.layers} layers</span> : null}</button> : null}
          {studio && <Link className="btn quiet" href={studio}><Icon name="pencil" size={12} />Kaviar editor</Link>}
          {splitErr && <span className="xs" style={{ color: "var(--red)", maxWidth: 260 }}>{splitErr}</span>}
          <span className="fill" />
          {ad.status === "review" ? <><button type="button" className="btn" disabled={busy} onClick={onReject}>Reject</button><button type="button" className="btn dark" disabled={busy} onClick={onApprove}><Icon name="check" size={12} color="#fff" />Approve</button></>
            : <button type="button" className="btn dark" onClick={onClose}>Done</button>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
