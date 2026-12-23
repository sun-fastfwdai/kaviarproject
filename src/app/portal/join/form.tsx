"use client";
import { useActionState } from "react";
import { joinPortal, type PortalState } from "../actions";
import { AUTH } from "@/components/site/auth-copy";
import { Field, PasswordField, Problem, Submit, Swap, Trap } from "@/components/site/auth";
import type { Lang } from "@/components/site/copy";

/** A new brand (brand name and website first), or joining a brand Kaviar already has. */
export function JoinForm({ lang, code, brand, store }: { lang: Lang; code: string | null; brand: string | null; store?: boolean }) {
  const [state, action, pending] = useActionState<PortalState, FormData>(joinPortal, undefined), t = AUTH[lang];
  if (state?.ok) return <div className="col g8"><h1 className="h2">{t.held}</h1><p className="sm i2">{t.heldText}</p></div>;
  return (
    <form action={action} className="col g16">
      {code && <input type="hidden" name="code" value={code} />}
      <Trap />
      <h1 className="h2">{brand ? `${t.join} ${brand}` : t.brandJoin}</h1>
      {store && <p className="sm i2">{t.storeJoin}</p>}
      {!brand && <div className="v2-two">
        <Field label={t.brandName}><input name="brand" defaultValue={state?.brand} autoComplete="organization" required autoFocus /></Field>
        <Field label={`${t.website} · ${t.optional}`}><input name="website" defaultValue={state?.website} placeholder="brand.com" autoComplete="url" /></Field>
      </div>}
      <Field label={t.name}><input name="name" autoComplete="name" defaultValue={state?.name} required autoFocus={Boolean(brand)} /></Field>
      <Field label={t.workEmail}><input name="email" type="email" autoComplete="email" defaultValue={state?.email} placeholder="you@brand.com" required /></Field>
      <PasswordField lang={lang} fresh />
      <Problem lang={lang} text={state?.error} at={state?.at} />
      <Submit busy={pending} label={t.create} doing={t.creating} />
      <Swap ask={t.haveOne} href="/portal/login">{t.signIn}</Swap>
    </form>
  );
}
