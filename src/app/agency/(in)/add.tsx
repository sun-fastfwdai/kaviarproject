"use client";
import { useState, useTransition } from "react";
import { Icon } from "@/components/icon";
import { Modal } from "@/components/modal";
import { addClient } from "../actions";

/** Add a client brand: its name and website. It opens on its setup steps. */
export function AddClient({ first }: { first?: boolean }) {
  const [open, setOpen] = useState(false), [v, setV] = useState({ brand: "", website: "" }), [err, setErr] = useState<string | null>(null), [busy, start] = useTransition();
  const save = () => start(async () => { setErr(null); const r = await addClient(v); if (r?.error) setErr(r.error); });
  return (
    <>
      <button type="button" className={`btn ${first ? "dark lg" : "dark"}`} onClick={() => { setErr(null); setOpen(true); }}><Icon name="plus" size={13} color="#fff" />Add client</button>
      {open && (
        <Modal icon={<Icon name="squares" size={16} />} title="Add client" onClose={() => setOpen(false)} width={460}
          footer={<><button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button><button type="button" className="btn dark" disabled={busy || !v.brand.trim()} onClick={save}>{busy ? "Adding…" : "Add client"}</button></>}>
          <form className="col g12" onSubmit={(e) => { e.preventDefault(); if (v.brand.trim()) save(); }}>
            <label className="col g6"><span className="label">Brand name</span><div className="input"><input value={v.brand} onChange={(e) => setV({ ...v, brand: e.target.value })} maxLength={60} autoFocus /></div></label>
            <label className="col g6"><span className="label">Website</span><div className="input"><Icon name="globe" size={14} color="#8B8883" /><input value={v.website} onChange={(e) => setV({ ...v, website: e.target.value })} placeholder="brand.com" maxLength={200} /></div></label>
            {err && <div className="notice red" role="alert">{err}</div>}
            <button type="submit" hidden />
          </form>
        </Modal>)}
    </>
  );
}
