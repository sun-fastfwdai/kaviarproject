"use client";
import { useState, useTransition } from "react";
import { approveDraftAction, markDeliveredAction, markPaidAction, savePostAction, saveTrackingAction } from "../actions";

function useRun(act: () => Promise<{ ok: true } | { error: string }>) {
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();
  const run = () => {
    setError(null);
    start(async () => {
      const r = await act();
      if ("error" in r) setError(r.error);
      else setDone(true);
    });
  };
  return { error, done, pending, run };
}

export function ApproveButton({ slug, draftId }: { slug: string; draftId: string }) {
  const { error, done, pending, run } = useRun(() => approveDraftAction(slug, draftId));
  if (done) return <span className="xs i2">Queued to send</span>;
  return (
    <span className="col g4" style={{ alignItems: "flex-end" }}>
      <button type="button" className="btn sm" disabled={pending} onClick={run}>{pending ? "Approving…" : "Approve"}</button>
      {error && <span className="xs" style={{ color: "var(--red, #9b3a3a)" }}>{error}</span>}
    </span>
  );
}

/** Tracking, delivery, the live post, and payment. Each write is the row the board reads. */
export function OpsForms({ slug, personId, action, funnel }: { slug: string; personId: string; action: string | null; funnel: string }) {
  const [carrier, setCarrier] = useState("");
  const [tracking, setTracking] = useState("");
  const [url, setUrl] = useState("");
  const ship = useRun(() => saveTrackingAction(slug, personId, carrier, tracking));
  const delivered = useRun(() => markDeliveredAction(slug, personId));
  const post = useRun(() => savePostAction(slug, personId, url));
  const paid = useRun(() => markPaidAction(slug, personId));
  if (action === "ship") {
    return (
      <form className="col g8" onSubmit={(e) => { e.preventDefault(); ship.run(); }}>
        <span className="row g8">
          <label className="col g6 fill"><span className="label">Carrier</span><div className="input"><input value={carrier} onChange={(e) => setCarrier(e.target.value)} placeholder="UPS" maxLength={40} /></div></label>
          <label className="col g6 fill"><span className="label">Tracking</span><div className="input"><input value={tracking} onChange={(e) => setTracking(e.target.value)} placeholder="1Z…" maxLength={80} required /></div></label>
        </span>
        {ship.error && <span className="sm" style={{ color: "var(--red, #9b3a3a)" }}>{ship.error}</span>}
        {ship.done ? <span className="sm i2">Tracking saved. The shipping email is waiting for approval.</span> : <button className="btn sm" type="submit" disabled={ship.pending} style={{ alignSelf: "flex-start" }}>{ship.pending ? "Saving…" : "Save tracking"}</button>}
      </form>
    );
  }
  if (action === "confirm_post") {
    return (
      <form className="col g8" onSubmit={(e) => { e.preventDefault(); post.run(); }}>
        <label className="col g6"><span className="label">Live post</span><div className="input"><input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" required /></div></label>
        {post.error && <span className="sm" style={{ color: "var(--red, #9b3a3a)" }}>{post.error}</span>}
        {post.done ? <span className="sm i2">Post saved.</span> : <button className="btn sm" type="submit" disabled={post.pending} style={{ alignSelf: "flex-start" }}>{post.pending ? "Saving…" : "Save post"}</button>}
      </form>
    );
  }
  if (action === "approve_payment") {
    return (
      <span className="col g4">
        {paid.done ? <span className="sm i2">Marked paid.</span> : <button type="button" className="btn sm" disabled={paid.pending} onClick={paid.run} style={{ alignSelf: "flex-start" }}>{paid.pending ? "Saving…" : "Mark paid"}</button>}
        {paid.error && <span className="sm" style={{ color: "var(--red, #9b3a3a)" }}>{paid.error}</span>}
      </span>
    );
  }
  if (funnel !== "shipped") return null;
  return (
    <span className="col g4">
      {delivered.done ? <span className="sm i2">Marked delivered.</span> : <button type="button" className="btn sm" disabled={delivered.pending} onClick={delivered.run} style={{ alignSelf: "flex-start" }}>Mark delivered</button>}
      {delivered.error && <span className="sm" style={{ color: "var(--red, #9b3a3a)" }}>{delivered.error}</span>}
    </span>
  );
}
