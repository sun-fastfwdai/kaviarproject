"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { Modal } from "@/components/modal";
import { startDropshipApplication } from "@/app/portal/[slug]/actions";
import type { RetailApplyMode } from "@/lib/portal/retail-gate";

/** Apply on the desk. First click asks to start the application; later visits continue it. */
export function ApplyToRetailers({ slug, mode, applyHref, compact, retailer }: { slug: string; mode: RetailApplyMode; applyHref: string; compact?: boolean; retailer?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const go = () => start(async () => {
    setErr(null);
    const r = await startDropshipApplication(slug);
    if (r.error) { setErr(r.error); return; }
    setOpen(false);
    router.push(applyHref);
    router.refresh();
  });
  if (mode === "continue") {
    return <button type="button" className={compact ? "btn sm" : "btn dark"} onClick={() => router.push(applyHref)}>Continue application</button>;
  }
  const title = retailer ? `Apply to ${retailer}` : "Apply to retailers";
  return (
    <>
      <button type="button" className={compact ? "btn sm dark" : "btn dark"} onClick={() => setOpen(true)}>{retailer ? "Apply" : "Apply to retailers"}</button>
      {open && (
        <Modal icon={<Icon name="store" size={18} />} title={title} sub="Kaviar needs a few things before it can send applications." onClose={() => setOpen(false)}
          footer={<>
            <button type="button" className="btn" onClick={() => setOpen(false)}>Keep looking</button>
            <button type="button" className="btn dark" disabled={busy} onClick={go}>{busy ? "Starting…" : "Start application"}</button>
          </>}>
          <p className="sm i2" style={{ margin: 0 }}>{retailer ? `To apply to ${retailer}, Kaviar needs your brand profile and linesheet. You can keep exploring this workspace, and come back to the application any time.` : "To apply to retailers, Kaviar needs your brand profile and linesheet. You can keep exploring this workspace, and come back to the application any time."}</p>
          {err && <div className="notice red" style={{ marginTop: 12 }}>{err}</div>}
        </Modal>
      )}
    </>
  );
}
