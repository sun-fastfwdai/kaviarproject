import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getCreator } from "@/lib/creators/auth";
import { AuthPage } from "@/components/site/auth-page";
import type { Lang } from "@/components/site/copy";
import { CreatorJoinForm } from "./form";

export const metadata = { title: "Join as a creator" };

async function Form({ lang, searchParams }: { lang: Lang; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const sp = await searchParams;
  if (await getCreator()) redirect("/creator");
  return <CreatorJoinForm lang={lang} googleError={typeof sp.oauth_error === "string" ? sp.oauth_error : undefined} wait={sp.wait === "1"} />;
}

/** A creator signs up by themselves. The team sees them as "Applied"; a product is only ever sent once the team picks them for a brief. */
export default function CreatorJoinPage({ searchParams }: PageProps<"/creator/join">) {
  return <AuthPage who="creators">{(lang) => <Form lang={lang} searchParams={searchParams} />}</AuthPage>;
}
