"use client";
import { useState } from "react";
import type { SupportBox, SupportThread } from "@/lib/support/types";
import { closeCustomerThread, draftCustomerReply, sendCustomerReply, setCustomerServiceAuto } from "./actions";

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** The brand's customer mail. AI writes the reply; the thread stays here. */
export function CustomerService({ slug, box }: { slug: string; box: SupportBox }) {
  const [threads, setThreads] = useState(box.threads);
  const [auto, setAuto] = useState(box.auto);
  const [openId, setOpenId] = useState(box.threads[0]?.id ?? null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<"reply" | "send" | "auto" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const open = threads.find((t) => t.id === openId) ?? null;

  const replace = (thread: SupportThread) => setThreads((list) => list.map((t) => (t.id === thread.id ? thread : t)));

  const toggle = async (next: boolean) => {
    setAuto(next);
    setBusy("auto");
    await setCustomerServiceAuto(slug, next);
    setBusy(null);
  };
  const write = async () => {
    if (!open) return;
    setBusy("reply");
    setError(null);
    const r = await draftCustomerReply(slug, open.id);
    setBusy(null);
    if ("error" in r) setError(r.error);
    else setDraft(r.reply);
  };
  const send = async () => {
    if (!open) return;
    setBusy("send");
    setError(null);
    const r = await sendCustomerReply(slug, open.id, draft);
    setBusy(null);
    if ("error" in r) { setError(r.error); return; }
    replace(r.thread);
    setDraft("");
  };
  const close = async () => {
    if (!open) return;
    await closeCustomerThread(slug, open.id);
    replace({ ...open, status: "closed" });
  };

  return (
    <div className="scroll">
      <div className="col g16" style={{ padding: "28px 32px 64px" }}>
        <div className="row between g12" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
          <div className="col g4">
            <h1 className="h1">Customer Service</h1>
            <p className="sm i3">Customer email is read here. AI writes the reply and keeps the thread.</p>
          </div>
          <label className="row g8 sm" style={{ cursor: "pointer" }}>
            <input type="checkbox" checked={auto} disabled={busy === "auto"} onChange={(e) => void toggle(e.target.checked)} />
            AI answers new email
          </label>
        </div>

        {!threads.length && (
          <div className="card col g6" style={{ padding: 28 }}>
            <span className="sm w5">No customer email yet</span>
            <span className="sm i3">When a customer writes, it shows up here. With AI answers on, Kaviar replies and files the conversation.</span>
          </div>
        )}

        {!!threads.length && (
          <div style={{ display: "grid", gridTemplateColumns: "minmax(240px, 300px) minmax(0, 1fr)", gap: 16, alignItems: "start" }}>
            <div className="card col" style={{ overflow: "hidden" }}>
              {threads.map((t) => (
                <button key={t.id} type="button" onClick={() => { setOpenId(t.id); setDraft(""); setError(null); }} className="col g2" style={{ padding: "12px 14px", textAlign: "left", borderBottom: "1px solid var(--line)", background: t.id === open?.id ? "var(--tray)" : "transparent" }}>
                  <span className="row between g8"><span className="sm w5 ell">{t.name}</span><span className={`pill ${t.status === "open" ? "amber" : t.status === "answered" ? "green" : ""}`} style={{ height: 20 }}>{t.status}</span></span>
                  <span className="xs i3 ell">{t.subject}</span>
                </button>
              ))}
            </div>
            {open && (
              <div className="col g12">
                <div className="row between g8">
                  <div className="col g2" style={{ minWidth: 0 }}><span className="sm w5 ell">{open.subject}</span><span className="xs i3 ell">{open.name} · {open.email}</span></div>
                  {open.status !== "closed" && <button type="button" className="btn sm" onClick={() => void close()}>Close</button>}
                </div>
                <div className="card col g10" style={{ padding: 14 }}>
                  {open.messages.map((m) => (
                    <div key={m.id} className="col g2" style={{ padding: 10, borderRadius: 10, background: m.dir === "out" ? "var(--tray)" : "#fff", border: "1px solid var(--line)" }}>
                      <span className="xs i3">{m.by === "customer" ? open.name : m.by === "ai" ? "AI" : "Team"} · {when(m.at)}</span>
                      <p className="sm i1" style={{ margin: 0, whiteSpace: "pre-wrap" }}>{m.body}</p>
                    </div>
                  ))}
                </div>
                {open.status !== "closed" && (
                  <div className="col g8">
                    <textarea className="input" value={draft} onChange={(e) => setDraft(e.target.value)} rows={6} placeholder="The reply AI will send, or one you write." style={{ height: "auto", padding: 12, lineHeight: 1.5 }} />
                    <div className="row g8">
                      <button type="button" className="btn sm" disabled={busy != null} onClick={() => void write()}>{busy === "reply" ? "Writing…" : "AI reply"}</button>
                      <button type="button" className="btn dark sm" disabled={busy != null || !draft.trim()} onClick={() => void send()}>{busy === "send" ? "Sending…" : "Send"}</button>
                    </div>
                  </div>
                )}
                {error && <div className="notice red" role="alert">{error}</div>}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
