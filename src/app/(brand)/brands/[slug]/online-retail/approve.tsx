"use client";
import { useState, useTransition } from "react";
import { STAGES } from "@/lib/portal/dropship";
import type { DropshipStage } from "@/lib/db/schema";
import { approveDropship, setDropshipStage } from "./actions";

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
