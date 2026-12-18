"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { signSharedAction } from "../../../actions";
import type { AgreementArea } from "@/lib/creators/types";

export type SharedRow = { id: string; area: AgreementArea; title: string; body: string; signed: boolean; stale: boolean; at: string | null; name: string | null };

const PLACE: Record<AgreementArea, string> = { people: "Creators", ops: "Ops", content: "Content", performance: "Performance" };
const when = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/** Agreements the brand shared from a campaign tab. The creator reads each one and signs it. */
export function SharedAgreements({ campaignId, items }: { campaignId: string; items: SharedRow[] }) {
  const router = useRouter();
  const [names, setNames] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  if (!items.length) return null;
  const sign = (id: string) => start(async () => {
    setErr(null);
    const r = await signSharedAction(campaignId, id, names[id] ?? "");
    if (r.error) setErr(r.error);
    else router.refresh();
  });
  return (
    <section className="cr-card cr-sec">
      <h2>Agreements</h2>
      <span className="sm i2">The brand shared these. Read each one, then sign it with your name.</span>
      {items.map((a) => (
        <div key={a.id} className="col g8" style={{ paddingTop: 12, borderTop: "1px solid var(--line)" }}>
          <span className="row g8"><span className="xs i3">{PLACE[a.area]}</span><span className="sm w5">{a.title}</span></span>
          <span className="sm i1" style={{ whiteSpace: "pre-wrap", lineHeight: "20px" }}>{a.body}</span>
          {a.signed ? <span className="sm i2">Signed{a.name ? ` by ${a.name}` : ""}{a.at ? ` · ${when(a.at)}` : ""}</span> : (
            <div className="row g8" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
              <label className="col g6 fill" style={{ minWidth: 180 }}>
                <span className="label">{a.stale ? "The terms changed. Type your name to sign again" : "Type your full name"}</span>
                <div className="input"><input value={names[a.id] ?? ""} maxLength={80} autoComplete="name" onChange={(e) => setNames({ ...names, [a.id]: e.target.value })} /></div>
              </label>
              <button type="button" className="btn dark" disabled={busy || (names[a.id] ?? "").trim().length < 2} onClick={() => sign(a.id)}>{busy ? "Saving…" : "Sign"}</button>
            </div>
          )}
        </div>
      ))}
      {err && <div className="notice red" role="alert">{err}</div>}
    </section>
  );
}
