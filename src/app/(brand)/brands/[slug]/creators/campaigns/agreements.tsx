"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { saveCampaignAgreementsAction } from "../actions";
import type { CampaignAgreement } from "@/lib/creators/types";

/** Write the agreements stored on this campaign. A creator agrees to every one before the campaign opens. */
export function CampaignAgreements({ slug, id, items, agreed, people }: { slug: string; id: string; items: CampaignAgreement[]; agreed: number; people: number }) {
  const router = useRouter();
  const [rows, setRows] = useState<CampaignAgreement[]>(items);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const set = (key: string, patch: Partial<CampaignAgreement>) => setRows(rows.map((row) => (row.id === key ? { ...row, ...patch } : row)));
  const save = () => start(async () => {
    setErr(null);
    const r = await saveCampaignAgreementsAction(slug, id, rows.map((row) => ({ id: row.id, title: row.title.trim(), body: row.body.trim() })));
    if (r.error) setErr(r.error);
    else router.refresh();
  });
  return (
    <div className="card col g12" style={{ padding: 16, maxWidth: 720 }}>
      <div className="row between g12" style={{ flexWrap: "wrap" }}>
        <span className="xs i3">A creator agrees to every one of these before the campaign opens. Shipping starts after they agree.</span>
        {!!items.length && <span className="xs i3 tnum">{agreed} of {people} agreed</span>}
      </div>
      {rows.map((row, i) => (
        <div key={row.id} className="col g8" style={{ paddingTop: i ? 12 : 0, borderTop: i ? "1px solid var(--line)" : undefined }}>
          <div className="row g8">
            <label className="col g6 fill"><span className="label">Agreement {i + 1}</span><div className="input"><input value={row.title} maxLength={80} placeholder="Usage rights" onChange={(e) => set(row.id, { title: e.target.value })} /></div></label>
            <button type="button" className="btn quiet ic" aria-label="Remove agreement" style={{ alignSelf: "flex-end" }} onClick={() => setRows(rows.filter((x) => x.id !== row.id))}><Icon name="x" size={13} /></button>
          </div>
          <textarea className="input" rows={4} maxLength={4000} value={row.body} placeholder="The terms, in plain words" onChange={(e) => set(row.id, { body: e.target.value })} style={{ height: "auto", padding: "8px 10px", resize: "vertical", lineHeight: "20px" }} />
        </div>
      ))}
      {!rows.length && <span className="sm i3">No agreements yet. Until you add one, an approved creator can open the campaign without agreeing.</span>}
      {err && <div className="notice red" role="alert">{err}</div>}
      <div className="row g8">
        <button type="button" className="btn sm" disabled={rows.length >= 12} onClick={() => setRows([...rows, { id: crypto.randomUUID(), title: "", body: "" }])}><Icon name="plus" size={12} />Add an agreement</button>
        <button type="button" className="btn" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save agreements"}</button>
      </div>
    </div>
  );
}
