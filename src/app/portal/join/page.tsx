import Link from "next/link";
import { redirect } from "next/navigation";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { getMember, homeOf } from "@/lib/auth";
import { sha256 } from "@/lib/crypto";
import { AuthPage } from "@/components/site/auth-page";
import { AUTH } from "@/components/site/auth-copy";
import type { Lang } from "@/components/site/copy";
import { JoinForm } from "./form";
import { hasHeldStore } from "@/lib/shopify/held";

export const metadata = { title: "Create account" };

/** No code: a new brand creates its account. A code: an invite into a brand Kaviar already has (or a "new brand" invite). */
async function Form({ lang, searchParams }: { lang: Lang; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await getMember(), t = AUTH[lang];
  const code = String((await searchParams).code ?? "").trim();
  if (me) redirect(me.role === "agency" && code ? `/agency/join?code=${encodeURIComponent(code)}` : homeOf(me));
  if (!code) return <JoinForm lang={lang} code={null} brand={null} store={await hasHeldStore()} />;
  const I = schema.invites;
  const [row] = await db.select({ role: I.role, uses: I.uses, maxUses: I.maxUses, brand: schema.brands.name })
    .from(I).leftJoin(schema.brands, eq(schema.brands.id, I.brandId))
    .where(and(eq(I.codeHash, sha256(code)), isNull(I.revokedAt), gt(I.expiresAt, sql`now()`))).limit(1);
  if (row?.role === "agency") redirect(`/agency/join?code=${encodeURIComponent(code)}`);
  if (!row || row.uses >= row.maxUses || (!row.brand && row.role !== "new-brand")) {
    return (
      <div className="col g16">
        <h1 className="h2">{t.expired}</h1>
        <div className="col g8">
          <Link href="/portal/join" className="btn dark lg">{t.create}</Link>
          <Link href="/portal/login" className="btn lg">{t.signIn}</Link>
        </div>
      </div>
    );
  }
  return <JoinForm lang={lang} code={code} brand={row.brand} />;
}

export default function JoinPage({ searchParams }: PageProps<"/portal/join">) {
  return <AuthPage who="brands">{(lang) => <Form lang={lang} searchParams={searchParams} />}</AuthPage>;
}
