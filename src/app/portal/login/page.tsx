import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getMember } from "@/lib/auth";
import { PortalAuth } from "../auth-shell";
import { PortalLoginForm } from "./form";

export const metadata = { title: "Brand sign-in" };

async function Form() {
  const me = await getMember();
  if (me) redirect(me.brands ? "/portal" : "/brands");
  return <PortalLoginForm />;
}

export default function PortalLoginPage() {
  return <PortalAuth><Suspense fallback={<div className="skel" style={{ height: 260 }} />}><Form /></Suspense></PortalAuth>;
}
