import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { getMember, homeOf } from "@/lib/auth";
import { sha256 } from "@/lib/crypto";
import { PortalAuth } from "../auth-shell";
import { JoinForm } from "./form";

export const metadata = { title: "Create account" };

/** No code: a new brand creates its account. A code: an invite into a brand Kaviar already has (or a "new brand" invite). */
async function Form({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await getMember();
  const code = String((await searchParams).code ?? "").trim();
  if (me) redirect(me.role === "agency" && code ? `/agency/join?code=${encodeURIComponent(code)}` : homeOf(me));
  if (!code) return <JoinForm code={null} brand={null} />;
  const I = schema.invites;
  const [row] = await db.select({ role: I.role, uses: I.uses, maxUses: I.maxUses, brand: schema.brands.name })
    .from(I).leftJoin(schema.brands, eq(schema.brands.id, I.brandId))
    .where(and(eq(I.codeHash, sha256(code)), isNull(I.revokedAt), gt(I.expiresAt, sql`now()`))).limit(1);
  if (row?.role === "agency") redirect(`/agency/join?code=${encodeURIComponent(code)}`);
  if (!row || row.uses >= row.maxUses || (!row.brand && row.role !== "new-brand")) {
    return (
      <div className="col g16">
        <h1 className="h2">This invite has expired</h1>
        <div className="col g8">
          <Link href="/portal/join" className="btn dark lg">Create account</Link>
          <Link href="/portal/login" className="btn lg">Sign in</Link>
        </div>
      </div>
    );
  }
  return <JoinForm code={code} brand={row.brand} />;
}

export default function JoinPage({ searchParams }: PageProps<"/portal/join">) {
  return <PortalAuth><Suspense fallback={<div className="skel" style={{ height: 420 }} />}><Form searchParams={searchParams} /></Suspense></PortalAuth>;
}
