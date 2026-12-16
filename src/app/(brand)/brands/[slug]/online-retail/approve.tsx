"use client";
import { useState, useTransition } from "react";
import { STAGES } from "@/lib/portal/dropship";
import type { Dropship, DropshipStage } from "@/lib/db/schema";
import { approveDropship, setDropshipCheck, setDropshipStage } from "./actions";

const readyChecks = (checks: Dropship["checks"]) => Boolean(checks?.email?.done && checks.email.address?.trim() && checks.pbpAccount && checks.pbpRegistered && checks.pbpStatus?.trim());

/** What the team has to finish on its side before Approve opens. */
export function SetupChecklist({ slug, checks }: { slug: string; checks: Dropship["checks"] }) {
  const [err, setErr] = useState<string | null>(null);
  const [email, setEmail] = useState(checks?.email?.address ?? "");
  const [pbpStatus, setPbpStatus] = useState(checks?.pbpStatus ?? "");
  const [, go] = useTransition();
  const c = checks ?? {};
  const save = (patch: Parameters<typeof setDropshipCheck>[1]) => { setErr(null); go(async () => { const r = await setDropshipCheck(slug, patch); if (r.error) setErr(r.error); }); };
  return (
    <div className="card col" style={{ padding: "4px 16px 16px" }}>
      <span className="sm w5" style={{ padding: "12px 0 4px" }}>Before you approve</span>
      <span className="xs i3">Check these off and enter what you set up. Approve stays closed until every line is done.</span>
      <label className="col g6" style={{ padding: "12px 0", borderTop: "1px solid var(--line)" }}>
        <span className="row g10"><input type="checkbox" checked={Boolean(c.email?.done)} onChange={(e) => save({ emailDone: e.target.checked, email })} /><span className="col g2"><span className="sm w5">Brand email account</span><span className="xs i3">Create the mailbox this brand will use with retailers.</span></span></span>
        <input className="input" style={{ marginLeft: 26, maxWidth: 360 }} placeholder="brand@kaviar.ai" value={email} onChange={(e) => setEmail(e.target.value)} onBlur={() => { if (email !== (c.email?.address ?? "")) save({ email }); }} />
      </label>
      <label className="row g10" style={{ padding: "12px 0", borderTop: "1px solid var(--line)" }}>
        <input type="checkbox" checked={Boolean(c.pbpAccount)} onChange={(e) => save({ pbpAccount: e.target.checked })} />
        <span className="col g2"><span className="sm w5">PBP account</span><span className="xs i3">Create the brand’s account on PBP.</span></span>
      </label>
      <label className="row g10" style={{ padding: "12px 0", borderTop: "1px solid var(--line)" }}>
        <input type="checkbox" checked={Boolean(c.pbpRegistered)} onChange={(e) => save({ pbpRegistered: e.target.checked })} />
        <span className="col g2"><span className="sm w5">Registered on PBP</span><span className="xs i3">The brand’s products are registered there.</span></span>
      </label>
      <label className="col g6" style={{ padding: "12px 0", borderTop: "1px solid var(--line)" }}>
        <span className="sm w5">PBP status</span>
        <span className="xs i3">Enter the status shown on PBP.</span>
        <input className="input" style={{ maxWidth: 360 }} placeholder="Pending, live, needs documents…" value={pbpStatus} onChange={(e) => setPbpStatus(e.target.value)} onBlur={() => { if (pbpStatus !== (c.pbpStatus ?? "")) save({ pbpStatus }); }} />
      </label>
      {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
      {!readyChecks(c) && <span className="xs i3">Approve opens when every line above is done.</span>}
    </div>
  );
}

export function Approve({ slug, ready }: { slug: string; ready: boolean }) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, go] = useTransition();
  if (!ready) return <span className="xs i3">Approve is available once the brand submits.</span>;
  return (
    <div className="col g8">
      <button className="btn dark" disabled={busy} onClick={() => { setErr(null); go(async () => { const r = await approveDropship(slug); if (r.error) setErr(r.error); }); }}>{busy ? "Approving…" : "Approve"}</button>
      {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
    </div>
  );
}

export function Progress({ slug, stage }: { slug: string; stage: DropshipStage }) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, go] = useTransition();
  return (
    <div className="col g8">
      <span className="sm w5">Progress</span>
      <span className="xs i3">Set by the team. Nothing moves this on its own.</span>
      {STAGES.map((s) => (
        <button key={s.id} className={s.id === stage ? "btn dark sm" : "btn sm"} disabled={busy || s.id === stage} style={{ justifyContent: "flex-start" }}
          onClick={() => { setErr(null); go(async () => { const r = await setDropshipStage(slug, s.id); if (r.error) setErr(r.error); }); }}>
          {s.label}
        </button>
      ))}
      <span className="xs i3">{STAGES.find((s) => s.id === stage)?.hint}</span>
      {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
    </div>
  );
}
