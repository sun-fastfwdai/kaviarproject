import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { notFound, redirect } from "next/navigation";
import { count } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { getMember, homeOf } from "@/lib/auth";
import { isTeamDoor } from "@/lib/door";
import { Wordmark } from "@/components/shell/parts";
import { LoginForm } from "../../login/form";
import { AuthPanel } from "../../login/panel";
import "../../login/auth.css";

export const metadata = { title: "Sign in", robots: { index: false, follow: false } };

async function Form({ params, searchParams }: { params: Promise<{ door: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection(); // first-run check must happen per request, never at build time
  if (!isTeamDoor((await params).door)) notFound(); // any other address under /in is nothing at all
  const error = (await searchParams).oauth_error;
  const googleError = typeof error === "string" ? error : undefined;
  const me = await getMember();
  if (me) redirect(homeOf(me));
  const [{ n }] = await db.select({ n: count() }).from(schema.members);
  return <LoginForm firstRun={n === 0} googleError={googleError} />;
}

function FormSkeleton() {
  return (
    <div className="col g16">
      <div className="skel" style={{ width: 220, height: 32 }} /><div className="skel" style={{ width: 260, height: 14 }} />
      <div className="skel" style={{ height: 64 }} /><div className="skel" style={{ height: 64 }} /><div className="skel" style={{ height: 44 }} />
    </div>
  );
}

/** The Kaviar team's sign-in. Nothing links here, and nothing here links to the other sign-ins. */
export default function TeamLoginPage({ params, searchParams }: PageProps<"/in/[door]">) {
  return (
    <div className="auth">
      <div className="auth-left">
        <div className="row between">
          <Wordmark href="/" />
          <Link href="/" className="btn quiet sm">← Back to site</Link>
        </div>
        <div className="auth-form">
          <Suspense fallback={<FormSkeleton />}>
            <Form params={params} searchParams={searchParams} />
          </Suspense>
        </div>
        <span className="xs i4">© 2026 Kaviar</span>
      </div>
      <AuthPanel />
    </div>
  );
}
