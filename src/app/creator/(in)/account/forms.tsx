"use client";
import { useActionState } from "react";
import { changePassword, saveProfile, type CreatorState } from "../../actions";

const Note = ({ s }: { s: CreatorState }) => (s?.error ? <div key={s.at} className="notice red" role="alert">{s.error}</div> : s?.ok ? <span key={s.at} className="sm" style={{ color: "var(--green)" }}>{s.ok}</span> : null);

export function AccountForms({ name, email, address, hasPassword }: { name: string; email: string; address: string; hasPassword: boolean }) {
  const [p, save, saving] = useActionState<CreatorState, FormData>(saveProfile, undefined);
  const [w, change, changing] = useActionState<CreatorState, FormData>(changePassword, undefined);
  return (
    <>
      <form action={save} className="cr-card cr-sec">
        <h2>You</h2>
        <div className="row g10" style={{ flexWrap: "wrap" }}>
          <label className="col g6 fill" style={{ minWidth: 200 }}><span className="label">Name</span><div className="input"><input name="name" defaultValue={name} required maxLength={80} /></div></label>
          <label className="col g6 fill" style={{ minWidth: 200 }}><span className="label">Email</span><div className="input"><input value={email} readOnly aria-readonly style={{ color: "var(--ink-3)" }} /></div></label>
        </div>
        <label className="col g6"><span className="label">Shipping address</span><textarea name="address" className="input" rows={3} defaultValue={address} maxLength={400} placeholder="Where products are sent" style={{ height: "auto", padding: "8px 10px", resize: "vertical", lineHeight: "20px" }} /></label>
        <div className="row g10"><button className="btn dark" disabled={saving}>{saving ? "Saving…" : "Save"}</button><Note s={p} /></div>
      </form>
      <form action={change} className="cr-card cr-sec" key={w?.ok ? w.at : "pw"}>
        <h2>Password</h2>
        <div className="row g10" style={{ flexWrap: "wrap" }}>
          {hasPassword && <label className="col g6 fill" style={{ minWidth: 200 }}><span className="label">Current</span><div className="input"><input name="current" type="password" autoComplete="current-password" required /></div></label>}
          <label className="col g6 fill" style={{ minWidth: 200 }}><span className="label">New · 10 characters or more</span><div className="input"><input name="next" type="password" autoComplete="new-password" required minLength={10} /></div></label>
        </div>
        <div className="row g10"><button className="btn" disabled={changing}>{changing ? "Saving…" : hasPassword ? "Change password" : "Set a password"}</button><Note s={w} /></div>
      </form>
    </>
  );
}
