import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { canSee, getMember } from "@/lib/auth";
import { env } from "@/lib/env";
import { startOAuth } from "@/lib/oauth-state";
import { amazonCallbackUri } from "@/lib/amazon/oauth";

/**
 * OAuth Login URI. Seller Central sends the seller here first. After Kaviar knows who they are, the seller goes back to Amazon to approve the app.
 */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const member = await getMember();
  if (!member) return NextResponse.redirect(new URL(`/portal/login?next=${encodeURIComponent(req.nextUrl.pathname + req.nextUrl.search)}`, req.url));
  const callback = amazonCallbackUri(q.get("amazon_callback_uri"));
  const amazonState = q.get("amazon_state");
  const slug = q.get("brand");
  if (!env.amazonConfigured() || !callback || !amazonState) return NextResponse.redirect(new URL("/portal?error=amazon", req.url));

  let brand: { id: string; slug: string } | undefined;
  if (slug) {
    const [row] = await db.select({ id: schema.brands.id, slug: schema.brands.slug }).from(schema.brands).where(eq(schema.brands.slug, slug)).limit(1);
    if (row && canSee(member, row.id)) brand = row;
  } else if (member.brands?.length === 1) {
    const [row] = await db.select({ id: schema.brands.id, slug: schema.brands.slug }).from(schema.brands).where(eq(schema.brands.id, member.brands[0])).limit(1);
    brand = row;
  }
  if (!brand) return NextResponse.redirect(new URL(member.brands ? "/portal?error=amazon" : "/brands?error=amazon", req.url));

  const state = await startOAuth("kv_amazon", { brandId: brand.id, slug: brand.slug, memberId: member.id, admin: !member.brands });
  const dest = new URL(callback);
  dest.searchParams.set("amazon_state", amazonState);
  dest.searchParams.set("state", state);
  dest.searchParams.set("redirect_uri", env.amazon().redirectUri);
  if (env.amazon().draft || q.get("version") === "beta") dest.searchParams.set("version", "beta");
  return NextResponse.redirect(dest);
}
