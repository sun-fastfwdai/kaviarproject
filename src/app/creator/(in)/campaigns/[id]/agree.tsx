"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { okayCampaignAction } from "../../../actions";
import type { CampaignAgreement } from "@/lib/creators/types";

/** The campaign stays closed until every agreement is checked and the creator types their name. */
export function AgreeScreen({ campaignId, title, brand, agreements }: { campaignId: string; title: string; brand: string; agreements: CampaignAgreement[] }) {
  const router = useRouter();
  const [on, setOn] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const ready = agreements.every((a) => on.includes(a.id)) && name.trim().length >= 2;
  const toggle = (id: string) => setOn(on.includes(id) ? on.filter((x) => x !== id) : [...on, id]);
  const okay = () => start(async () => {
    setErr(null);
    const r = await okayCampaignAction(campaignId, name);
    if (r.error) setErr(r.error);
    else router.refresh();
  });
  return (
    <div className="col g16">
      <Link href="/creator" className="row g6 sm i2" style={{ alignSelf: "flex-start" }}><Icon name="chev-l" size={14} />Campaigns</Link>
      <div className="col g4">
        <h1 className="cr-title">{title}</h1>
        <span className="sm i3">{brand}</span>
      </div>
      <section className="cr-card cr-sec">
        <h2>Agree to join</h2>
        <span className="sm i2">The campaign, including shipping, opens after you agree to each of these.</span>
        {agreements.map((a, i) => (
          <div key={a.id} className="col g8" style={{ paddingTop: 12, borderTop: "1px solid var(--line)" }}>
            <span className="row g8"><span className="cr-num" style={{ flexShrink: 0 }}>{i + 1}</span><span className="sm w5">{a.title}</span></span>
            <span className="sm i1" style={{ whiteSpace: "pre-wrap", lineHeight: "20px" }}>{a.body}</span>
            <label className="row g8 sm" style={{ cursor: "pointer" }}>
              <input type="checkbox" checked={on.includes(a.id)} onChange={() => toggle(a.id)} />
              I agree
            </label>
          </div>
        ))}
        <label className="col g6">
          <span className="label">Type your full name</span>
          <div className="input"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="name" /></div>
        </label>
        {err && <div className="notice red" role="alert">{err}</div>}
        <button type="button" className="btn dark" disabled={!ready || busy} onClick={okay} style={{ alignSelf: "flex-start" }}>{busy ? "Saving…" : "Okay"}</button>
      </section>
    </div>
  );
}
