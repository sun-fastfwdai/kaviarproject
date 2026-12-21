import { connection } from "next/server";
import { readStop } from "@/lib/mail/optout";
import { AuthPage } from "@/components/site/auth-page";
import { AUTH } from "@/components/site/auth-copy";
import type { Lang } from "@/components/site/copy";
import { StopForm } from "./form";

export const metadata = { title: "Stop emails", robots: { index: false } };
export const instant = false;

async function Stop({ lang, params }: { lang: Lang; params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params, who = await readStop(token), t = AUTH[lang].stop;
  if (!who) return <div className="col g8"><h1 className="h2">{t.bad}</h1><p className="v2-body">{t.badText}</p></div>;
  return <StopForm lang={lang} token={token} email={who.email} stopped={who.stopped} />;
}

/** The link under an outreach email. Opening it changes nothing: mail scanners open every link. The button does it. */
export default function StopPage({ params }: PageProps<"/u/[token]">) {
  return <AuthPage who="creators">{(lang) => <Stop lang={lang} params={params} />}</AuthPage>;
}
