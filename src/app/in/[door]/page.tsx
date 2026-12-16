import { connection } from "next/server";
import { notFound, redirect } from "next/navigation";
import { getMember, homeOf } from "@/lib/auth";
import { isTeamDoor } from "@/lib/door";
import { AuthPage } from "@/components/site/auth-page";
import { LoginForm } from "../../login/form";

export const metadata = { title: "Sign in", robots: { index: false, follow: false } };

async function Form({ params, searchParams }: { params: Promise<{ door: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  if (!isTeamDoor((await params).door)) notFound(); // any other address under /in is nothing at all
  const error = (await searchParams).oauth_error;
  const googleError = typeof error === "string" ? error : undefined;
  const me = await getMember();
  if (me) redirect(homeOf(me));
  return <LoginForm googleError={googleError} />;
}

/** The Kaviar team's sign-in, and only a sign-in: no setup and no sign-up. Nothing links here, and nothing here links to the other sign-ins. */
export default function TeamLoginPage({ params, searchParams }: PageProps<"/in/[door]">) {
  return <AuthPage who="team">{() => <Form params={params} searchParams={searchParams} />}</AuthPage>;
}
