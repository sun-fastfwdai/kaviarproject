"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Icon } from "@/components/icon";
import { Stage, type Scene } from "./engine";
import { filming } from "./film";
import { shelf } from "./scenes";
import { authLine, type AuthWho, type Lang } from "./copy";
import { AUTH, said } from "./auth-copy";
import { Bits, PixelMark, Pix, RIGHT, ThemeCell, homeHref, keepLang, pageOf, useTheme } from "./chrome";

/** What is drawn beside the form: the same little story as on that visitor's own page. */
const SCENE: Record<AuthWho, () => Scene> = {
  brands: shelf,
  agencies: filming(3),
  creators: filming(0),
  all: shelf,
  team: shelf,
};

/** The frame around every sign-in and sign-up page: the form on the left, a picture and one line on the right. */
export function AuthFrame({ who, lang, children }: { who: AuthWho; lang: Lang; children: React.ReactNode }) {
  const [theme, flip] = useTheme(), router = useRouter(), line = authLine(who, lang), home = who === "all" || who === "team" ? homeHref(lang) : pageOf(who, lang);
  const swap = () => { keepLang(lang === "ko" ? "en" : "ko"); router.refresh(); };
  return (
    <div className="v2 v2-auth" data-theme={theme} data-live="1" lang={lang}>
      <div className="v2-auth-box">
        <header className="v2-auth-top">
          <Link href={home} className="v2-logo" aria-label="Kaviar"><PixelMark /></Link>
          {who !== "team" && <Pix className="v2-cell lang" onClick={swap} label={lang === "ko" ? "English" : "한국어"}>{lang === "ko" ? "EN" : "한국어"}</Pix>}
          <ThemeCell theme={theme} flip={flip} />
        </header>
        <main className="v2-auth-l"><div className="v2-auth-in">{children}</div></main>
        <aside className="v2-auth-r" aria-hidden><i className="v2-corner a" /><i className="v2-corner b" /><i className="v2-corner c" /><i className="v2-corner d" /><div className="v2-auth-pic"><Stage make={SCENE[who]} /></div><p className="v2-big">{line[0]}<br />{line[1]}</p></aside>
      </div>
      <div className="v2-grain" aria-hidden />
    </div>
  );
}

/* ------------------------------------------------------------------ the pieces of a form */

export const Field = ({ label, children }: { label: string; children: React.ReactNode }) => <label className="col g6"><span className="label">{label}</span><div className="input">{children}</div></label>;

export function PasswordField({ lang, fresh, label, ...rest }: { lang: Lang; fresh?: boolean; label?: React.ReactNode } & React.InputHTMLAttributes<HTMLInputElement>) {
  const t = AUTH[lang], [show, setShow] = useState(false);
  return (
    <label className="col g6">
      {label ?? <span className="label">{t.password}</span>}
      <div className="input">
        <input name="password" type={show ? "text" : "password"} autoComplete={fresh ? "new-password" : "current-password"} minLength={fresh ? 10 : undefined} placeholder={fresh ? t.min : undefined} required {...rest} />
        <button type="button" onClick={() => setShow(!show)} aria-label={show ? t.hide : t.show} aria-pressed={show}><Icon name="eye" size={15} /></button>
      </div>
    </label>
  );
}
export const Problem = ({ lang, text, at, children }: { lang: Lang; text?: string; at?: number | string; children?: React.ReactNode }) => (text ? <div key={at} className="notice red" role="alert"><span className="fill">{said(lang, text)}</span>{children}</div> : null);
export const Submit = ({ busy, label, doing }: { busy: boolean; label: string; doing: string }) => <button className="btn dark lg" disabled={busy}>{busy ? doing : label}{!busy && <Bits rows={RIGHT} size={2} />}</button>;
/** Only bots fill this in. */
export const Trap = () => <div className="v2-hp" aria-hidden><input name="company_site" tabIndex={-1} autoComplete="off" /></div>;
export const Swap = ({ ask, href, children }: { ask: string; href: string; children: React.ReactNode }) => <p className="v2-auth-swap">{ask} <Link className="lnk w5" href={href}>{children}</Link></p>;
