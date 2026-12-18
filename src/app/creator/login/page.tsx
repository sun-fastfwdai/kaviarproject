import { redirect } from "next/navigation";
import { getCreator } from "@/lib/creators/auth";
import { emailFromLink } from "@/lib/creators/email";
import { AuthPage } from "@/components/site/auth-page";
import type { Lang } from "@/components/site/copy";
import { CreatorLoginForm } from "./form";

export const metadata = { title: "Creator sign-in" };

async function Form({ lang, searchParams }: { lang: Lang; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const k = sp.k;
  if (await getCreator()) redirect("/creator");
  return <CreatorLoginForm lang={lang} email={await emailFromLink(Array.isArray(k) ? k[0] : k)} googleError={typeof sp.oauth_error === "string" ? sp.oauth_error : undefined} />;
}

/** The creator portal's sign-in: a code emailed to the creator, or their password. No way from here into Kaviar itself. */
export default function CreatorLoginPage({ searchParams }: PageProps<"/creator/login">) {
  return <AuthPage who="creators">{(lang) => <Form lang={lang} searchParams={searchParams} />}</AuthPage>;
}
