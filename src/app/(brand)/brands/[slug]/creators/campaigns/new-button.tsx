"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { startCampaignAction } from "../actions";

/** Asks for a name, creates the campaign, and opens it. The name can be changed inside. */
export function NewCampaignButton({ slug, label, dark = true, small = false }: { slug: string; label: string; dark?: boolean; small?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const create = () => start(async () => {
    setErr(null);
    const r = await startCampaignAction(slug, name);
    if ("error" in r) { setErr(r.error); return; }
    setOpen(false);
    setName("");
    router.push(`/brands/${slug}/creators/campaigns/${r.id}?tab=overview`);
  });
  if (!open) {
    return (
      <button type="button" className={`btn${dark ? " dark" : ""}${small ? " sm" : ""}`} onClick={() => { setErr(null); setOpen(true); }}>
        {label}{!small && <Icon name="arrow-r" size={12} color={dark ? "#fff" : undefined} />}
      </button>
    );
  }
  return (
    <form className="row g8" onSubmit={(e) => { e.preventDefault(); create(); }}>
      <label className="input sm" style={{ width: 220 }}><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Campaign name" aria-label="Campaign name" autoFocus maxLength={80} /></label>
      <button type="submit" className={`btn${dark ? " dark" : ""}${small ? " sm" : ""}`} disabled={busy || !name.trim()}>{busy ? "Creating…" : "Create"}</button>
      <button type="button" className="btn quiet sm" onClick={() => { setOpen(false); setErr(null); }}>Cancel</button>
      {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
    </form>
  );
}
