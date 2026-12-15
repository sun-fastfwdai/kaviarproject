"use client";
import { useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/icon";
import type { BriefRow } from "@/lib/creators/data";
import { STAGES, type Stage } from "@/lib/creators/types";
import { AdFace } from "@/components/creators/ad";
import { StudioTabs } from "../studio-tabs";

type Row = Omit<BriefRow, "updatedAt"> & { updatedAt: string };
const COLS = "minmax(240px, 2.4fr) 120px 76px 76px 76px 96px 84px 30px";
export const dueLabel = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "—");
export const dueLate = (d: string | null) => Boolean(d && Date.parse(`${d}T23:59:59Z`) < Date.now());

export function BriefsView({ slug, briefs }: { slug: string; briefs: Row[] }) {
  const base = `/brands/${slug}/creators`;
  const [tab, setTab] = useState<Stage | "all">("all");
  const shown = briefs.filter((b) => tab === "all" || b.stage === tab);
  const usd = (v: number | null) => (v == null ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(v));
  const review = briefs.reduce((n, b) => n + b.review, 0);
  return (
    <div className="scroll" style={{ padding: "22px 24px 48px" }}>
      <div className="col g16">
        <StudioTabs slug={slug} tab="briefs" />
        <div className="row between g12" style={{ flexWrap: "wrap" }}>
          <div className="col g2">
            <h1 className="h2" style={{ fontWeight: 600 }}>Briefs</h1>
            <div className="row" style={{ marginTop: 6, flexWrap: "wrap", rowGap: 6 }}>
              {([[briefs.length, "briefs", null], [briefs.reduce((n, b) => n + b.creators, 0), "creators working", null], [review, "to review", review ? "var(--amber)" : null], [briefs.reduce((n, b) => n + b.approved, 0), "approved", null]] as [number, string, string | null][]).map(([v, l, c], i) => (
                <span key={l} style={{ display: "inline-flex", alignItems: "baseline", gap: 6, padding: i ? "0 14px" : "0 14px 0 0", borderLeft: i ? "1px solid var(--line)" : undefined }}><span className="tnum" style={{ fontSize: 15, fontWeight: 600, color: c ?? "var(--ink)" }}>{v}</span><span className="xs i3">{l}</span></span>))}
            </div>
          </div>
          <Link className="btn dark" href={base}><Icon name="plus" size={13} color="#fff" />New brief</Link>
        </div>

        <div className="card" style={{ overflow: "hidden" }}>
          <div className="row g10" style={{ padding: "10px 12px", borderBottom: "1px solid var(--line)", flexWrap: "wrap" }}>
            <div className="seg" role="tablist" aria-label="Stage">
              {([["all", "All"], ...STAGES.map((s) => [s.key, s.label])] as [Stage | "all", string][]).map(([k, label]) => (
                <button key={k} type="button" role="tab" aria-selected={tab === k} className={`o${tab === k ? " on" : ""}`} onClick={() => setTab(k)}>{label}<span className="tnum" style={{ color: "var(--ink-3)" }}>{k === "all" ? briefs.length : briefs.filter((b) => b.stage === k).length}</span></button>))}
            </div>
          </div>
          <div style={{ overflowX: "auto" }}><div style={{ minWidth: 860 }}>
            <div style={{ display: "grid", gridTemplateColumns: COLS, gap: 10, padding: "0 12px", minHeight: 36, alignItems: "center", borderBottom: "1px solid var(--line)", background: "var(--tray)" }}>
              {["Brief", "Stage", "Creators", "To review", "Approved", "Due", "Fee", ""].map((h, i) => <span key={i} className="xs i3" style={{ textAlign: i >= 2 && i <= 4 ? "right" : "left" }}>{h}</span>)}
            </div>
            {!shown.length && <div className="col g8" style={{ padding: "40px 16px", alignItems: "center" }}>
              <span className="sm i2">{briefs.length ? "Nothing here" : "No briefs yet"}</span>
              {!briefs.length && <Link className="btn dark sm" href={base}><Icon name="search" size={12} color="#fff" />Pick an ad in Discover</Link>}
            </div>}
            {shown.map((b) => { const s = STAGES.find((x) => x.key === b.stage)!; return (
              <Link key={b.id} href={`${base}/briefs/${b.id}`} className="hv" style={{ display: "grid", gridTemplateColumns: COLS, gap: 10, padding: "0 12px", minHeight: 60, alignItems: "center", borderBottom: "1px solid var(--line)" }}>
                <span className="row g10" style={{ minWidth: 0 }}>
                  <span style={{ width: 36, flexShrink: 0 }}>{b.ad ? <AdFace ad={{ ...b.ad, hook: null, text: "" }} radius={7} play={false} /> : <span style={{ display: "block", aspectRatio: "4 / 5", borderRadius: 7, background: "var(--tray-2)" }} />}</span>
                  <span className="col" style={{ minWidth: 0 }}><span className="sm w5 ell" style={{ color: "var(--ink)" }}>{b.title}</span><span className="xs i3 ell">{b.product ?? "No product yet"}</span></span>
                </span>
                <span className="row g6 sm" style={{ color: s.color, fontWeight: 500 }}><span style={{ width: 7, height: 7, borderRadius: 99, background: s.dot, flexShrink: 0 }} />{s.label}</span>
                <span className="sm tnum i1" style={{ textAlign: "right" }}>{b.creators || "—"}</span>
                <span className="sm tnum" style={{ textAlign: "right", color: b.review ? "var(--amber)" : "var(--ink-3)", fontWeight: b.review ? 600 : 400 }}>{b.review || "—"}</span>
                <span className="sm tnum" style={{ textAlign: "right", color: b.approved ? "var(--green)" : "var(--ink-3)" }}>{b.approved || "—"}</span>
                <span className="sm tnum" style={{ color: dueLate(b.due) && b.stage !== "approved" ? "var(--red)" : "var(--ink-2)" }}>{dueLabel(b.due)}</span>
                <span className="sm tnum i2">{usd(b.fee)}</span>
                <Icon name="chev-r" size={13} color="#B5B2AC" />
              </Link>); })}
          </div></div>
        </div>
      </div>
    </div>
  );
}
