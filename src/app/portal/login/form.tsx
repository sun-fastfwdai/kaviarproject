"use client";
import { useActionState } from "react";
import Link from "next/link";
import { portalLogin, type PortalState } from "../actions";
import { AUTH } from "@/components/site/auth-copy";
import { Field, PasswordField, Problem, Submit, Swap } from "@/components/site/auth";
import type { Lang } from "@/components/site/copy";

export function PortalLoginForm({ lang, googleError }: { lang: Lang; googleError?: string }) {
  const [state, action, pending] = useActionState<PortalState, FormData>(portalLogin, undefined), t = AUTH[lang];
  return (
    <form action={action} className="col g16">
      <h1 className="h2">{t.signIn}</h1>
      <Field label={t.email}><input name="email" type="email" autoComplete="email" defaultValue={state?.email} placeholder="you@brand.com" required autoFocus /></Field>
      <PasswordField lang={lang} />
      <Problem lang={lang} text={state?.error ?? googleError} at={state?.at ?? "google"}>{state?.other === "agency" && <Link className="lnk w5" href="/agency/login">{t.agencyDoor}</Link>}</Problem>
      <Submit busy={pending} label={t.signIn} doing={t.signingIn} />
      <a className="btn lg" href="/api/auth/oauth/google?from=portal">{t.google}</a>
      <Swap ask={t.newHere} href="/portal/join">{t.create}</Swap>
    </form>
  );
}
