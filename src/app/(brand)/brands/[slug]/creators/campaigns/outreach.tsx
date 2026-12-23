"use client";
import { useCallback, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { Modal } from "@/components/modal";
import type { GateRow } from "@/lib/creators/gate";
import type { Applicant } from "@/lib/creators/kay";
import { applicantAction, approveDraftAction, discardDraftAction, gateAction, previewDraftAction, readDraftAction, setAgentAction, tickGateAction } from "../actions";

export type ReviewItem = { id: string; personId: string; name: string; handle: string; subject?: string; preview?: string; intent?: string };

/** Above the funnel: whether the agent writes, the emails waiting for a person, and the launch check. */
export function OpsBar({ slug, id, agentOn, drafts, onReview }: { slug: string; id: string; agentOn: boolean; drafts: number; onReview: () => void }) {
  const router = useRouter(), [gate, setGate] = useState(false), [on, setOn] = useState(agentOn), [err, setErr] = useState<string | null>(null), [busy, start] = useTransition();
  const flip = () => start(async () => { const to = !on; setOn(to); setErr(null); const r = await setAgentAction(slug, id, to); if (r.error) { setOn(!to); setErr(r.error); } else router.refresh(); });
  return (
    <span className="row g8" style={{ alignItems: "center" }}>
      <button type="button" role="switch" aria-checked={on} aria-label="Kaya writes drafts" title={err ?? "Kaya writes the drafts. You approve every one."} disabled={busy} className={`switch${on ? " on" : ""}`} onClick={flip}><span className="k" /></button>
      <span className="sm" style={{ whiteSpace: "nowrap" }}>{err ?? "Drafts"}</span>
      <button type="button" className="btn sm" onClick={() => setGate(true)}><Icon name="check" size={13} />Check</button>
      {drafts > 0 && <button type="button" className="btn sm dark" onClick={onReview}>Review {drafts}</button>}
      {gate && <GateModal slug={slug} id={id} onClose={() => setGate(false)} />}
    </span>
  );
}

/** One waiting email at a time: read it, change it if it needs it, then approve or discard. The next one follows. */
export function ReviewModal({ slug, items, first, onClose }: { slug: string; items: ReviewItem[]; first: string | null; onClose: () => void }) {
  const router = useRouter();
  const [list] = useState(items); // the page refreshes behind us as each one leaves; the pile in hand stays the same
  const [at, setAt] = useState(() => Math.max(0, items.findIndex((d) => d.id === first)));
  const [done, setDone] = useState<Record<string, "approved" | "discarded" | "gone">>({});
  const [mail, setMail] = useState<{ id: string; from: string | null; to: string; name: string; subject: string; body: string; first: boolean; problem: string | null } | null>(null);
  const [err, setErr] = useState<string | null>(null), [busy, start] = useTransition();
  const [look, setLook] = useState<string | null>(null); // the designed email, while Preview is on
  const now = list[at] ?? null, approved = Object.values(done).filter((d) => d === "approved").length, left = list.filter((d) => !done[d.id]).length;

  useEffect(() => {
    if (!now) return;
    let live = true;
    readDraftAction(slug, now.id).then((d) => { if (!live) return; if (d) setMail(d); else { setDone((x) => ({ ...x, [now.id]: x[now.id] ?? "gone" })); } }).catch(() => { if (live) setErr("This email could not be loaded."); });
    return () => { live = false; };
  }, [slug, now]);

  const close = useCallback(() => { router.refresh(); onClose(); }, [router, onClose]);
  const next = (settled: Record<string, unknown>) => {
    const i = [...list.keys()].map((k) => (at + 1 + k) % list.length).find((k) => !settled[list[k].id]);
    setErr(null); setMail(null); setLook(null); setAt(i ?? list.length);
  };
  const settle = (how: "approved" | "discarded") => start(async () => {
    if (!now || !mail) return;
    const r = how === "approved" ? await approveDraftAction(slug, now.id, { subject: mail.subject, body: mail.body }) : await discardDraftAction(slug, now.id);
    if ("error" in r) { setErr(r.error); return; }
    const settled = { ...done, [now.id]: how };
    setDone(settled); next(settled);
  });
  const ready = mail && now && mail.id === now.id, gone = now && done[now.id] === "gone";
  const preview = () => { if (!now || !mail) return; setLook(""); previewDraftAction(slug, now.id, mail.body).then((html) => setLook(html ?? null)).catch(() => setLook(null)); };

  return (
    <Modal icon={<Icon name="mail" size={16} />} title={now ? `Email to ${now.name}` : "All done"} sub={now ? [ready && mail.from ? `From ${mail.from}` : "", ready ? mail.to : "", list.length > 1 ? `${left} left` : ""].filter(Boolean).join(" · ") : undefined} onClose={close} width={620}
      footer={now && !gone ? (
        <>
          <button type="button" className="btn quiet" disabled={busy || !ready} onClick={() => settle("discarded")}>Discard</button>
          {left > 1 && <button type="button" className="btn quiet" disabled={busy} onClick={() => next(done)}>Skip</button>}
          <span className="fill" />
          <button type="button" className="btn dark" disabled={busy || !ready || !mail.subject.trim() || !mail.body.trim()} onClick={() => settle("approved")}>{busy ? "Saving…" : "Approve"}</button>
        </>
      ) : <><span className="fill" />{gone && left > 0 ? <button type="button" className="btn dark" onClick={() => next(done)}>Next</button> : <button type="button" className="btn dark" onClick={close}>Close</button>}</>}>
      {!now ? <span className="sm i2">{approved ? `${approved} approved. First emails wait in the first-touch queue. Replies wait in the reply queue.` : "Nothing was sent."}</span>
        : gone ? <span className="sm i2">This email is no longer waiting.</span>
        : !ready ? <div className="col g12" aria-busy="true"><div className="skel" style={{ height: 38 }} /><div className="skel" style={{ height: 240 }} /></div>
        : (
          <div className="col g12">
            {mail.problem && <div className="notice red">{mail.problem}</div>}
            <label className="col g6"><span className="label">Subject</span><div className="input"><input value={mail.subject} maxLength={200} onChange={(e) => setMail({ ...mail, subject: e.target.value })} /></div></label>
<div className="col g6">
              <div className="row between" style={{ alignItems: "center" }}>
                <span className="label">Message</span>
                <div className="seg" role="tablist" aria-label="Message view">
                  <button type="button" role="tab" aria-selected={look === null} className={`o${look === null ? " on" : ""}`} onClick={() => setLook(null)}><Icon name="pencil" size={12} />Write</button>
                  <button type="button" role="tab" aria-selected={look !== null} className={`o${look !== null ? " on" : ""}`} onClick={preview}><Icon name="eye" size={12} />Preview</button>
                </div>
              </div>
              {look === null ? <textarea className="input" rows={12} maxLength={20000} value={mail.body} onChange={(e) => setMail({ ...mail, body: e.target.value })} style={{ padding: "10px 12px", lineHeight: "20px", resize: "vertical", height: "auto" }} />
                : look ? <iframe title="Email preview" srcDoc={`<style>body{margin:0!important;padding:20px 24px!important}</style>${look}`} sandbox="" style={{ width: "100%", height: 420, border: "1px solid var(--line)", borderRadius: 10, background: "#fff" }} />
                : <div className="skel" style={{ height: 420, borderRadius: 10 }} />}
            </div>
            {mail.first && <span className="xs i3">A “stop hearing from us” link is added at the end.</span>}
            {err && <div className="notice red" role="alert">{err}</div>}
          </div>
        )}
    </Modal>
  );
}

const MARK: Record<GateRow["state"], { icon: "check" | "clock" | "warning-circle"; color: string; label: string }> = {
  ok: { icon: "check", color: "var(--green)", label: "Done" }, open: { icon: "clock", color: "var(--ink-3)", label: "Not yet" }, bad: { icon: "warning-circle", color: "var(--red)", label: "Problem" },
};
function GateModal({ slug, id, onClose }: { slug: string; id: string; onClose: () => void }) {
  const [rows, setRows] = useState<GateRow[] | null>(null), [busy, start] = useTransition();
  useEffect(() => { let live = true; gateAction(slug, id).then((r) => { if (live) setRows(r); }); return () => { live = false; }; }, [slug, id]);
  const tick = (r: GateRow) => start(async () => setRows(await tickGateAction(slug, id, r.key, r.state !== "ok")));
  const ok = rows?.filter((r) => r.state === "ok").length ?? 0;
  return (
    <Modal icon={<Icon name="check" size={16} />} title="Launch check" sub={rows ? `${ok} of ${rows.length} done` : undefined} onClose={onClose} width={560}>
      {!rows ? <div className="col g8" aria-busy="true">{Array.from({ length: 6 }, (_, i) => <div key={i} className="skel" style={{ height: 34 }} />)}</div> : (
        <div className="col">
          {rows.map((r, i) => { const m = MARK[r.state]; return (
            <div key={r.key} className="row g12" style={{ padding: "9px 0", borderTop: i ? "1px solid var(--line)" : undefined }}>
              <span style={{ color: m.color, display: "flex" }} title={m.label} aria-label={m.label} role="img"><Icon name={m.icon} size={15} /></span>
              <span className="col fill" style={{ minWidth: 0 }}><span className="sm w5">{r.name}</span>{r.note && <span className="xs" style={{ color: r.state === "bad" ? "var(--red)" : "var(--ink-3)" }}>{r.note}</span>}</span>
              {r.count && <span className="sm tnum i2">{r.count}</span>}
              {r.tick && <button type="button" className="btn sm" disabled={busy} onClick={() => tick(r)}>{r.state === "ok" ? "Undo" : "I checked it"}</button>}
            </div>); })}
        </div>
      )}
    </Modal>
  );
}

/** People who applied through the open form. A yes gives them their portal by email; a no is quiet. */
export function Applicants({ slug, people }: { slug: string; people: Applicant[] }) {
  const router = useRouter(), [err, setErr] = useState<string | null>(null), [on, setOn] = useState<string | null>(null), [busy, start] = useTransition();
  if (!people.length) return null;
  const decide = (id: string, yes: boolean) => { setOn(id); start(async () => { setErr(null); const r = await applicantAction(slug, id, yes); if ("error" in r) setErr(r.error); else router.refresh(); }); };
  return (
    <div className="card col" style={{ overflow: "hidden" }}>
      <div className="row between" style={{ padding: "12px 14px", borderBottom: "1px solid var(--line)" }}><span className="sm w5">Applied</span><span className="xs i3 tnum">{people.length}</span></div>
      {people.map((a) => (
        <div key={a.id} className="row g12" style={{ padding: "10px 14px", borderBottom: "1px solid var(--line)" }}>
          <span className="col fill" style={{ minWidth: 0 }}><span className="sm w5 ell">{a.name}</span><span className="xs i3 ell">{[a.handle, a.email, a.timelineOk === false ? a.note || "Can’t make the dates" : ""].filter(Boolean).join(" · ")}</span></span>
          <button type="button" className="btn quiet sm" disabled={busy} onClick={() => decide(a.id, false)}>Decline</button>
          <button type="button" className="btn sm" disabled={busy} onClick={() => decide(a.id, true)}>{busy && on === a.id ? "Adding…" : "Add"}</button>
        </div>
      ))}
      {err && <div className="notice red" role="alert" style={{ margin: 12 }}>{err}</div>}
    </div>
  );
}
