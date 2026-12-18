import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { canSee, getMember } from "@/lib/auth";
import { env } from "@/lib/env";
import { metaAuthorizeUrl } from "@/lib/meta/oauth";
import { startOAuth } from "@/lib/oauth-state";

export async function GET(req: NextRequest) {
  const slug = req.nextUrl.searchParams.get("brand") ?? "";
  const portal = req.nextUrl.searchParams.get("portal") === "1";
  const member = await getMember();
  if (!member) return NextResponse.redirect(new URL(`${portal ? "/portal/login" : "/login"}?next=${encodeURIComponent(req.nextUrl.pathname + req.nextUrl.search)}`, req.url));
  if (!env.metaConfigured()) return NextResponse.redirect(new URL(portal ? `/portal/${slug}?error=config` : `/brands/${slug}/integrations?error=config`, req.url));
  const [b] = await db.select({ id: schema.brands.id }).from(schema.brands).where(eq(schema.brands.slug, slug)).limit(1);
  if (!b || !canSee(member, b.id)) return NextResponse.redirect(new URL(portal ? `/portal/${slug}` : "/brands", req.url));
  const state = await startOAuth("kv_meta_oauth", { brandId: b.id, slug, memberId: member.id, portal });
  return NextResponse.redirect(metaAuthorizeUrl(state));
}
