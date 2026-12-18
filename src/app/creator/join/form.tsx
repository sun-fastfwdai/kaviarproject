"use client";
import { useActionState } from "react";
import { joinCreator, type CreatorJoin } from "../actions";
import { AUTH } from "@/components/site/auth-copy";
import { Field, PasswordField, Problem, Submit, Swap, Trap } from "@/components/site/auth";
import type { Lang } from "@/components/site/copy";

export function CreatorJoinForm({ lang, googleError, wait }: { lang: Lang; googleError?: string; wait?: boolean }) {
  const [state, action, pending] = useActionState<CreatorJoin, FormData>(joinCreator, undefined), t = AUTH[lang];
  if (wait || state?.ok) return <div className="col g8"><h1 className="h2">{t.held}</h1><p className="sm i2">{t.heldText}</p></div>;
  return (
    <form action={action} className="col g16">
      <Trap />
      <h1 className="h2">{t.creatorJoin}</h1>
      <Field label={t.name}><input name="name" autoComplete="name" defaultValue={state?.name} required autoFocus /></Field>
      <div className="v2-two">
        <Field label="Instagram"><input name="instagram" defaultValue={state?.instagram} placeholder="@" autoCapitalize="none" /></Field>
        <Field label="TikTok"><input name="tiktok" defaultValue={state?.tiktok} placeholder="@" autoCapitalize="none" /></Field>
      </div>
      <Field label={t.email}><input name="email" type="email" autoComplete="email" defaultValue={state?.email} placeholder="you@email.com" required /></Field>
      <label className="col g6">
        <span className="label">{t.apply.address}</span>
        <textarea name="address" className="input" rows={3} required maxLength={400} autoComplete="street-address" defaultValue={state?.address} placeholder={t.addressHint} />
      </label>
      <PasswordField lang={lang} fresh />
      <Problem lang={lang} text={state?.error ?? googleError} at={state?.at ?? "google"} />
      <Submit busy={pending} label={t.joinFree} doing={t.creating} />
      <a className="btn lg" href="/api/auth/oauth/google?from=creator-join">{t.google}</a>
      <Swap ask={t.haveOne} href="/creator/login">{t.signIn}</Swap>
    </form>
  );
}
