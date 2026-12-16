import Link from "next/link";
import { redirect } from "next/navigation";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { getMember, homeOf } from "@/lib/auth";
import { sha256 } from "@/lib/crypto";
import { AuthPage } from "@/components/site/auth-page";
import { AUTH } from "@/components/site/auth-copy";
import type { Lang } from "@/components/site/copy";
import { AddBrand, AgencyJoinForm } from "./form";

export const metadata = { title: "Agency account" };

/** No code: a new agency creates its account. An invite link: the same, with the brand it was made for; an agency already signed in just adds the brand. */
async function Form({ lang, searchParams }: { lang: Lang; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await getMember();
  if (me && me.role !== "agency") redirect(homeOf(me));
  const code = String((await searchParams).code ?? "").trim(), t = AUTH[lang];
  if (!code) { if (me) redirect("/agency"); return <AgencyJoinForm lang={lang} code={null} brand={null} />; }
  const I = schema.invites;
  const [row] = await db.select({ uses: I.uses, maxUses: I.maxUses, brandId: I.brandId, brand: schema.brands.name })
    .from(I).leftJoin(schema.brands, eq(schema.brands.id, I.brandId))
    .where(and(eq(I.codeHash, sha256(code)), eq(I.role, "agency"), isNull(I.revokedAt), gt(I.expiresAt, sql`now()`))).limit(1);
  if (!row || row.uses >= row.maxUses) {
    return (
      <div className="col g16">
        <h1 className="h2">{t.expired}</h1>
        <Link href={me ? "/agency" : "/agency/join"} className="btn dark lg">{me ? t.yourBrands : t.create}</Link>
        {!me && <Link href="/agency/login" className="btn lg">{t.signIn}</Link>}
      </div>
    );
  }
  if (me) {
    if (!row.brandId || !row.brand || me.brands?.includes(row.brandId)) redirect("/agency");
    return <AddBrand lang={lang} code={code} brand={row.brand} />;
  }
  return <AgencyJoinForm lang={lang} code={code} brand={row.brand} />;
}

export default function AgencyJoinPage({ searchParams }: PageProps<"/agency/join">) {
  return <AuthPage who="agencies">{(lang) => <Form lang={lang} searchParams={searchParams} />}</AuthPage>;
}
