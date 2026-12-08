"use client";
import { useActionState, useState } from "react";
import Link from "next/link";
import { joinPortal, type PortalState } from "../actions";
import { Icon } from "@/components/icon";

/** A new brand (brand name and website first), or joining a brand Kaviar already has. */
export function JoinForm({ code, brand }: { code: string | null; brand: string | null }) {
  const [state, action, pending] = useActionState<PortalState, FormData>(joinPortal, undefined);
  const [show, setShow] = useState(false);
  const field = (label: string, input: React.ReactNode) => <label className="col g6"><span className="label">{label}</span>{input}</label>;
  return (
    <form action={action} className="col g16">
      {code && <input type="hidden" name="code" value={code} />}
      <div className="pt-trap" aria-hidden><input name="company_site" tabIndex={-1} autoComplete="off" /></div>
      <h1 className="h2">{brand ? `Join ${brand}` : "Create your brand account"}</h1>
      {!brand && <>
        {field("Brand name", <div className="input"><input name="brand" defaultValue={state?.brand} required autoFocus /></div>)}
        {field("Website · optional", <div className="input"><Icon name="globe" size={14} color="#8B8883" /><input name="website" defaultValue={state?.website} placeholder="brand.com" /></div>)}
      </>}
      {field("Your name", <div className="input"><input name="name" autoComplete="name" defaultValue={state?.name} required autoFocus={Boolean(brand)} /></div>)}
      {field("Work email", <div className="input"><input name="email" type="email" autoComplete="email" defaultValue={state?.email} placeholder="you@brand.com" required /></div>)}
      {field("Password", <div className="input">
        <input name="password" type={show ? "text" : "password"} autoComplete="new-password" minLength={10} required placeholder="At least 10 characters" />
        <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"}><Icon name="eye" size={15} /></button>
      </div>)}
      {state?.error && <div key={state.at} className="notice red" role="alert">{state.error}</div>}
      <button className="btn dark lg" disabled={pending}>{pending ? "Creating your account…" : "Create account"}</button>
      <div className="hr" />
      <p className="sm i3" style={{ textAlign: "center" }}>Have an account? <Link className="lnk i1 w5" href="/portal/login">Sign in</Link></p>
    </form>
  );
}
