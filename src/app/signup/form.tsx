"use client";
import { useActionState } from "react";
import { signup, type SignupState } from "./actions";
import { Field, PasswordField, Problem, Submit, Swap } from "@/components/site/auth";

export function SignupForm({ code, invite, googleError, signIn }: { code: string; invite: { role: string; by: string | null }; googleError?: string; signIn: string }) {
  const [state, action, pending] = useActionState<SignupState, FormData>(signup, undefined);
  return (
    <form action={action} className="col g16">
      <input type="hidden" name="code" value={code} />
      <div className="col g4"><h1 className="h2">Join the Kaviar team</h1><span className="sm i3">{invite.by ? `Invited by ${invite.by}` : "You’re invited"}{invite.role === "owner" ? ", as an owner" : ""}</span></div>
      <Field label="Your name"><input name="name" autoComplete="name" defaultValue={state?.name} required autoFocus /></Field>
      <Field label="Work email"><input name="email" type="email" autoComplete="email" defaultValue={state?.email} placeholder="you@company.com" required /></Field>
      <PasswordField lang="en" fresh />
      <Problem lang="en" text={state?.error ?? googleError} at={state?.at ?? "google"} />
      <Submit busy={pending} label="Create account" doing="Creating your account" />
      <a className="btn lg" href={`/api/auth/oauth/google?from=signup&code=${encodeURIComponent(code)}`}>Continue with Google</a>
      <Swap ask="Have an account?" href={signIn}>Sign in</Swap>
    </form>
  );
}
