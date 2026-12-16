"use client";
import { useActionState } from "react";
import Link from "next/link";
import { agencyLogin, type AgencyState } from "../actions";
import { AUTH } from "@/components/site/auth-copy";
import { Field, PasswordField, Problem, Submit, Swap } from "@/components/site/auth";
import type { Lang } from "@/components/site/copy";

export function AgencyLoginForm({ lang, googleError }: { lang: Lang; googleError?: string }) {
  const [state, action, pending] = useActionState<AgencyState, FormData>(agencyLogin, undefined), t = AUTH[lang];
  return (
    <form action={action} className="col g16">
      <h1 className="h2">{t.signIn}</h1>
      <Field label={t.email}><input name="email" type="email" autoComplete="email" defaultValue={state?.email} placeholder="you@agency.com" required autoFocus /></Field>
      <PasswordField lang={lang} />
      <Problem lang={lang} text={state?.error ?? googleError} at={state?.at ?? "google"}>{state?.other === "brand" && <Link className="lnk w5" href="/portal/login">{t.brandDoor}</Link>}</Problem>
      <Submit busy={pending} label={t.signIn} doing={t.signingIn} />
      <a className="btn lg" href="/api/auth/oauth/google?from=agency">{t.google}</a>
      <Swap ask={t.newHere} href="/agency/join">{t.create}</Swap>
    </form>
  );
}
