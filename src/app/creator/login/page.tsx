import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCreator } from "@/lib/creators/auth";
import { emailFromLink } from "@/lib/creators/email";
import { Wordmark } from "@/components/shell/parts";
import { CreatorLoginForm } from "./form";
import "../../portal/portal.css";

export const metadata = { title: "Creator sign-in" };

async function Form({ searchParams }: { searchParams: Promise<{ k?: string | string[] }> }) {
  if (await getCreator()) redirect("/creator");
  const k = (await searchParams).k;
  return <CreatorLoginForm email={await emailFromLink(Array.isArray(k) ? k[0] : k)} />;
}

/** The creator portal's sign-in: a code emailed to the creator. Creators are invited with a brief; there is no sign-up, and no way from here into Kaviar itself. */
export default function CreatorLoginPage({ searchParams }: { searchParams: Promise<{ k?: string | string[] }> }) {
  return (
    <div className="pt-auth">
      <div className="pt-auth-card">
        <div className="row between"><Wordmark href="/creator/login" /><span className="pill" style={{ height: 22 }}>Creator portal</span></div>
        <Suspense fallback={<div className="skel" style={{ height: 240 }} />}><Form searchParams={searchParams} /></Suspense>
      </div>
      <span className="xs i4">© 2026 Kaviar</span>
    </div>
  );
}
