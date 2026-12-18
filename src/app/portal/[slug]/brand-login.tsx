"use client";
import { useActionState, useState } from "react";
import { Icon } from "@/components/icon";
import { setBrandLogin, type PortalState } from "../actions";

/** Team-only: the username and password the brand uses at the brand portal. */
export function BrandLogin({ slug, email }: { slug: string; email: string | null }) {
  const [state, action, pending] = useActionState<PortalState, FormData>(setBrandLogin, undefined);
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [copied, setCopied] = useState(false);
  return (
    <form action={action} className="card col g12" style={{ padding: 16, maxWidth: 480 }}>
      <div className="col g4">
        <span className="h3">Brand login</span>
        <span className="sm i3">The brand signs in at the brand portal with this username and password.</span>
      </div>
      <input type="hidden" name="slug" value={slug} />
      <label className="col g6">
        <span className="label">Username</span>
        <div className="input"><input name="username" autoComplete="off" autoCapitalize="none" spellCheck={false} required defaultValue={state?.email ?? email ?? ""} placeholder="theraume" /></div>
      </label>
      <label className="col g6">
        <span className="label">Password</span>
        <div className="input">
          <input name="password" type={show ? "text" : "password"} autoComplete="new-password" required minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} placeholder={email ? "Set a new password" : "At least 10 characters"} />
          <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? "Hide password" : "Show password"} aria-pressed={show}><Icon name="eye" size={15} /></button>
          <button type="button" disabled={!password} onClick={async () => { await navigator.clipboard.writeText(password); setCopied(true); setTimeout(() => setCopied(false), 1600); }} aria-label="Copy password"><Icon name="copy" size={15} />{copied ? "Copied" : "Copy"}</button>
        </div>
      </label>
      {state?.error && <div className="notice red" role="alert">{state.error}</div>}
      {state?.ok && <div className="notice green" role="status">Saved. The brand can sign in with this username.</div>}
      <button className="btn dark" disabled={pending} style={{ alignSelf: "flex-start" }}>{pending ? "Saving…" : "Save login"}</button>
    </form>
  );
}
