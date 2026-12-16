"use client";
import { useActionState, useState } from "react";
import Link from "next/link";
import { portalLogin, type PortalState } from "../actions";
import { Icon } from "@/components/icon";

export function PortalLoginForm({ googleError }: { googleError?: string }) {
  const [state, action, pending] = useActionState<PortalState, FormData>(portalLogin, undefined);
  const [show, setShow] = useState(false);
  return (
    <form action={action} className="col g16">
      <h1 className="h2">Sign in</h1>
      <label className="col g6">
        <span className="label">Email</span>
        <div className="input"><input name="email" type="email" autoComplete="email" defaultValue={state?.email} placeholder="you@brand.com" required autoFocus /></div>
      </label>
      <label className="col g6">
        <span className="label">Password</span>
        <div className="input">
          <input name="password" type={show ? "text" : "password"} autoComplete="current-password" required />
          <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"}><Icon name="eye" size={15} /></button>
        </div>
      </label>
      {(googleError || state?.error) && <div key={state?.at ?? "google"} className="notice red" role="alert"><span className="fill">{googleError || state?.error}</span>{state?.other === "agency" && <Link className="lnk w5" href="/agency/login">Agency sign-in</Link>}</div>}
      <a className="btn lg" href="/api/auth/oauth/google?from=portal">Continue with Google</a>
      <button className="btn dark lg" disabled={pending}>{pending ? "Signing in…" : "Sign in"}</button>
      <div className="hr" />
      <p className="sm i3" style={{ textAlign: "center" }}>New brand? <Link className="lnk i1 w5" href="/portal/join">Create account</Link></p>
    </form>
  );
}
