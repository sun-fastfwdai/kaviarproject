import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { getMember, homeOf } from "@/lib/auth";
import { sha256 } from "@/lib/crypto";
import { PortalAuth } from "../../portal/auth-shell";
import { AddBrand, AgencyJoinForm } from "./form";

export const metadata = { title: "Agency account" };

/** An agency's invite link. New to Kaviar: it creates the account. Already signed in as an agency: it adds the brand. */
async function Form({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await getMember();
  if (me && me.role !== "agency") redirect(homeOf(me));
  const code = String((await searchParams).code ?? "").trim();
  const I = schema.invites;
  const [row] = code ? await db.select({ uses: I.uses, maxUses: I.maxUses, brandId: I.brandId, brand: schema.brands.name })
    .from(I).leftJoin(schema.brands, eq(schema.brands.id, I.brandId))
    .where(and(eq(I.codeHash, sha256(code)), eq(I.role, "agency"), isNull(I.revokedAt), gt(I.expiresAt, sql`now()`))).limit(1) : [];
  if (!row || row.uses >= row.maxUses) {
    return (
      <div className="col g16">
        <div className="col g4"><h1 className="h2">{code ? "This invite has expired" : "Agencies join by invite"}</h1><span className="sm i3">Ask Kaviar for a link</span></div>
        <Link href={me ? "/agency" : "/agency/login"} className="btn dark lg">{me ? "Your brands" : "Sign in"}</Link>
      </div>
    );
  }
  if (me) {
    if (!row.brandId || !row.brand || me.brands?.includes(row.brandId)) redirect("/agency");
    return <AddBrand code={code} brand={row.brand} />;
  }
  return <AgencyJoinForm code={code} brand={row.brand} />;
}

export default function AgencyJoinPage({ searchParams }: PageProps<"/agency/join">) {
  return <PortalAuth label="Agency"><Suspense fallback={<div className="skel" style={{ height: 380 }} />}><Form searchParams={searchParams} /></Suspense></PortalAuth>;
}
