import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCreator } from "@/lib/creators/auth";
import { Wordmark } from "@/components/shell/parts";
import { CreatorLoginForm } from "./form";
import "../../portal/portal.css";

export const metadata = { title: "Creator sign-in" };

async function Form() {
  if (await getCreator()) redirect("/creator");
  return <CreatorLoginForm />;
}

/** The creator portal's sign-in. Creators are invited with a brief; there is no sign-up, and no way from here into Kaviar itself. */
export default function CreatorLoginPage() {
  return (
    <div className="pt-auth">
      <div className="pt-auth-card">
        <div className="row between"><Wordmark href="/creator/login" /><span className="pill" style={{ height: 22 }}>Creator portal</span></div>
        <Suspense fallback={<div className="skel" style={{ height: 240 }} />}><Form /></Suspense>
      </div>
      <span className="xs i4">© 2026 Kaviar</span>
    </div>
  );
}
