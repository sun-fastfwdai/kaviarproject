import { Suspense } from "react";
import { cookies } from "next/headers";
import type { AuthWho, Lang } from "./copy";
import { AuthFrame } from "./auth";
import { siteFonts } from "./fonts";
import { koreanFonts } from "./fonts-ko";
import "./site.css";

/** The language the visitor was last reading in. These pages have one address each, so it comes from a cookie. */
export async function siteLang(): Promise<Lang> { return (await cookies()).get("kv_lang")?.value === "ko" ? "ko" : "en"; }

async function Page({ who, children }: { who: AuthWho; children: (lang: Lang) => React.ReactNode }) {
  const lang = who === "team" ? "en" : await siteLang();
  return <AuthFrame who={who} lang={lang}><Suspense fallback={<Waiting />}>{children(lang)}</Suspense></AuthFrame>;
}
const Waiting = () => <div className="col g16" aria-busy="true"><div className="skel" style={{ height: 34, width: 180 }} /><div className="skel" style={{ height: 64 }} /><div className="skel" style={{ height: 64 }} /><div className="skel" style={{ height: 46 }} /></div>;

/** A sign-in, sign-up or application page in the public design. `who` picks the picture and the line; the form takes the language. */
export function AuthPage({ who, children }: { who: AuthWho; children: (lang: Lang) => React.ReactNode }) {
  return <div className={`${siteFonts} ${koreanFonts}`}><Suspense fallback={<div className="v2 v2-auth" data-theme="dark" />}><Page who={who}>{children}</Page></Suspense></div>;
}
