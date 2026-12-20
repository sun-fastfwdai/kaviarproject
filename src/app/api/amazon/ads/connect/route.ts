import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { canSee, getMember } from "@/lib/auth";
import { env } from "@/lib/env";
import { startOAuth } from "@/lib/oauth-state";
import { amazonAdsConsentUrl } from "@/lib/amazon/ads";

/** Starts Login with Amazon for an advertising account. Amazon returns to /api/amazon/ads/callback. */
export async function GET(req: NextRequest) {
  const member = await getMember();
  const slug = req.nextUrl.searchParams.get("brand");
  const admin = req.nextUrl.searchParams.get("from") === "admin";
  if (!member) return NextResponse.redirect(new URL(`${admin ? "/login" : "/portal/login"}?next=${encodeURIComponent(req.nextUrl.pathname + req.nextUrl.search)}`, req.url));
  const back = (error: string) => NextResponse.redirect(new URL(slug ? `${admin ? `/brands/${slug}/campaigns` : `/portal/${slug}`}?error=${error}` : admin ? "/brands" : "/portal", req.url));
  if (!env.amazonAdsConfigured()) return back("config");
  if (!slug) return back("shop");
  const [brand] = await db.select({ id: schema.brands.id }).from(schema.brands).where(eq(schema.brands.slug, slug)).limit(1);
  if (!brand || !canSee(member, brand.id)) return back("shop");
  const state = await startOAuth("kv_amazon_ads", { brandId: brand.id, slug, memberId: member.id, admin });
  return NextResponse.redirect(amazonAdsConsentUrl(state));
}
