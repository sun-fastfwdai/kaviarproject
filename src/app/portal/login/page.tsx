import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getMember, homeOf } from "@/lib/auth";
import { AuthPage } from "@/components/site/auth-page";
import type { Lang } from "@/components/site/copy";
import { PortalLoginForm } from "./form";

export const metadata = { title: "Brand sign-in" };

async function Form({ lang, searchParams }: { lang: Lang; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const error = (await searchParams).oauth_error;
  const me = await getMember();
  if (me) redirect(homeOf(me));
  return <PortalLoginForm lang={lang} googleError={typeof error === "string" ? error : undefined} />;
}

export default function PortalLoginPage({ searchParams }: PageProps<"/portal/login">) {
  return <AuthPage who="brands">{(lang) => <Form lang={lang} searchParams={searchParams} />}</AuthPage>;
}
