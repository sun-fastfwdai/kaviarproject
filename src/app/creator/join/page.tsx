import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getCreator } from "@/lib/creators/auth";
import { AuthPage } from "@/components/site/auth-page";
import type { Lang } from "@/components/site/copy";
import { CreatorJoinForm } from "./form";

export const metadata = { title: "Join as a creator" };

async function Form({ lang }: { lang: Lang }) {
  await connection();
  if (await getCreator()) redirect("/creator");
  return <CreatorJoinForm lang={lang} />;
}

/** A creator signs up by themselves. The team sees them as "Applied"; a product is only ever sent once the team picks them for a brief. */
export default function CreatorJoinPage() {
  return <AuthPage who="creators">{(lang) => <Form lang={lang} />}</AuthPage>;
}
