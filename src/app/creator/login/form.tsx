"use client";
import { useActionState, useState } from "react";
import { creatorLogin, requestCode, verifyCode, type CreatorState } from "../actions";
import { Icon } from "@/components/icon";

/**
 * Sign in with a code sent to the creator's email. The link in a brief email arrives with the email filled in. A password still
 * works for anyone who was given one. Each step is its own form (keyed), so a button pressed in one is never reused as the next one's submit.
 */
export function CreatorLoginForm({ email: given }: { email: string | null }) {
  const [asked, ask, asking] = useActionState<CreatorState, FormData>(requestCode, undefined);
  const [checked, check, checking] = useActionState<CreatorState, FormData>(verifyCode, undefined);
  const [logged, login, logging] = useActionState<CreatorState, FormData>(creatorLogin, undefined);
  const [mode, setMode] = useState<"code" | "password">("code");
  const [left, setLeft] = useState<number | null>(null); // the code step they stepped back from, to ask for a new code
  const [show, setShow] = useState(false);
  const email = asked?.email ?? checked?.email ?? logged?.email ?? given ?? "";
  const entering = asked?.step === "code" && asked.at !== left;
  const swap = <button type="button" className="xs lnk i3" style={{ alignSelf: "center" }} onClick={() => setMode(mode === "code" ? "password" : "code")}>{mode === "code" ? "Use a password" : "Email me a code"}</button>;

  if (mode === "password") return (
    <form key="password" action={login} className="col g16">
      <h1 className="h2">Sign in</h1>
      <label className="col g6">
        <span className="label">Email</span>
        <div className="input"><input name="email" type="email" autoComplete="email" defaultValue={email} placeholder="you@email.com" required /></div>
      </label>
      <label className="col g6">
        <span className="label">Password</span>
        <div className="input">
          <input name="password" type={show ? "text" : "password"} autoComplete="current-password" required autoFocus />
          <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"}><Icon name="eye" size={15} /></button>
        </div>
      </label>
      {logged?.error && <div key={logged.at} className="notice red" role="alert">{logged.error}</div>}
      <button className="btn dark lg" disabled={logging}>{logging ? "Signing in…" : "Sign in"}</button>
      {swap}
    </form>);

  if (entering) return (
    <form key="code" action={check} className="col g16">
      <div className="col g4"><h1 className="h2">Enter your code</h1><span className="sm i3 ell">Sent to {email}</span></div>
      <input type="hidden" name="email" value={email} />
      <label className="col g6">
        <span className="label">6-digit code</span>
        <div className="input"><input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]*" maxLength={7} placeholder="000000" required autoFocus style={{ letterSpacing: 6, fontSize: 18, fontVariantNumeric: "tabular-nums" }} /></div>
      </label>
      {checked?.error && <div key={checked.at} className="notice red" role="alert">{checked.error}</div>}
      <button className="btn dark lg" disabled={checking}>{checking ? "Signing in…" : "Sign in"}</button>
      <button type="button" className="xs lnk i3" style={{ alignSelf: "center" }} onClick={() => setLeft(asked?.at ?? null)}>Send a new code</button>
    </form>);

  return (
    <form key="email" action={ask} className="col g16">
      <h1 className="h2">Sign in</h1>
      <label className="col g6">
        <span className="label">Email</span>
        <div className="input"><input name="email" type="email" autoComplete="email" defaultValue={email} placeholder="you@email.com" required autoFocus={!email} /></div>
      </label>
      {asked?.error && <div key={asked.at} className="notice red" role="alert">{asked.error}</div>}
      <button className="btn dark lg" disabled={asking}>{asking ? "Sending…" : "Email me a code"}</button>
      {swap}
    </form>);
}
