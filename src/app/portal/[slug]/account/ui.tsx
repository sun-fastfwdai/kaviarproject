"use client";
import { useActionState, useState } from "react";
import { changePassword, type TeamState } from "@/app/(workspace)/team/actions";
import { Modal } from "@/components/modal";
import { Icon } from "@/components/icon";

function PasswordModal({ onClose }: { onClose: () => void }) {
  const [state, action, pending] = useActionState<TeamState, FormData>(changePassword, undefined);
  return (
    <Modal icon={<Icon name="key" size={17} />} title="Change your password" sub="Other devices are signed out" onClose={onClose}
      footer={state?.ok ? <><span className="fill" /><button className="btn dark" onClick={onClose}>Done</button></> :
        <><span className="fill" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button form="pw" className="btn dark" disabled={pending}>{pending ? "Saving…" : "Save password"}</button></>}>
      {state?.ok ? <div className="notice green">{state.ok}</div> : (
        <form id="pw" action={action} className="col g14">
          <label className="col g6"><span className="label">Current password</span><div className="input"><input name="current" type="password" autoComplete="current-password" required autoFocus /></div></label>
          <label className="col g6"><span className="label">New password</span><div className="input"><input name="next" type="password" autoComplete="new-password" minLength={10} required placeholder="At least 10 characters" /></div></label>
          {state?.error && <div key={state.at} className="notice red" role="alert">{state.error}</div>}
        </form>
      )}
    </Modal>
  );
}

export function PasswordButton() {
  const [open, setOpen] = useState(false);
  return <>
    <button className="btn sm" onClick={() => setOpen(true)}><Icon name="key" size={14} />Password</button>
    {open && <PasswordModal onClose={() => setOpen(false)} />}
  </>;
}
