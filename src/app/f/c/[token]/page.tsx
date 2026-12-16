import { notFound } from "next/navigation";
import { readPublicForm } from "@/lib/creators/form";
import { AuthPage } from "@/components/site/auth-page";
import type { Lang } from "@/components/site/copy";
import { SignupForm } from "./form";

export const metadata = { title: "Apply" };
export const instant = false;

async function Form({ lang, params, searchParams }: { lang: Lang } & PageProps<"/f/c/[token]">) {
  const { token } = await params, sp = await searchParams;
  const invite = {
    handle: typeof sp.u === "string" ? sp.u : null,
    email: typeof sp.e === "string" ? sp.e : null,
    sig: typeof sp.s === "string" ? sp.s : null,
  };
  const form = await readPublicForm(token, invite);
  if (!form) notFound();
  const query = new URLSearchParams();
  if (invite.handle) query.set("u", invite.handle);
  if (invite.email) query.set("e", invite.email);
  if (invite.sig) query.set("s", invite.sig);
  const qs = query.toString();
  return <SignupForm lang={lang} token={token} {...form} query={qs ? `?${qs}` : ""} />;
}

/** One campaign's application form: from an invite, a shared link or the creators page. */
export default function PublicFormPage(props: PageProps<"/f/c/[token]">) {
  return <AuthPage who="creators">{(lang) => <Form lang={lang} {...props} />}</AuthPage>;
}
