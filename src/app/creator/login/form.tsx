"use client";
import { useActionState, useState } from "react";
import { creatorLogin, requestCode, verifyCode, type CreatorState } from "../actions";
import { AUTH } from "@/components/site/auth-copy";
import { Field, PasswordField, Problem, Submit, Swap } from "@/components/site/auth";
import type { Lang } from "@/components/site/copy";

/**
 * Sign in with a code sent to the creator's email. The link in a brief email arrives with the email filled in. A password works for
 * anyone who has one. Each step is its own form (keyed), so a button pressed in one is never reused as the next one's submit.
 */
export function CreatorLoginForm({ lang, email: given, googleError }: { lang: Lang; email: string | null; googleError?: string }) {
  const [asked, ask, asking] = useActionState<CreatorState, FormData>(requestCode, undefined);
  const [checked, check, checking] = useActionState<CreatorState, FormData>(verifyCode, undefined);
  const [logged, login, logging] = useActionState<CreatorState, FormData>(creatorLogin, undefined);
  const [mode, setMode] = useState<"code" | "password">("code");
  const [left, setLeft] = useState<number | null>(null); // the code step they stepped back from, to ask for a new code
  const t = AUTH[lang], email = asked?.email ?? checked?.email ?? logged?.email ?? given ?? "";
  const entering = asked?.step === "code" && asked.at !== left;
  const google = <a className="btn lg" href="/api/auth/oauth/google?from=creator">{t.google}</a>;
  const foot = <>{google}<button type="button" className="sm i2 v2-quiet" onClick={() => setMode(mode === "code" ? "password" : "code")}>{mode === "code" ? t.usePassword : t.codeAsk}</button><Swap ask={t.newHere} href="/creator/join">{t.joinFree}</Swap></>;

  if (mode === "password") return (
    <form key="password" action={login} className="col g16">
      <h1 className="h2">{t.signIn}</h1>
      <Field label={t.email}><input name="email" type="email" autoComplete="email" defaultValue={email} placeholder="you@email.com" required /></Field>
      <PasswordField lang={lang} autoFocus />
      <Problem lang={lang} text={logged?.error} at={logged?.at} />
      <Submit busy={logging} label={t.signIn} doing={t.signingIn} />
      {foot}
    </form>);

  if (entering) return (
    <form key="code" action={check} className="col g16">
      <div className="col g4"><h1 className="h2">{t.codeTitle}</h1><span className="sm i3 ell">{t.sentTo} {email}</span></div>
      <input type="hidden" name="email" value={email} />
      <Field label={t.code}><input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]*" maxLength={7} placeholder="000000" required autoFocus style={{ letterSpacing: 6, fontSize: 20, fontVariantNumeric: "tabular-nums" }} /></Field>
      <Problem lang={lang} text={checked?.error} at={checked?.at} />
      <Submit busy={checking} label={t.signIn} doing={t.signingIn} />
      <button type="button" className="btn lg" onClick={() => setLeft(asked?.at ?? null)}>{t.codeAgain}</button>
    </form>);

  return (
    <form key="email" action={ask} className="col g16">
      <h1 className="h2">{t.signIn}</h1>
      <Field label={t.email}><input name="email" type="email" autoComplete="email" defaultValue={email} placeholder="you@email.com" required autoFocus={!email} /></Field>
      <Problem lang={lang} text={asked?.error ?? googleError} at={asked?.at ?? "google"} />
      <Submit busy={asking} label={t.codeAsk} doing={t.sending} />
      {foot}
    </form>);
}
