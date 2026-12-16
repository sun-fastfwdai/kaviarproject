import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getMember, homeOf } from "@/lib/auth";
import { PortalAuth } from "../../portal/auth-shell";
import { AgencyLoginForm } from "./form";

export const metadata = { title: "Agency sign-in" };

async function Form({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const error = (await searchParams).oauth_error;
  const me = await getMember();
  if (me) redirect(homeOf(me));
  return <AgencyLoginForm googleError={typeof error === "string" ? error : undefined} />;
}

/** The agencies' own sign-in. An agency's account is made from an invite link, so there is no sign-up here. */
export default function AgencyLoginPage({ searchParams }: PageProps<"/agency/login">) {
  return <PortalAuth label="Agency"><Suspense fallback={<div className="skel" style={{ height: 260 }} />}><Form searchParams={searchParams} /></Suspense></PortalAuth>;
}
