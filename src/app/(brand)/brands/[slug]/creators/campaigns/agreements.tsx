"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { saveCampaignAgreementsAction } from "../actions";
import type { AgreementArea, AgreementSigner, CampaignAgreement } from "@/lib/creators/types";

const PLACE: Record<AgreementArea, string> = { people: "Creators", ops: "Ops", content: "Content", performance: "Performance" };
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "");

/** Write the agreements for one place on the campaign, and see who signed each one. */
export function CampaignAgreements({ slug, id, items, agreed, people, area, signers }: {
  slug: string; id: string; items: CampaignAgreement[]; agreed: number; people: number; area?: AgreementArea; signers?: AgreementSigner[];
}) {
  const router = useRouter();
  const [rows, setRows] = useState<CampaignAgreement[]>(items);
  const [reading, setReading] = useState<{ name: string; title: string; body: string; at: string | null } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const saved = new Map(items.map((item) => [item.id, item]));
  const set = (key: string, patch: Partial<CampaignAgreement>) => setRows(rows.map((row) => (row.id === key ? { ...row, ...patch } : row)));
  const save = () => start(async () => {
    setErr(null);
    const r = await saveCampaignAgreementsAction(slug, id, rows.map((row) => ({ id: row.id, title: row.title.trim(), body: row.body.trim() })), area ?? null);
    if (r.error) setErr(r.error);
    else router.refresh();
  });
  return (
    <div className="card col g12" style={{ padding: 16, maxWidth: 720 }}>
      <div className="row between g12" style={{ flexWrap: "wrap" }}>
        <span className="xs i3">{area ? `Shared with creators from ${PLACE[area]}. They can read it and sign it. A change asks them to sign again.` : "A creator agrees to every one of these before the campaign opens. Shipping starts after they agree."}</span>
        {!area && !!items.length && <span className="xs i3 tnum">{agreed} of {people} agreed</span>}
      </div>
      {rows.map((row, i) => {
        const live = saved.get(row.id);
        const same = live && live.title === row.title && live.body === row.body;
        return (
          <div key={row.id} className="col g8" style={{ paddingTop: i ? 12 : 0, borderTop: i ? "1px solid var(--line)" : undefined }}>
            <div className="row g8">
              <label className="col g6 fill"><span className="label">Agreement {i + 1}</span><div className="input"><input value={row.title} maxLength={80} placeholder={area ? `${PLACE[area]} agreement` : "Usage rights"} onChange={(e) => set(row.id, { title: e.target.value })} /></div></label>
              <button type="button" className="btn quiet ic" aria-label="Remove agreement" style={{ alignSelf: "flex-end" }} onClick={() => setRows(rows.filter((x) => x.id !== row.id))}><Icon name="x" size={13} /></button>
            </div>
            <textarea className="input" rows={4} maxLength={4000} value={row.body} placeholder="The terms, in plain words" onChange={(e) => set(row.id, { body: e.target.value })} style={{ height: "auto", padding: "8px 10px", resize: "vertical", lineHeight: "20px" }} />
            {area && same && (
              <div className="col g6">
                <span className="xs i3">{(signers ?? []).filter((p) => p.signed.some((s) => s.id === row.id && !s.stale)).length} of {(signers ?? []).length} signed</span>
                {(signers ?? []).map((p) => {
                  const hit = p.signed.find((s) => s.id === row.id);
                  const label = hit && !hit.stale ? `Signed ${when(hit.at)}` : hit ? "Signed an older version" : "Not signed";
                  return (
                    <span key={p.id} className="row between g8">
                      <span className="sm ell">{p.name}</span>
                      <span className="row g8">
                        <span className={`pill ${hit && !hit.stale ? "green" : hit ? "amber" : ""}`}>{label}</span>
                        {hit && <button type="button" className="btn quiet sm" onClick={() => setReading({ name: hit.by || p.name, title: hit.title, body: hit.body, at: hit.at })}>View</button>}
                      </span>
                    </span>
                  );
                })}
                {!(signers ?? []).length && <span className="xs i3">No creators on this campaign yet.</span>}
              </div>
            )}
          </div>
        );
      })}
      {!rows.length && <span className="sm i3">{area ? "No agreement here yet. Add one to share it with the creators." : "No agreements yet. Until you add one, an approved creator can open the campaign without agreeing."}</span>}
      {err && <div className="notice red" role="alert">{err}</div>}
      <div className="row g8">
        <button type="button" className="btn sm" disabled={rows.length >= 12} onClick={() => setRows([...rows, { id: crypto.randomUUID(), title: "", body: "" }])}><Icon name="plus" size={12} />Add an agreement</button>
        <button type="button" className="btn" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save agreements"}</button>
      </div>
      {reading && (
        <div className="col g8" style={{ padding: 12, borderRadius: 10, background: "var(--tray-2)" }}>
          <div className="row between g8"><span className="sm w5">{reading.title || "Agreement"}</span><button type="button" className="btn quiet sm" onClick={() => setReading(null)}>Close</button></div>
          <span className="sm" style={{ whiteSpace: "pre-wrap", lineHeight: "20px" }}>{reading.body}</span>
          <span className="xs i3">Signed by {reading.name}{reading.at ? ` · ${when(reading.at)}` : ""}</span>
        </div>
      )}
    </div>
  );
}
