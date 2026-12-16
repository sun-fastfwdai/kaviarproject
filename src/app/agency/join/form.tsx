"use client";
import { useActionState, useState, useTransition } from "react";
import Link from "next/link";
import { addInvitedBrand, joinAgency, type AgencyState } from "../actions";
import { Icon } from "@/components/icon";

/** A new agency account, from an invite link. */
export function AgencyJoinForm({ code, brand }: { code: string; brand: string | null }) {
  const [state, action, pending] = useActionState<AgencyState, FormData>(joinAgency, undefined);
  const [show, setShow] = useState(false);
  const field = (label: string, input: React.ReactNode) => <label className="col g6"><span className="label">{label}</span>{input}</label>;
  return (
    <form action={action} className="col g16">
      <input type="hidden" name="code" value={code} />
      <div className="pt-trap" aria-hidden><input name="company_site" tabIndex={-1} autoComplete="off" /></div>
      <div className="col g4"><h1 className="h2">Create your agency account</h1>{brand && <span className="sm i3">{brand}</span>}</div>
      {field("Your name", <div className="input"><input name="name" autoComplete="name" defaultValue={state?.name} required autoFocus /></div>)}
      {field("Work email", <div className="input"><input name="email" type="email" autoComplete="email" defaultValue={state?.email} placeholder="you@agency.com" required /></div>)}
      {field("Password", <div className="input">
        <input name="password" type={show ? "text" : "password"} autoComplete="new-password" minLength={10} required placeholder="At least 10 characters" />
        <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"}><Icon name="eye" size={15} /></button>
      </div>)}
      {state?.error && <div key={state.at} className="notice red" role="alert">{state.error}</div>}
      <button className="btn dark lg" disabled={pending}>{pending ? "Creating your account…" : "Create account"}</button>
      <div className="hr" />
      <p className="sm i3" style={{ textAlign: "center" }}>Have an account? <Link className="lnk i1 w5" href="/agency/login">Sign in</Link></p>
    </form>
  );
}

/** An agency that is already signed in: one press adds the brand the link was made for. */
export function AddBrand({ code, brand }: { code: string; brand: string }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="col g16">
      <div className="col g4"><h1 className="h2">Add {brand}</h1><span className="sm i3">It joins your brands</span></div>
      {err && <div className="notice red" role="alert">{err}</div>}
      <button type="button" className="btn dark lg" disabled={pending} onClick={() => start(async () => { const r = await addInvitedBrand(code); if (r?.error) setErr(r.error); })}>{pending ? "Adding…" : "Add brand"}</button>
      <Link href="/agency" className="btn lg">Not now</Link>
    </div>
  );
}
