"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveMailLimits } from "../actions";

export function MailLimitsForm(p: { slug: string; daily: number; burst: number; every: number }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  return (
    <form
      className="card col g16"
      style={{ padding: 16 }}
      onChange={() => setSaved(false)}
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        setError(null);
        setSaved(false);
        start(async () => {
          try {
            const result = await saveMailLimits(form);
            if ("error" in result) setError(result.error);
            else {
              setSaved(true);
              router.refresh();
            }
          } catch {
            setError("The pace could not be saved. Try again.");
          }
        });
      }}
    >
      <input type="hidden" name="slug" value={p.slug} />
      <span className="sm w5">How many to send</span>
      <div className="row g12" style={{ flexWrap: "wrap" }}>
        <label className="col g6">
          <span className="label">Per day</span>
          <div className="input" style={{ width: 120 }}><input name="daily" type="number" min={1} defaultValue={p.daily} required /></div>
        </label>
        <label className="col g6">
          <span className="label">Emails each window</span>
          <div className="input" style={{ width: 120 }}><input name="burst" type="number" min={1} max={50} defaultValue={p.burst} required /></div>
        </label>
        <label className="col g6">
          <span className="label">Minutes between</span>
          <div className="input" style={{ width: 120 }}><input name="every" type="number" min={1} max={60} defaultValue={p.every} required /></div>
        </label>
      </div>
      <span className="xs i3">First emails only. Replies don’t count toward the daily limit. {p.burst} every {p.every} min is the pace in use now.</span>
      {error && <span className="xs" style={{ color: "var(--amber)" }}>{error}</span>}
      {saved && !error && <span className="xs i3">Saved.</span>}
      <button type="submit" className="btn dark" style={{ alignSelf: "flex-start" }} disabled={pending}>{pending ? "Saving" : "Save"}</button>
    </form>
  );
}
