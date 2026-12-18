"use client";
import { useLayoutEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveCampaignAgreementsAction } from "../actions";
import { defaultAgreement, type BriefOffer } from "@/lib/creators/default-brief";
import type { CampaignAgreement } from "@/lib/creators/types";

/** Usage rights a creator reads in full before the campaign opens. The words are the collaboration terms. */
export function CampaignAgreements({ slug, id, items, agreed, people, brand, offer }: {
  slug: string; id: string; items: CampaignAgreement[]; agreed: number; people: number;
  brand?: string; offer?: BriefOffer;
}) {
  const router = useRouter();
  const [row, setRow] = useState<CampaignAgreement>(() => {
    const first = items[0];
    if (first) return { id: first.id, title: first.title, body: first.body };
    const starter = defaultAgreement({ brand: brand ?? "", offer: offer ?? "" });
    return { id: crypto.randomUUID(), title: starter.title, body: starter.body };
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const save = () => start(async () => {
    setErr(null);
    const r = await saveCampaignAgreementsAction(slug, id, [{ id: row.id, title: "Usage rights", body: row.body.trim() }], null);
    if (r.error) setErr(r.error);
    else router.refresh();
  });
  return (
    <div className="card col g12" style={{ padding: 16, maxWidth: 720 }}>
      <div className="row between g12" style={{ flexWrap: "wrap" }}>
        <span className="sm w5">Usage rights</span>
        {!!items.length && <span className="xs i3 tnum">{agreed} of {people} agreed</span>}
      </div>
      <span className="xs i3">A creator agrees to these before the campaign opens. Shipping starts after they agree.</span>
      <FullText value={row.body} onChange={(body) => setRow({ ...row, body })} />
      {err && <div className="notice red" role="alert">{err}</div>}
      <div className="row g8">
        <button type="button" className="btn" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save usage rights"}</button>
      </div>
    </div>
  );
}

function FullText({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      value={value}
      aria-label="Usage rights"
      onChange={(e) => onChange(e.target.value)}
      style={{ width: "100%", boxSizing: "border-box", overflow: "hidden", resize: "none", padding: "12px 14px", borderRadius: 8, border: "1px solid var(--line-2)", background: "var(--sheet)", font: "inherit", fontSize: 13, lineHeight: "22px", whiteSpace: "pre-wrap" }}
    />
  );
}
