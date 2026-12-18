"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { deleteCampaignAction } from "../actions";

/** Asks for the campaign's name, then deletes it. The button stays off until the name matches. */
export function DeleteCampaign({ slug, id, name, people }: { slug: string; id: string; name: string; people: number }) {
  const router = useRouter();
  const [ask, setAsk] = useState(false);
  const [typed, setTyped] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const ready = typed.trim() === name.trim();
  const close = () => { setAsk(false); setTyped(""); setErr(null); };
  const remove = () => {
    if (!ready) return;
    start(async () => {
      setErr(null);
      const r = await deleteCampaignAction(slug, id, typed.trim());
      if (r.error) { setErr(r.error); return; }
      close();
      router.refresh();
    });
  };
  if (!ask) return <button type="button" className="btn quiet sm" onClick={() => setAsk(true)}>Delete</button>;
  return (
    <span className="col g6" style={{ alignItems: "flex-end", width: 240 }}>
      <span className="xs i2" style={{ textAlign: "right" }}>Type “{name}” to delete it.{people ? ` ${people} ${people === 1 ? "creator comes" : "creators come"} off it.` : ""} This can’t be undone.</span>
      <input value={typed} autoFocus maxLength={80} placeholder="Campaign name" aria-label={`Type ${name} to delete`}
        onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") remove(); }}
        style={{ width: "100%", height: 28, border: "1px solid var(--line)", borderRadius: 8, padding: "0 8px", background: "transparent", font: "inherit", fontSize: 12, color: "inherit" }} />
      <span className="row g6">
        <button type="button" className="btn sm" disabled={!ready || busy} onClick={remove}>{busy ? "Deleting…" : "Delete"}</button>
        <button type="button" className="btn quiet sm" disabled={busy} onClick={close}>Keep</button>
      </span>
      {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
    </span>
  );
}
