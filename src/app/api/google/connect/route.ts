import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { canSee, getMember } from "@/lib/auth";
import { env } from "@/lib/env";
import { googleAuthorizeUrl } from "@/lib/google/search-console";
import { startOAuth } from "@/lib/oauth-state";

/** Sign in with Google to let Kaviar read the store's Search Console (read-only). */
export async function GET(req: NextRequest) {
  const member = await getMember();
  if (!member) return NextResponse.redirect(new URL("/login", req.url));
  if (!env.googleConfigured()) return NextResponse.json({ error: "Google sign-in is not configured" }, { status: 500 });
  const slug = req.nextUrl.searchParams.get("brand") ?? "";
  const [b] = await db.select({ id: schema.brands.id }).from(schema.brands).where(eq(schema.brands.slug, slug)).limit(1);
  if (!b || !canSee(member, b.id)) return NextResponse.redirect(new URL("/brands", req.url));
  const state = await startOAuth("kv_google_oauth", { brandId: b.id, slug, memberId: member.id });
  return NextResponse.redirect(googleAuthorizeUrl(state));
}
