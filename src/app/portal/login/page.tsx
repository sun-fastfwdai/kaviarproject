import { connection } from "next/server";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getMember, homeOf } from "@/lib/auth";
import { db, schema } from "@/lib/db";
import { AuthPage } from "@/components/site/auth-page";
import type { Lang } from "@/components/site/copy";
import { PortalLoginForm } from "./form";
import { hasHeldStore } from "@/lib/shopify/held";

export const metadata = { title: "Brand sign-in" };

/** A same-site brand portal path, or nothing. Stops the login page from sending a signed-in team member back to the admin list. */
async function portalNext(next: string | undefined, brands: string[] | null) {
  const slug = next?.match(/^\/portal\/([a-z0-9-]+)(\/|$)/)?.[1];
  if (!slug || ["login", "join"].includes(slug)) return null;
  if (!brands) return next!; // the team can open any brand's portal
  const [b] = await db.select({ id: schema.brands.id }).from(schema.brands).where(eq(schema.brands.slug, slug)).limit(1);
  return b && brands.includes(b.id) ? next! : null;
}

async function Form({ lang, searchParams }: { lang: Lang; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const sp = await searchParams;
  const error = sp.oauth_error;
  const me = await getMember();
  const held = await hasHeldStore();
  if (me && held) redirect("/api/shopify/finish");
  if (me) redirect(await portalNext(typeof sp.next === "string" ? sp.next : undefined, me.brands) ?? homeOf(me));
  return <PortalLoginForm lang={lang} googleError={typeof error === "string" ? error : undefined} store={held ? "held" : sp.store === "failed" ? "failed" : undefined} />;
}

export default function PortalLoginPage({ searchParams }: PageProps<"/portal/login">) {
  return <AuthPage who="brands">{(lang) => <Form lang={lang} searchParams={searchParams} />}</AuthPage>;
}
