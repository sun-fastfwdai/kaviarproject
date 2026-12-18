"use client";
import { useActionState, useState, useTransition } from "react";
import Link from "next/link";
import { addInvitedBrand, joinAgency, type AgencyState } from "../actions";
import { AUTH } from "@/components/site/auth-copy";
import { Field, PasswordField, Problem, Submit, Swap, Trap } from "@/components/site/auth";
import type { Lang } from "@/components/site/copy";

/** A new agency account. From an invite link it also brings that brand. */
export function AgencyJoinForm({ lang, code, brand }: { lang: Lang; code: string | null; brand: string | null }) {
  const [state, action, pending] = useActionState<AgencyState, FormData>(joinAgency, undefined), t = AUTH[lang];
  if (state?.ok) return <div className="col g8"><h1 className="h2">{t.held}</h1><p className="sm i2">{t.heldText}</p></div>;
  return (
    <form action={action} className="col g16">
      {code && <input type="hidden" name="code" value={code} />}
      <Trap />
      <div className="col g4"><h1 className="h2">{t.agencyJoin}</h1>{brand && <span className="sm i3">{brand}</span>}</div>
      <Field label={t.name}><input name="name" autoComplete="name" defaultValue={state?.name} required autoFocus /></Field>
      <Field label={t.workEmail}><input name="email" type="email" autoComplete="email" defaultValue={state?.email} placeholder="you@agency.com" required /></Field>
      <PasswordField lang={lang} fresh />
      <Problem lang={lang} text={state?.error} at={state?.at} />
      <Submit busy={pending} label={t.create} doing={t.creating} />
      <Swap ask={t.haveOne} href="/agency/login">{t.signIn}</Swap>
    </form>
  );
}

/** An agency that is already signed in: one press adds the brand the link was made for. */
export function AddBrand({ lang, code, brand }: { lang: Lang; code: string; brand: string }) {
  const [pending, start] = useTransition(), [err, setErr] = useState<string | null>(null), t = AUTH[lang];
  return (
    <div className="col g16">
      <h1 className="h2">{t.add} {brand}</h1>
      <Problem lang={lang} text={err ?? undefined} />
      <button type="button" className="btn dark lg" disabled={pending} onClick={() => start(async () => { const r = await addInvitedBrand(code); if (r?.error) setErr(r.error); })}>{pending ? t.adding : t.addBrand}</button>
      <Link href="/agency" className="btn lg">{t.later}</Link>
    </div>
  );
}
