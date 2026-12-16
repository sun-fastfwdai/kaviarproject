"use client";
import { useActionState, useState } from "react";
import { login, type FormState } from "./actions";
import { Field, PasswordField, Problem, Submit } from "@/components/site/auth";

/** The team's sign-in, and nothing else: accounts come from an invite link, never from this page. */
export function LoginForm({ googleError }: { googleError?: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(login, undefined), [caps, setCaps] = useState(false);
  return (
    <form action={action} className="col g16">
      <h1 className="h2">Sign in</h1>
      <Field label="Email"><input name="email" type="email" autoComplete="email" defaultValue={state?.email} placeholder="you@kaviar.ai" required autoFocus /></Field>
      <PasswordField lang="en" onKeyUp={(e) => setCaps(e.getModifierState("CapsLock"))} label={<span className="row between"><span className="label">Password</span><span className="sm i3">{caps ? "Caps Lock is on" : "Forgot it? Ask an owner."}</span></span>} />
      <Problem lang="en" text={state?.error ?? googleError} at={state?.at ?? "google"} />
      <Submit busy={pending} label="Sign in" doing="Signing in" />
      <a className="btn lg" href="/api/auth/oauth/google?from=login">Continue with Google</a>
    </form>
  );
}
