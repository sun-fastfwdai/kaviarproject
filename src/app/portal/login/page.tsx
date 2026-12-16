import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getMember } from "@/lib/auth";
import { PortalAuth } from "../auth-shell";
import { PortalLoginForm } from "./form";

export const metadata = { title: "Brand sign-in" };

async function Form({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const error = (await searchParams).oauth_error;
  const googleError = typeof error === "string" ? error : undefined;
  const me = await getMember();
  if (me) redirect(me.brands ? "/portal" : "/brands");
  return <PortalLoginForm googleError={googleError} />;
}

export default function PortalLoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <PortalAuth><Suspense fallback={<div className="skel" style={{ height: 260 }} />}><Form searchParams={searchParams} /></Suspense></PortalAuth>;
}
