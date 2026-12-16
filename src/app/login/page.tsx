import { redirect } from "next/navigation";
import { getMember, homeOf } from "@/lib/auth";
import { AuthPage } from "@/components/site/auth-page";
import { AUTH } from "@/components/site/auth-copy";
import { COPY, DOORS, HUE, WHO, type Lang } from "@/components/site/copy";
import { Bits, Pix, RIGHT } from "@/components/site/chrome";

export const metadata = { title: "Sign in" };

/** The public sign-in: brands, agencies and creators each have their own. Someone already signed in goes straight to their dashboard. */
async function Pick({ lang }: { lang: Lang }) {
  const me = await getMember(), t = AUTH[lang];
  if (me) redirect(homeOf(me));
  return (
    <div className="col g16">
      <h1 className="h2">{t.signIn}</h1>
      <div className="v2-pick">{WHO.map((w) => <Pix key={w} href={DOORS[w].login} className="v2-door"><i className={`v2-sq ${HUE[w]}`} /><span className="v2-door-t"><b>{COPY[lang].nav[w]}</b><span>{t.who[w]}</span></span><Bits rows={RIGHT} size={2} /></Pix>)}</div>
    </div>
  );
}

export default function SignInPage() {
  return <AuthPage who="all">{(lang) => <Pick lang={lang} />}</AuthPage>;
}
