"use client";
import { useActionState, useState } from "react";
import { creatorLogin, type CreatorState } from "../actions";
import { Icon } from "@/components/icon";

export function CreatorLoginForm() {
  const [state, action, pending] = useActionState<CreatorState, FormData>(creatorLogin, undefined);
  const [show, setShow] = useState(false);
  return (
    <form action={action} className="col g16">
      <h1 className="h2">Sign in</h1>
      <label className="col g6">
        <span className="label">Email</span>
        <div className="input"><input name="email" type="email" autoComplete="email" defaultValue={state?.email} placeholder="you@email.com" required autoFocus /></div>
      </label>
      <label className="col g6">
        <span className="label">Password</span>
        <div className="input">
          <input name="password" type={show ? "text" : "password"} autoComplete="current-password" required />
          <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"}><Icon name="eye" size={15} /></button>
        </div>
      </label>
      {state?.error && <div key={state.at} className="notice red" role="alert">{state.error}</div>}
      <button className="btn dark lg" disabled={pending}>{pending ? "Signing in…" : "Sign in"}</button>
      <p className="xs i3" style={{ textAlign: "center" }}>Your sign-in is in the email with your brief.</p>
    </form>
  );
}
